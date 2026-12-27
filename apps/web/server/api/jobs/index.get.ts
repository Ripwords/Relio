/** What is running, and what ended that nobody has seen yet. Asked for every second or two while something runs, and not at all otherwise. */
export default defineEventHandler(() => jobs().list())
