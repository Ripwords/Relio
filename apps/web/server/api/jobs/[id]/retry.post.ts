export default defineEventHandler(event => jobs().retry(idOf(event)))
