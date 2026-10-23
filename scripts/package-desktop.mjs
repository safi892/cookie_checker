import { execFileSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Desktop packaging pipeline.
 *
 * 1. `nuxt build` produces the Nitro server that powers the local validation engine.
 * 2. `nuxt generate` produces the static frontend Tauri embeds. It must run after the
 *    server has been copied out, because generate deletes `.output/server`.
 * 3. The build machine's Node runtime is bundled so the installer needs no Node install.
 *
 * Static-only output cannot run the validation API, so the release keeps the API
 * server while shipping every page as prerendered SSG output.
 */
const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const nuxtBin = resolve(rootDir, 'node_modules/nuxt/bin/nuxt.mjs')
const syncScript = resolve(rootDir, 'scripts/sync-server-assets.mjs')

// No localhost URLs baked into the static frontend's runtime config.
const buildEnv = { ...process.env, NODE_ENV: 'production', NUXT_PUBLIC_SITE_URL: '' }

function run(label, script, args) {
  console.log(`\n[Package] ${label}`)
  execFileSync(process.execPath, [script, ...args], { cwd: rootDir, stdio: 'inherit', env: buildEnv })
}

run('nuxt build (local validation engine)', nuxtBin, ['build'])
run('copy server bundle', syncScript, ['server'])

run('nuxt generate (static SSG frontend)', nuxtBin, ['generate'])
run('copy static frontend', syncScript, ['public'])

run('bundle Node runtime', syncScript, ['node'])

console.log('\n[Package] Desktop resources are ready for `tauri build`.')
