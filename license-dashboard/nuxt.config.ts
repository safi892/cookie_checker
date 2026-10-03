import tailwindcss from '@tailwindcss/vite'

// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2026-08-23',

  css: ['~/assets/css/main.css'],

  modules: [
    '@nuxt/fonts',
    '@vueuse/nuxt',
  ],

  vite: {
    plugins: [tailwindcss()],
  },

  fonts: {
    families: [
      { name: 'Plus Jakarta Sans', provider: 'google', weights: [400, 500, 600, 700, 800] },
      { name: 'JetBrains Mono', provider: 'google', weights: [400, 500, 600] },
    ],
  },

  runtimeConfig: {
    // Server-side only secrets (never exposed to client)
    adminPassword: process.env.ADMIN_PASSWORD || 'admin123',
    jwtSecret: process.env.JWT_SECRET || 'cookie-validator-secret-license-key-change-in-production',
    sqlitePath: process.env.SQLITE_PATH || '.data/licenses.sqlite',
    databaseUrl: process.env.DATABASE_URL || '',
    public: {
      appName: 'Cookie Validator License Portal',
    },
  },

  typescript: {
    strict: true,
  },
})
