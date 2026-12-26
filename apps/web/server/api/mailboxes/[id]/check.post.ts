export default defineEventHandler((event) => {
  checkMailSoon(idOf(event))
  return { ok: true }
})
