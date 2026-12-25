import { PDFDocument } from '@napi-rs/canvas'

type PageContext = ReturnType<PDFDocument['beginPage']>

export type SummaryLine =
  | { kind: 'title' | 'heading' | 'note', text: string }
  | { kind: 'row' | 'total', text: string, value: string }

const PAGE = { width: 595, height: 842, margin: 56 }
const RIGHT = PAGE.width - PAGE.margin
const FONTS = '"Noto Sans", "Noto Sans CJK SC", "Noto Sans Tamil", sans-serif'
const STYLE = {
  title: { font: `bold 20px ${FONTS}`, height: 32, before: 0 },
  heading: { font: `bold 12px ${FONTS}`, height: 20, before: 16 },
  row: { font: `11px ${FONTS}`, height: 17, before: 0 },
  total: { font: `bold 11px ${FONTS}`, height: 20, before: 2 },
  note: { font: `10px ${FONTS}`, height: 15, before: 0 },
} as const

function wrap(ctx: PageContext, text: string, width: number): string[] {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(/(?<=\s)/)) {
    // A name without spaces still has to fit, so a word longer than the line breaks by character.
    for (const part of ctx.measureText(word).width > width ? Array.from(word) : [word]) {
      if (line && ctx.measureText(line + part.trimEnd()).width > width) {
        lines.push(line.trimEnd())
        line = ''
      }
      line += part
    }
  }
  return [...lines, line.trimEnd()]
}

export function summaryPdf(title: string, lines: SummaryLine[]): Buffer {
  const pdf = new PDFDocument({ title })
  let ctx = pdf.beginPage(PAGE.width, PAGE.height)
  let y: number = PAGE.margin
  const need = (height: number): void => {
    if (y + height <= PAGE.height - PAGE.margin) return
    pdf.endPage()
    ctx = pdf.beginPage(PAGE.width, PAGE.height)
    y = PAGE.margin
  }
  for (const line of lines) {
    const style = STYLE[line.kind]
    // A heading alone at the foot of a page says nothing, so it moves with what follows.
    need(style.before + style.height * (line.kind === 'heading' ? 3 : 1))
    y += style.before
    ctx.font = style.font
    ctx.fillStyle = line.kind === 'note' ? '#555555' : '#111111'
    const valueWidth = 'value' in line ? ctx.measureText(line.value).width + 16 : 0
    wrap(ctx, line.text, RIGHT - PAGE.margin - valueWidth).forEach((text, i) => {
      need(style.height)
      ctx.font = style.font
      ctx.fillStyle = line.kind === 'note' ? '#555555' : '#111111'
      if (i === 0 && line.kind === 'total') ctx.fillRect(PAGE.margin, y, RIGHT - PAGE.margin, 0.75)
      ctx.textAlign = 'left'
      ctx.fillText(text, PAGE.margin, y + style.height * 0.75)
      if (i === 0 && 'value' in line) {
        ctx.textAlign = 'right'
        ctx.fillText(line.value, RIGHT, y + style.height * 0.75)
      }
      y += style.height
    })
  }
  pdf.endPage()
  return pdf.close()
}
