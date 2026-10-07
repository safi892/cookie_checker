import { cpSync, existsSync, mkdirSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const rootDir = resolve(__dirname, '..')

const src = resolve(rootDir, '.output/server')
const dest = resolve(rootDir, 'src-tauri/resources/server')

if (existsSync(src)) {
  mkdirSync(dest, { recursive: true })
  cpSync(src, dest, { recursive: true })
  console.log('[Build] Successfully synced .output/server to src-tauri/resources/server')
} else {
  console.warn('[Build] Warning: .output/server not found. Run "nuxt build" first.')
}
