import { encode } from 'uqr'

/** The squares of a QR code, dark ones true, with the clear edge a camera needs around them. */
export const qrCells = (text: string): boolean[][] => encode(text, { ecc: 'M', border: 4 }).data

/** One path for every dark square, a row of them at a time, on a grid of one unit a square. */
export function qrPath(cells: boolean[][]): string {
  let path = ''
  const size = cells.length
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!cells[x]?.[y]) continue
      let width = 1
      while (cells[x + width]?.[y]) width++
      path += `M${x} ${y}h${width}v1h-${width}z`
      x += width
    }
  }
  return path
}
