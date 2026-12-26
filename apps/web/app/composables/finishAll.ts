/** Runs changes one after another. If one fails, what went through before it still shows. */
export async function finishAll(changes: (() => Promise<unknown>)[]): Promise<void> {
  try { for (const change of changes) await change() }
  catch (error) {
    await refreshNuxtData()
    throw error
  }
}
