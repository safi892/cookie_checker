import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const rootDir = resolve(__dirname, '..')

// `node scripts/sync-server-assets.mjs [all|server|public|node]`
// The desktop packaging script calls each part after the matching Nuxt command,
// because `nuxt generate` deletes `.output/server` that `nuxt build` just produced.
const mode = process.argv[2] || 'all'
const wanted = (part) => mode === 'all' || mode === part

/**
 * The Nitro node-server bundle resolves its static public assets relative to the
 * server directory as `../public` (see hardcoded paths like `../public/index.html`
 * in `.output/server/chunks/_/nitro.mjs`). So in the Tauri bundle the layout MUST be:
 *
 *   resources/server/index.mjs        <- spawned by the Rust launcher
 *   resources/public/index.html       <- static UI embedded by Tauri
 *
 * We therefore sync BOTH `.output/server` and `.output/public` as siblings under
 * `src-tauri/resources`.
 */
const pairs = [
  { part: 'server', src: resolve(rootDir, '.output/server'), dest: resolve(rootDir, 'src-tauri/resources/server') },
  { part: 'public', src: resolve(rootDir, '.output/public'), dest: resolve(rootDir, 'src-tauri/resources/public') },
]

function walk(dir) {
  const files = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...walk(path))
    else files.push(path)
  }
  return files
}

// Source maps expose the original TypeScript and bloat the shipped installer.
function stripSourceMaps(dir) {
  if (!existsSync(dir)) return
  for (const path of walk(dir)) {
    if (path.endsWith('.map')) unlinkSync(path)
  }
}

// A production frontend must not carry a dev server/HMR client.
function assertNoDevClient(dir) {
  if (!existsSync(dir)) return
  const offenders = []
  for (const path of walk(dir)) {
    if (!/\.(js|mjs|html)$/.test(path)) continue
    const text = readFileSync(path, 'utf8')
    if (text.includes('@vite/client') || text.includes('__VITE_HMR__') || text.includes('/_nuxt/@vite/client')) {
      offenders.push(path)
    }
  }
  if (offenders.length) {
    throw new Error(`[Build] Dev server/HMR code found in production frontend:\n${offenders.join('\n')}`)
  }
}

for (const { part, src, dest } of pairs) {
  if (!wanted(part)) continue
  if (!existsSync(src)) {
    throw new Error(`[Build] ${src} not found. Run the matching Nuxt build first.`)
  }
  // Remove any stale destination so deleted assets don't linger between builds.
  rmSync(dest, { recursive: true, force: true })
  mkdirSync(dest, { recursive: true })
  cpSync(src, dest, { recursive: true })
  stripSourceMaps(dest)
  console.log(`[Build] Synced ${src} -> ${dest}`)
}

// Ship only the native better-sqlite3 build for this host. Foreign .node binaries are
// dead weight and extra unsigned-binary surface for antivirus scanners.
if (wanted('server')) {
  const prebuildDir = resolve(rootDir, 'src-tauri/resources/server/node_modules/better-sqlite3/prebuilds')
  if (existsSync(prebuildDir)) {
    const keep = `${process.platform}-${process.arch}.node`
    for (const name of readdirSync(prebuildDir)) {
      if (name.endsWith('.node') && name !== keep) {
        unlinkSync(join(prebuildDir, name))
      }
    }
  }
}

if (wanted('public')) {
  assertNoDevClient(resolve(rootDir, 'src-tauri/resources/public'))
}

/**
 * The backend is a Node app, so a client machine needs a Node runtime. The launcher
 * already looks for `node(.exe)` inside resources (find_node_executable in lib.rs),
 * and copying the build machine's own runtime keeps it ABI-compatible with the
 * server's native modules. A bare installer then works with no Node install.
 */
if (wanted('node')) {
  const nodeDir = resolve(rootDir, 'src-tauri/resources/node')
  rmSync(nodeDir, { recursive: true, force: true })
  mkdirSync(nodeDir, { recursive: true })
  const nodeName = process.platform === 'win32' ? 'node.exe' : 'node'
  const nodeDest = resolve(nodeDir, nodeName)
  copyFileSync(process.execPath, nodeDest)
  if (statSync(nodeDest).size < 20 * 1024 * 1024) {
    throw new Error(`[Build] Bundled Node runtime at ${nodeDest} looks too small to be a real runtime.`)
  }
  console.log(`[Build] Bundled Node runtime ${process.execPath} -> ${nodeDir}`)
}

console.log('[Build] Desktop resources ready.')
