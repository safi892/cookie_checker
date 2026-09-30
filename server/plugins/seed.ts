/**
 * Seed the built-in demo site profile once at server startup so the validation
 * pipeline has something testable out of the box. Failures (e.g. DB briefly
 * unavailable) are logged and swallowed — they must not stop the server booting.
 */
export default defineNitroPlugin(async () => {
  try {
    await seedDemoProfile()
  } catch (error) {
    console.warn('[seed] could not seed demo profile:', (error as Error).message)
  }
})
