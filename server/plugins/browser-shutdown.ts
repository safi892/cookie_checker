/** Close the shared headless browser when Nitro shuts down. */
export default defineNitroPlugin((nitro) => {
  nitro.hooks.hook('close', async () => {
    await closeBrowser()
  })
})
