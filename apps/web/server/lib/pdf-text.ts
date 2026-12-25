import { extractText, getDocumentProxy } from 'unpdf'

/** All of the text, one page per line break. Null when the file cannot be opened. */
export async function pdfText(bytes: Uint8Array): Promise<string | null> {
  // PDF.js takes ownership of what it is given, so it gets a copy.
  const pdf = await getDocumentProxy(new Uint8Array(bytes)).catch(() => null)
  if (!pdf) return null
  try { return (await extractText(pdf, { mergePages: false })).text.join('\n').trim() }
  catch { return null }
  finally { await pdf.loadingTask.destroy() }
}
