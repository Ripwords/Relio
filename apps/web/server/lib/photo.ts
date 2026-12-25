/// <reference path="./heic-decode.d.ts" />
import { createCanvas, ImageData, loadImage } from '@napi-rs/canvas'
import decodeHeic from 'heic-decode'
import { refuse } from '../services/common'
import { pixelsIn } from './image-size'
import type { DocumentMime } from './sniff'

export type PhotoMime = Exclude<DocumentMime, 'application/pdf'>
export interface Picture { width: number, height: number, data: Uint8ClampedArray<ArrayBuffer> }

/** The largest photo an iPhone takes is 49 million pixels. Opening one needs four bytes for each. */
export const MAX_PIXELS = 50_000_000
/** Half that photo's width and height, which is also what an iPhone takes by default. */
const MAX_SHOWN_PIXELS = MAX_PIXELS / 4
/** The reading model shrinks anything longer than this, and refuses files over 10 MB. */
const READER_EDGE = 2576

export function checkSize(photo: Uint8Array, mime: PhotoMime): void {
  if ((pixelsIn(photo, mime) ?? 0) > MAX_PIXELS) throw refuse('This photo is too large to open here. You can still download it.')
}

let last: Promise<unknown> = Promise.resolve()
/** Opens one picture at a time, so several large ones cannot fill the memory together. */
export function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const mine = last.then(work, work)
  last = mine.catch(() => {})
  return mine
}

/** Averages squares of pixels. The result goes over the start of the same memory, so a large photo needs no second copy. */
export function shrink(picture: Picture, maxPixels: number): Picture {
  const { width, height, data } = picture
  const side = Math.ceil(Math.sqrt(width * height / maxPixels))
  if (side <= 1) return picture
  const [w, h, count] = [Math.floor(width / side), Math.floor(height / side), side * side]
  let to = 0
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const from = (y * width + x) * side * 4
      for (let channel = 0; channel < 4; channel++) {
        let sum = 0
        for (let row = 0; row < side; row++) {
          for (let column = 0; column < side; column++) sum += data[from + (row * width + column) * 4 + channel] ?? 0
        }
        data[to++] = sum / count
      }
    }
  }
  return { width: w, height: h, data: data.subarray(0, to) }
}

export async function openHeic(heic: Uint8Array): Promise<Picture> {
  checkSize(heic, 'image/heic')
  return shrink(await decodeHeic({ buffer: heic }), MAX_SHOWN_PIXELS)
}

const drawn = ({ width, height, data }: Picture) => {
  const canvas = createCanvas(width, height)
  canvas.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0)
  return canvas
}

/** Browsers other than Safari cannot show HEIC. */
export const toJpeg = (heic: Uint8Array): Promise<Buffer> => inTurn(async () => drawn(await openHeic(heic)).encode('jpeg', 85))

/** A copy the reading model accepts. The model ignores the rotation a camera records, so the copy is turned upright. */
export const photoForReader = (photo: Uint8Array, mime: PhotoMime): Promise<Buffer> => inTurn(async () => {
  checkSize(photo, mime)
  const source = mime === 'image/heic' ? drawn(await openHeic(photo)) : await loadImage(photo)
  const scale = Math.min(1, READER_EDGE / Math.max(source.width, source.height))
  const canvas = createCanvas(Math.max(1, Math.round(source.width * scale)), Math.max(1, Math.round(source.height * scale)))
  const context = canvas.getContext('2d')
  context.fillStyle = 'white'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.imageSmoothingQuality = 'high'
  context.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas.encode('jpeg', 90)
})
