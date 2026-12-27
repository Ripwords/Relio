export default defineEventHandler(async (event) => {
  await jobs().seen(idOf(event))
  return { ok: true }
})
