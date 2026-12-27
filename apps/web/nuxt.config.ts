import { fileURLToPath } from 'node:url'

export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  modules: ['@nuxt/ui'],
  css: ['~/assets/css/main.css'],
  components: [{ path: '~/components', pathPrefix: false }],
  devtools: { enabled: false },
  telemetry: false,
  typescript: { strict: true },
  // Fonts and icons ship with the app. A private server should not call out to a CDN.
  fonts: { providers: { google: false, googleicons: false, bunny: false, fontshare: false, fontsource: false, adobe: false } },
  icon: { provider: 'server', serverBundle: { collections: ['lucide'] }, clientBundle: { scan: true } },
  app: {
    head: {
      title: 'Relio',
      htmlAttrs: { lang: 'en-MY' },
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
        { name: 'robots', content: 'noindex, nofollow' },
        { name: 'referrer', content: 'same-origin' },
        { name: 'apple-mobile-web-app-capable', content: 'yes' },
        { name: 'apple-mobile-web-app-title', content: 'Relio' },
      ],
      link: [
        { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' },
        { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
        { rel: 'manifest', href: '/manifest.webmanifest' },
      ],
    },
  },
  runtimeConfig: {
    sessionCookieSecure: '',
  },
  routeRules: {
    '/**': {
      headers: {
        'X-Frame-Options': 'DENY',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'same-origin',
      },
    },
    '/api/**': { headers: { 'Cache-Control': 'no-store' } },
    // Opened from a code on the screen, with a link after the #. It must not be kept, or passed on to another site.
    '/phone': { headers: { 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' } },
  },
  hooks: {
    'nitro:config'(config) {
      if (config.dev || typeof config.errorHandler !== 'string') return
      config.alias = { ...config.alias, '#page-error-handler': config.errorHandler }
      config.errorHandler = fileURLToPath(new URL('./server/error.ts', import.meta.url))
    },
  },
  nitro: {
    experimental: { tasks: true },
    externals: { inline: ['drizzle-orm'], traceInclude: ['node_modules/zxing-wasm/dist/reader/zxing_reader.wasm'] },
    scheduledTasks: {
      '15 3 * * *': ['documents:check'],
      '45 3 * * *': ['documents:purge'],
      '20 7 * * 1': ['rules:watch'],
      '5 * * * *': ['mail:check'],
    },
  },
})
