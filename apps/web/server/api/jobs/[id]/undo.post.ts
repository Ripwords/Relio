export default defineEventHandler(async (event) => {
  await jobs().undo(idOf(event))
  return { ok: true }
})
