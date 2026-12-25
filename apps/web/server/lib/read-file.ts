/// <reference path="./heic-convert.d.ts" />
import { readFile as readFromDisk } from 'node:fs/promises'
import { createRequire } from 'node:module'
import heicConvert from 'heic-convert'
import { extractText, getDocumentProxy, renderPageAsImage } from 'unpdf'
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader'
import { refuse } from '../services/common'
import { pixelsIn } from './image-size'
import type { DocumentMime } from './sniff'

/** The code sits on the first or last page of an invoice. Longer files are statements. */
const QR_PAGES = 3
const MAX_TEXT = 100_000
/** The largest photo an iPhone takes is 49 million pixels. Opening one needs several bytes for each. */
const MAX_PIXELS = 50_000_000
/** An A4 page drawn at twice its size is 2 million. */
const MAX_PAGE_PIXELS = 8_000_000

const checkSize = (image: Uint8Array, mime: DocumentMime): void => {
  if ((pixelsIn(image, mime) ?? 0) > MAX_PIXELS) throw refuse('This photo is too large to open here. You can still download it.')
}

let last: Promise<unknown> = Promise.resolve()
/** Opens one picture at a time, so several large ones cannot fill the memory together. */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const mine = last.then(work, work)
  last = mine.catch(() => {})
  return mine
}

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
export const toJpeg = (heic: Uint8Array): Promise<Buffer> => inTurn(() => convert(heic))

async function convert(heic: Uint8Array): Promise<Buffer> {
  checkSize(heic, 'image/heic')
  return Buffer.from(await heicConvert({ buffer: heic, format: 'JPEG', quality: 0.85 }))
}

export interface FileContents { text: string, codes: string[] }

export const readFile = (bytes: Uint8Array, mime: DocumentMime): Promise<FileContents> => inTurn(() => read(bytes, mime))

async function read(bytes: Uint8Array, mime: DocumentMime): Promise<FileContents> {
  if (mime !== 'application/pdf') {
    checkSize(bytes, mime)
    return { text: '', codes: await codesIn(mime === 'image/heic' ? await convert(bytes) : bytes) }
  }
  // PDF.js takes ownership of what it is given, so it gets a copy.
  const pdf = await getDocumentProxy(new Uint8Array(bytes), { maxImageSize: MAX_PIXELS })
  try {
    const { text } = await extractText(pdf, { mergePages: false })
    const pages = [...new Set([1, 2, pdf.numPages])].filter(n => n <= pdf.numPages).slice(0, QR_PAGES)
    const codes: string[] = []
    for (const page of pages) {
      try {
        const { width, height } = (await pdf.getPage(page)).getViewport({ scale: 1 })
        const scale = Math.min(2, Math.sqrt(MAX_PAGE_PIXELS / (width * height)))
        codes.push(...await codesIn(await renderPageAsImage(pdf, page, { canvasImport: () => import('@napi-rs/canvas'), scale })))
      }
      catch (error) {
        // The text is worth keeping without the code.
        console.warn(`documents: a page could not be drawn (${error instanceof Error ? error.name : 'unknown'})`)
      }
    }
    return { text: text.join('\n').slice(0, MAX_TEXT), codes: [...new Set(codes)] }
  }
  finally {
    await pdf.loadingTask.destroy()
  }
}
