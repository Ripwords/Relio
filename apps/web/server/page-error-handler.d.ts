declare module '#page-error-handler' {
  import type { NitroErrorHandler } from 'nitropack/types'

  /** Nuxt's own error handler. `nuxt.config.ts` sets the alias. */
  const handler: NitroErrorHandler
  export default handler
}
