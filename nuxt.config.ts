import tailwindcss from '@tailwindcss/vite'

// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2026-08-23',

  css: ['~/assets/css/main.css'],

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
    // Declared explicitly rather than left to CSS scanning so the two families are
    // always resolved and self-hosted, with no request to fonts.googleapis.com.
    families: [
      { name: 'Bricolage Grotesque', provider: 'google', weights: [400, 500, 600, 700, 800] },
      { name: 'Plus Jakarta Sans', provider: 'google', weights: [400, 500, 600, 700] },
      { name: 'JetBrains Mono', provider: 'google', weights: [400, 500, 600] },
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
      siteUrl: process.env.NUXT_PUBLIC_SITE_URL || 'http://localhost:3000',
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
