import { extractText, getDocumentProxy } from 'unpdf'

/** 'open' needs no password. 'locked' opens with none of those given. */
export type PdfLock = 'open' | 'locked' | { password: string }

export async function pdfLock(bytes: Uint8Array, passwords: string[]): Promise<PdfLock> {
  for (const password of [undefined, ...passwords]) {
    try {
      const pdf = await getDocumentProxy(new Uint8Array(bytes), { password })
      await pdf.loadingTask.destroy()
      return password === undefined ? 'open' : { password }
    }
    catch (error) {
      // A file that is broken rather than locked is for its reader to report.
      if (!(error instanceof Error && error.name === 'PasswordException')) return 'open'
    }
  }
  return 'locked'
}

/** All of the text, one page per line break. Null when the file cannot be opened. */
export async function pdfText(bytes: Uint8Array, password?: string): Promise<string | null> {
  // PDF.js takes ownership of what it is given, so it gets a copy.
  const pdf = await getDocumentProxy(new Uint8Array(bytes), { password }).catch(() => null)
  if (!pdf) return null
  try { return (await extractText(pdf, { mergePages: false })).text.join('\n').trim() }
  catch { return null }
  finally { await pdf.loadingTask.destroy() }
}
