// The job owns polling Google. Refreshing the page only needs the public device challenge.
export default defineEventHandler(event => {
  setResponseHeader(event, 'Cache-Control', 'private, no-store')
  return { challenge: googleChallenge() }
})
