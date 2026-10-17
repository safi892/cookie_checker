import { createReadStream } from 'node:fs'
import { opendir, readFile, realpath, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'

import { createInterface } from 'node:readline'
import { basename, relative, resolve, sep } from 'node:path'
import type { SourcedCookie, ValidationDiagnostic } from '#shared/types/cookies'
import { parseNetscapeCookies } from '#shared/utils/cookie-parser'
import { bundleCookies, type SessionBundle } from '#shared/utils/bundle'
import { cleanCookieNoise } from '#shared/utils/noise-cleaner'
import { isDomainAllowed } from '#shared/utils/platform-filter'

export const DEFAULT_PLATFORM_DOMAINS: string[] = [
  'youtube.com', 'google.com', 'spotify.com', 'chatgpt.com', 'openai.com',
  'netflix.com', 'ahrefs.com', 'semrush.com', 'moz.com', 'similarweb.com',
  'spyfu.com', 'seranking.com', 'neilpatel.com', 'majestic.com', 'mangools.com',
  'serpstat.com', 'discord.com', 'discordapp.com', 'github.com', 'twitch.tv',
  'steamcommunity.com', 'steampowered.com', 'reddit.com', 'twitter.com', 'x.com',
  'tiktok.com', 'instagram.com', 'claude.ai', 'amazon.com', 'amazon.in',
  'kick.com', 'booking.com', 'cursor.com', 'grok.com', 'x.ai', 'live.com',
  'microsoft.com', 'outlook.com', 'gog.com', 'minecraft.net', 'hoyolab.com',
  'trustpilot.com', 'loaded.com', 'airbnb.com', 'tradingview.com', 'roblox.com',
  'notion.so', 'patreon.com', 'canva.com', 'ebay.com', 'pinterest.com',
  'epicgames.com', 'gitlab.com', 'bitbucket.org', 'openrouter.ai', 'deepseek.com', 'kimi.ai',
]

export interface FolderStreamOptions {
  folderName?: string
  targetDomains?: string[]
  platforms?: string[]
  cleanNoise?: boolean
  onlyTestable?: boolean
  maxFileSize?: number
}

export interface FolderImportProgress {
  filesProcessed: number
  recordsParsed: number
  bundlesCreated: number
  removedNoise: number
}

export interface DiagnosticReporter {
  (diagnostic: ValidationDiagnostic): void
}

/**
 * Walk a directory recursively looking for cookie files (.txt and .json).
 * Honors depth limits, skips hidden folders and node_modules, and reports read errors.
 * Yields periodically to the event loop so deep scans never starve background workers.
 */
async function* walkTxtFiles(
  directory: string,
  root: string,
  report: DiagnosticReporter,
  depth = 0,
): AsyncGenerator<string> {
  if (depth > 20) return

  let handle: Awaited<ReturnType<typeof opendir>>
  try {
    handle = await opendir(directory)
  } catch {
    report({
      stage: 'file-read',
      code: 'FOLDER_READ_FAILED',
      message: 'A folder could not be read.',
      file: relative(root, directory),
      recoverable: true,
    })
    return
  }

  let counter = 0
  try {
    for await (const entry of handle) {
      if (entry.name.startsWith('.') || entry.name.toLowerCase() === 'node_modules') {
        continue
      }
      counter++
      if (counter % 200 === 0) {
        await new Promise((resolve) => setImmediate(resolve))
      }
      const fullPath = resolve(directory, entry.name)
      if (entry.isDirectory()) {
        yield* walkTxtFiles(fullPath, root, report, depth + 1)
      } else if (
        entry.isFile() &&
        (entry.name.toLowerCase().endsWith('.txt') || entry.name.toLowerCase().endsWith('.json'))
      ) {
        yield fullPath
      }
    }
  } catch {
    report({
      stage: 'file-read',
      code: 'FOLDER_READ_FAILED',
      message: 'A folder could not be read completely.',
      file: relative(root, directory),
      recoverable: true,
    })
  } finally {
    await handle.close().catch(() => {})
  }
}

/**
 * Stream session bundles from a folder on disk without ever holding all files or all
 * cookies in memory. Yields bundles as soon as each file is parsed, de-duped, and
 * bundled with backpressure. (ARCHITECTURE.md §6/§9).
 */
export async function* streamFolderBundles(
  directory: string,
  checkedAt: number,
  cleanNoise: boolean,
  report: DiagnosticReporter,
  onProgress?: (progress: FolderImportProgress) => void,
  options?: FolderStreamOptions,
): AsyncGenerator<SessionBundle> {
  const root = await assertReadableFolder(directory)
  const normalizedRoot = root.replace(/[/\\]+$/, '')
  const folderName = options?.folderName?.trim() || basename(normalizedRoot) || 'Imported Folder'

  const progress: FolderImportProgress = {
    filesProcessed: 0,
    recordsParsed: 0,
    bundlesCreated: 0,
    removedNoise: 0,
  }

  const shouldClean = options?.cleanNoise ?? cleanNoise
  const rawTargets = options?.targetDomains ?? (options?.onlyTestable ? DEFAULT_PLATFORM_DOMAINS : undefined)
  const targetDomains = rawTargets && rawTargets.length > 0
    ? rawTargets.map((d) => d.toLowerCase().trim().replace(/^\./, '')).filter(Boolean)
    : undefined

  const maxFileSize = options?.maxFileSize ?? 50 * 1024 * 1024

  for await (const filePath of walkTxtFiles(root, root, report)) {
    // Always expose POSIX-style separators so sourceFile is identical across platforms.
    const sourceFile = relative(root, filePath).split(sep).join('/')
    let cookies: SourcedCookie[] = []
    try {
      const fileStat = await stat(filePath).catch(() => null)
      if (fileStat && fileStat.size > maxFileSize) {
        report({
          stage: 'file-read',
          code: 'FILE_TOO_LARGE',
          message: `The file exceeds the ${Math.round(maxFileSize / (1024 * 1024))}MB size limit; skipped.`,
          file: sourceFile,
          recoverable: true,
        })
        progress.filesProcessed++
        onProgress?.({ ...progress })
        continue
      }

      const content = await readFile(filePath, 'utf8')

      // Fast-domain byte signature check:
      // If target domains are active and none appear as substrings in the raw text,
      // skip expensive Netscape parsing and allocations immediately.
      if (targetDomains && targetDomains.length > 0) {
        const lower = content.toLowerCase()
        const hasMatch = targetDomains.some((d) => lower.includes(d))
        if (!hasMatch) {
          progress.filesProcessed++
          onProgress?.({ ...progress })
          continue
        }
      }

      const parsed = parseNetscapeCookies(content, sourceFile)
      let parsedCookies = parsed.cookies

      // If targeted domains specified, retain only relevant platform cookies
      if (targetDomains && targetDomains.length > 0) {
        parsedCookies = parsedCookies.filter((c) => isDomainAllowed(c.domain, targetDomains))
      }

      cookies.push(...parsedCookies)
      for (const issue of parsed.issues) {
        report({
          stage: 'parse',
          code: issue.code,
          message: issue.reason,
          file: sourceFile,
          lineNumber: issue.lineNumber,
          recoverable: issue.recoverable,
        })
      }
    } catch {
      report({
        stage: 'file-read',
        code: 'FILE_READ_FAILED',
        message: 'The file could not be read.',
        file: sourceFile,
        recoverable: true,
      })
    }

    progress.filesProcessed++
    progress.recordsParsed += cookies.length
    if (shouldClean && cookies.length > 0) {
      const cleaned = cleanCookieNoise(cookies)
      progress.removedNoise += cleaned.removedCount
      cookies = cleaned.clean
    }

    if (cookies.length > 0) {
      const bundles = bundleCookies(cookies, checkedAt)
      let createdThisFile = 0
      for (const bundle of bundles) {
        if (targetDomains && targetDomains.length > 0) {
          const siteLower = bundle.site.toLowerCase()
          if (!targetDomains.some((d) => siteLower.includes(d) || d.includes(siteLower))) {
            continue
          }
        }
        if (folderName) {
          bundle.folderName = folderName
        }
        createdThisFile++
        yield bundle
      }
      progress.bundlesCreated += createdThisFile
    }

    onProgress?.({ ...progress })
  }

  if (progress.filesProcessed === 0) {
    report({
      stage: 'file-read',
      code: 'NO_COOKIE_FILES',
      message: 'No .txt cookie files were found in the selected folder.',
      recoverable: true,
    })
  }
}

/**
 * Reject a path that points at a system root or a sensitive system directory.
 * Works on the caller-supplied string as well as the canonical path so that
 * non-existent sensitive paths (e.g. `/etc` on Windows) are rejected up front.
 */
function denySensitivePath(candidate: string, isTempAllowed: boolean): void {
  // Normalize path and strip Windows \\?\ extended-length prefix
  const pLower = candidate.toLowerCase().replace(/^\\\\\?\\/, '')
  if (pLower === '/' || /^[a-z]:[\\/]?$/i.test(pLower)) {
    throw new Error('Access to system root directory is denied for security.')
  }

  if (isTempAllowed) return

  const winDir = (process.env.WINDIR || process.env.SystemRoot || 'c:\\windows').toLowerCase().replace(/^\\\\\?\\/, '')
  const progFiles = (process.env.ProgramFiles || 'c:\\program files').toLowerCase().replace(/^\\\\\?\\/, '')
  const progFilesX86 = (process.env['ProgramFiles(x86)'] || 'c:\\program files (x86)').toLowerCase().replace(/^\\\\\?\\/, '')
  const progData = (process.env.ProgramData || 'c:\\programdata').toLowerCase().replace(/^\\\\\?\\/, '')

  const blocked = [
    '/etc', '/private/etc', '/var/root', '/private/var/root', '/private/var/db',
    '/proc', '/sys', '/dev', '/bin', '/sbin', '/usr/bin', '/usr/sbin',
    '/system', '/library',
    winDir, progFiles, progFilesX86, progData,
  ]
  for (const b of blocked) {
    if (!b) continue
    const bNorm = b.toLowerCase()
    if (pLower === bNorm || pLower.startsWith(`${bNorm}/`) || pLower.startsWith(`${bNorm}\\`)) {
      throw new Error(`Access to sensitive system path '${b}' is denied for security.`)
    }
  }
}

export async function assertReadableFolder(directory: string): Promise<string> {
  // Reject obviously sensitive input before touching the filesystem, so the
  // guard holds even when the path does not exist on this platform.
  denySensitivePath(directory, false)

  const root = resolve(directory)
  let canonical: string
  try {
    canonical = await realpath(root)
  } catch (err) {
    throw new Error(`The path '${directory}' cannot be resolved: ${(err as Error).message}`)
  }

  const info = await stat(canonical)
  if (!info.isDirectory()) throw new Error('The selected path is not a folder.')

  const pLower = canonical.toLowerCase().replace(/^\\\\\?\\/, '')
  const osTemp = tmpdir().toLowerCase().replace(/^\\\\\?\\/, '')
  const isTemp =
    pLower.startsWith('/tmp') ||
    pLower.startsWith('/private/tmp') ||
    pLower.startsWith('/var/folders') ||
    pLower.startsWith('/private/var/folders') ||
    pLower.startsWith(osTemp)

  denySensitivePath(canonical, isTemp)

  return canonical
}
