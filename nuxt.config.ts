import tailwindcss from '@tailwindcss/vite'

// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2026-08-23',

  css: ['~/assets/css/main.css'],

  // The desktop launcher probes 127.0.0.1:3000, but "localhost" resolves to ::1 on
  // Windows, so the dev server must bind IPv4 or the launcher starts a second backend.
  devServer: {
    host: '127.0.0.1',
  },

  modules: [
    '@nuxt/fonts',
    '@vueuse/nuxt',
    'nuxt-lucide-icons',
  ],

  // Tailwind CSS v4 ships as a Vite plugin, not a Nuxt module.
  // Design tokens live in `app/assets/css/tailwind.css`.
  vite: {
    plugins: [tailwindcss()],
  },

  /*
   * Auto-import uses Nuxt's directory-prefix default, which gives the component
   * namespacing this app is built around:
   *   app/components/ui/Container.vue         -> <UiContainer>
   *   app/components/site/Header.vue          -> <SiteHeader>
   *   app/components/validator/Uploader.vue   -> <ValidatorUploader>
   * Adding a directory is all it takes to add an area.
   */

  fonts: {
    // Declared explicitly rather than left to CSS scanning so the three families are
    // always resolved and self-hosted, with no request to fonts.googleapis.com.
    // The world is a departures hall: a signage grotesque for the whole UI, its
    // condensed cut for headings, and a board-digit mono for every number that the
    // user compares.
    families: [
      { name: 'Archivo', provider: 'google', weights: [400, 500, 600, 700, 800] },
      { name: 'Archivo Narrow', provider: 'google', weights: [500, 600, 700] },
      { name: 'Spline Sans Mono', provider: 'google', weights: [400, 500, 600, 700] },
    ],
  },

  runtimeConfig: {
    // Server-only SQLite database file. Never exposed to the client.
    db: {
      path: process.env.NUXT_DB_PATH || '.data/cookie-validator.sqlite',
    },
    public: {
      // Absolute origin of the deployed site, used for canonical/OG tags.
      // Override per environment with NUXT_PUBLIC_SITE_URL — see .env.example.
      // Desktop releases have no public site origin. Keeping the fallback empty stops a
      // localhost URL from being baked into the packaged frontend.
      siteUrl: process.env.NUXT_PUBLIC_SITE_URL || '',
      licenseServerUrl: process.env.NUXT_PUBLIC_LICENSE_SERVER_URL || 'https://key-dashboard-rouge.vercel.app',
    },
  },

  lucide: {
    namePrefix: 'Icon',
  },

  typescript: {
    strict: true,
    typeCheck: true,
  },

  devtools: { enabled: process.env.NODE_ENV !== 'production' },
  nitro: {
    prerender: {
      routes: ['/', '/validate', '/platforms', '/history', '/200.html'],
      crawlLinks: true,
    },
    routeRules: {
      '/api/**': {
        cors: true,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, HEAD, POST, PUT, DELETE, PATCH, OPTIONS',
          'Access-Control-Allow-Headers': '*',
          'Access-Control-Expose-Headers': '*',
          'Access-Control-Allow-Private-Network': 'true',
          'Access-Control-Max-Age': '86400',
        },
      },
    },
  },
})
