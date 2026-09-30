import { createReadStream } from 'node:fs'
import { opendir, readFile, realpath, stat } from 'node:fs/promises'

import { createInterface } from 'node:readline'
import { basename, relative, resolve } from 'node:path'
import type { SourcedCookie, ValidationDiagnostic } from '#shared/types/cookies'
import { parseNetscapeCookies } from '#shared/utils/cookie-parser'
import { bundleCookies, type SessionBundle } from '#shared/utils/bundle'
import { cleanCookieNoise } from '#shared/utils/noise-cleaner'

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

  try {
    for await (const entry of handle) {
      if (entry.name.startsWith('.') || entry.name.toLowerCase() === 'node_modules') {
        continue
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
 * bundled. (ARCHITECTURE.md §6/§9).
 */
export async function* streamFolderBundles(
  directory: string,
  checkedAt: number,
  cleanNoise: boolean,
  report: DiagnosticReporter,
  onProgress?: (progress: FolderImportProgress) => void,
): AsyncGenerator<SessionBundle> {
  const root = await assertReadableFolder(directory)
  const folderName = basename(root)

  const progress: FolderImportProgress = {
    filesProcessed: 0,
    recordsParsed: 0,
    bundlesCreated: 0,
    removedNoise: 0,
  }

  for await (const filePath of walkTxtFiles(root, root, report)) {
    const sourceFile = relative(root, filePath)
    const cookies: SourcedCookie[] = []
    try {
      const content = await readFile(filePath, 'utf8')
      const parsed = parseNetscapeCookies(content, sourceFile)
      cookies.push(...parsed.cookies)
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
    if (cleanNoise) {
      const cleaned = cleanCookieNoise(cookies)
      progress.removedNoise += cleaned.removedCount
      cookies.splice(0, cookies.length, ...cleaned.clean)
    }

    const bundles = bundleCookies(cookies, checkedAt)
    progress.bundlesCreated += bundles.length
    onProgress?.({ ...progress })
    for (const bundle of bundles) {
      if (!bundle.folderName && folderName) {
        bundle.folderName = folderName
      }
      yield bundle
    }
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

export async function assertReadableFolder(directory: string): Promise<string> {
  const root = resolve(directory)
  let canonical: string
  try {
    canonical = await realpath(root)
  } catch (err) {
    throw new Error(`The path '${directory}' cannot be resolved: ${(err as Error).message}`)
  }

  const info = await stat(canonical)
  if (!info.isDirectory()) throw new Error('The selected path is not a folder.')

  const pLower = canonical.toLowerCase()
  if (pLower === '/' || pLower === 'c:\\') {
    throw new Error('Access to system root directory is denied for security.')
  }

  const isTemp =
    pLower.startsWith('/tmp') ||
    pLower.startsWith('/private/tmp') ||
    pLower.startsWith('/var/folders') ||
    pLower.startsWith('/private/var/folders')

  if (!isTemp) {
    const blocked = [
      '/etc', '/private/etc', '/var/root', '/private/var/root', '/private/var/db',
      '/proc', '/sys', '/dev', '/bin', '/sbin', '/usr/bin', '/usr/sbin',
      '/system', '/library', 'c:\\windows', 'c:\\program files',
    ]
    for (const b of blocked) {
      if (pLower === b || pLower.startsWith(`${b}/`) || pLower.startsWith(`${b}\\`)) {
        throw new Error(`Access to sensitive system path '${b}' is denied for security.`)
      }
    }
  }

  return canonical
}
