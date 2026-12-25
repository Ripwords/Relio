/// <reference path="./heic-convert.d.ts" />
import { readFile as readFromDisk } from 'node:fs/promises'
import { createRequire } from 'node:module'
import heicConvert from 'heic-convert'
import { extractText, getDocumentProxy, renderPageAsImage } from 'unpdf'
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader'
import type { DocumentMime } from './sniff'

/** The code sits on the first or last page of an invoice. Longer files are statements. */
const QR_PAGES = 3
const MAX_TEXT = 100_000

let ready: Promise<unknown> | undefined
/** The library fetches its reader from a CDN unless it is given one. */
const loadReader = () => ready ??= readFromDisk(createRequire(import.meta.url).resolve('zxing-wasm/reader/zxing_reader.wasm'))
  .then(wasm => prepareZXingModule({ overrides: { wasmBinary: new Uint8Array(wasm).buffer }, fireImmediately: true }))

async function codesIn(image: Uint8Array): Promise<string[]> {
  await loadReader()
  const found = await readBarcodes(image, { formats: ['QRCode'], tryHarder: true, maxNumberOfSymbols: 4 })
  return found.filter(code => code.isValid).map(code => code.text)
}

/** Browsers other than Safari cannot show HEIC. */
export async function toJpeg(heic: Uint8Array): Promise<Buffer> {
  return Buffer.from(await heicConvert({ buffer: heic, format: 'JPEG', quality: 0.85 }))
}

export interface FileContents { text: string, codes: string[] }

export async function readFile(bytes: Uint8Array, mime: DocumentMime): Promise<FileContents> {
  if (mime !== 'application/pdf') return { text: '', codes: await codesIn(mime === 'image/heic' ? await toJpeg(bytes) : bytes) }
  // PDF.js takes ownership of what it is given, so it gets a copy.
  const pdf = await getDocumentProxy(new Uint8Array(bytes))
  try {
    const { text } = await extractText(pdf, { mergePages: false })
    const pages = [...new Set([1, 2, pdf.numPages])].filter(n => n <= pdf.numPages).slice(0, QR_PAGES)
    const codes: string[] = []
    for (const page of pages) {
      codes.push(...await codesIn(await renderPageAsImage(pdf, page, { canvasImport: () => import('@napi-rs/canvas'), scale: 2 })))
    }
    return { text: text.join('\n').slice(0, MAX_TEXT), codes: [...new Set(codes)] }
  }
  finally {
    await pdf.loadingTask.destroy()
  }
}
