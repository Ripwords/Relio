/** What one press confirmed, and how many it left for the person. With some left, the list under it names them. */
export function confirmedLine(confirmed: number, left: number): string {
  const done = confirmed ? `Confirmed ${confirmed}` : 'Nothing confirmed'
  return left ? `${done}. ${left} ${left === 1 ? 'needs' : 'need'} you:` : done
}

/** What Undo put back, and what it left because it was changed after the press. */
export function undoneLine(undone: number, changed: number): string {
  const back = undone ? `${undone} back to suggested` : 'Nothing undone'
  return changed ? `${back}. ${changed} ${changed === 1 ? 'was changed since, so it stays' : 'were changed since, so they stay'} confirmed.` : back
}
