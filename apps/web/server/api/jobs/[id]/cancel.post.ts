export default defineEventHandler(event => jobs().cancel(idOf(event)))
