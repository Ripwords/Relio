/** Starts a check of one mailbox and answers at once. */
export default defineEventHandler(event => checkMailSoon(idOf(event)))
