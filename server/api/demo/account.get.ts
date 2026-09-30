/**
 * A self-contained demo target so the validation-first pipeline can be exercised
 * end-to-end without any third-party account. It reads the `demo_session` cookie
 * that Puppeteer loads into the isolated context:
 *
 *   demo_session=valid  -> renders an authenticated page ([data-user-menu])
 *   anything else / none -> renders a signed-out page ([data-login])
 *
 * The matching site profile is seeded for hostname "localhost" (see server/plugins).
 */
export default defineEventHandler((event) => {
  const session = getCookie(event, 'demo_session')
  const authed = session === 'valid'
  setHeader(event, 'content-type', 'text/html; charset=utf-8')

  return authed
    ? `<!doctype html><html><head>
         <title>demo@user · Account</title>
         <meta property="og:site_name" content="CookieCheck Demo">
         <meta name="description" content="Demo Plus plan · member since 2024">
       </head>
       <body><main data-user-menu>Signed in as demo@user · Account dashboard</main></body></html>`
    : `<!doctype html><html><head><title>Sign in</title></head>
       <body><div data-login><a href="/login">Please sign in</a></div></body></html>`
})
