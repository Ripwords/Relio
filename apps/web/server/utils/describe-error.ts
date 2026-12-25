const MAX_CAUSES = 5

/** The stack without its message, which can hold what someone typed. */
function frames(error: Error): string[] {
  const at = error.stack?.indexOf(error.message) ?? -1
  if (!error.stack || at < 0) return []
  return error.stack.slice(at + error.message.length).split('\n').filter(line => line.startsWith('    at '))
}

/**
 * An error as it is safe to log: its kind, its code and where it happened, for it and what caused it.
 * Messages stay out, because a failed query's message lists every value it was given.
 */
export function describeError(error: unknown): string {
  const lines: string[] = []
  let current = error
  for (let i = 0; i < MAX_CAUSES && current instanceof Error; i++, current = current.cause) {
    const code = 'code' in current && typeof current.code === 'string' ? ` ${current.code}` : ''
    const name = current.name === 'Error' ? current.constructor.name : current.name
    lines.push(`${i ? 'caused by ' : ''}${name}${code}`, ...frames(current))
  }
  return lines.join('\n') || 'unknown error'
}

/** Runs a scheduled task. The scheduler logs whatever a task throws, so it gets the safe description. */
export async function withSafeErrors<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  }
  catch (error) {
    const safe = new Error('The task failed.')
    safe.stack = describeError(error)
    throw safe
  }
}
