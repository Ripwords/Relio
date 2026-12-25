import { getRequestURL, send, setResponseHeaders, setResponseStatus } from 'h3'
import type { NitroErrorHandler } from 'nitropack/types'
import pageErrorHandler from '#page-error-handler'
import { describeError } from './utils/describe-error'

type DefaultHandler = Parameters<NitroErrorHandler>[2]['defaultHandler']

/**
 * Replaces the framework's logging of failed requests, which prints the whole address and the whole
 * error. Those hold search words and the values of a failed query. The responses stay the same.
 */
const handler: NitroErrorHandler = async (error, event, { defaultHandler }) => {
  if (error.unhandled || error.fatal) {
    console.error(`[request error] ${event.method} ${getRequestURL(event).pathname}\n${describeError(error)}`)
  }
  const silent: DefaultHandler = (e, ev, options) => defaultHandler(e, ev, { ...options, silent: true })
  await pageErrorHandler(error, event, { defaultHandler: silent })
  if (event.handled) return
  const response = await silent(error, event, { json: true })
  setResponseHeaders(event, response.headers)
  setResponseStatus(event, response.status, response.statusText)
  return send(event, typeof response.body === 'string' ? response.body : JSON.stringify(response.body, null, 2))
}

export default handler
