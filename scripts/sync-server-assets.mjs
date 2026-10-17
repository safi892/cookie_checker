import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const rootDir = resolve(__dirname, '..')

/**
 * The Nitro node-server bundle resolves its static public assets relative to the
 * server directory as `../public` (see hardcoded paths like `../public/index.html`
 * in `.output/server/chunks/_/nitro.mjs`). So in the Tauri bundle the layout MUST be:
 *
 *   resources/server/index.mjs        <- spawned by the Rust launcher
 *   resources/public/index.html       <- served by Nitro as ../public
 *
 * We therefore sync BOTH `.output/server` and `.output/public` as siblings under
 * `src-tauri/resources`. Copying only the server (the previous behaviour) made the
 * root route and every page 500 with ENOENT on `resources/public/index.html`, which
 * surfaced in the desktop app as a blank "localhost refused to connect" error page.
 */
const pairs = [
  { src: resolve(rootDir, '.output/server'), dest: resolve(rootDir, 'src-tauri/resources/server') },
  { src: resolve(rootDir, '.output/public'), dest: resolve(rootDir, 'src-tauri/resources/public') },
]

let ok = true
for (const { src, dest } of pairs) {
  if (!existsSync(src)) {
    console.warn(`[Build] Warning: ${src} not found. Run "nuxt build" first.`)
    ok = false
    continue
  }
  // Remove any stale destination so deleted assets don't linger between builds.
  rmSync(dest, { recursive: true, force: true })
  mkdirSync(dest, { recursive: true })
  cpSync(src, dest, { recursive: true })
  console.log(`[Build] Synced ${src} -> ${dest}`)
}

if (ok) {
  console.log('[Build] Server + public assets synced to src-tauri/resources.')
}
