import PDFDocument from 'pdfkit'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'

export const pdfColors = {
  primary: '#5b21b6', accent: '#8b5cf6', teal: '#14b8a6', ink: '#172033', muted: '#64748b',
  lavender: '#f5f3ff', mint: '#f0fdfa', slate: '#f8fafc', border: '#e2e8f0',
}

type Organization = { name?: string | null, logo?: string | null } | null | undefined
type DocumentOptions = {
  organization: Organization
  title: string
  reference?: string
  date?: string
  status?: string
  landscape?: boolean
  footer?: string
}
type Detail = readonly [label: string, value: string | number | null | undefined]
type Column = { label: string, width: number, align?: 'left' | 'center' | 'right' }
type Stat = { label: string, value: string | number, background?: string, color?: string }

export async function loadPdfImage(filename: string | null | undefined) {
  if (!filename) return undefined
  const root = path.resolve(process.env.OPENDOJO_PUBLIC_DIR || process.cwd() + '/public')
  const resolved = path.resolve(root, filename.replace(/^[/\\]+/, ''))
  if (!resolved.startsWith(`${root}${path.sep}`)) return undefined
  try {
    return await sharp(await readFile(resolved), { limitInputPixels: 16_000_000 })
      .resize({ width: 600, height: 600, fit: 'inside', withoutEnlargement: true }).png().toBuffer()
  } catch { return undefined }
}

// All downloadable receipts and reports share the original purple receipt design.
// Layout is measured before drawing; continuation pages repeat the branding.
export class BrandedPdf {
  readonly doc: PDFKit.PDFDocument
  readonly x = 50
  readonly width: number
  readonly bottom: number
  readonly completed: Promise<Buffer>
  y = 172
  private readonly generated = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })

  constructor(private options: DocumentOptions, private logo?: Buffer) {
    this.doc = new PDFDocument({ size: 'A4', layout: options.landscape ? 'landscape' : 'portrait', margin: 50, bufferPages: true, info: { Title: `${options.title}${options.reference ? ` ${options.reference}` : ''}`, Author: options.organization?.name || 'OpenDojos' } })
    this.width = this.doc.page.width - this.x * 2
    this.bottom = this.doc.page.height - 110
    const chunks: Buffer[] = []
    this.completed = new Promise((resolve, reject) => {
      this.doc.on('data', chunk => chunks.push(chunk))
      this.doc.on('end', () => resolve(Buffer.concat(chunks)))
      this.doc.on('error', reject)
    })
    this.header(false)
  }

  private fitted(text: string, width: number, size: number, minimum = 9) {
    const { doc } = this
    doc.fontSize(size)
    while (size > minimum && doc.widthOfString(text) > width) doc.fontSize(--size)
    return size
  }

  private header(continued: boolean) {
    const { doc, x, width, options } = this
    const height = continued ? 88 : 158
    doc.save().rect(0, 0, doc.page.width, height).fill(pdfColors.primary)
    doc.circle(doc.page.width - 12, 8, continued ? 65 : 102).fillOpacity(0.14).fill('#c4b5fd').fillOpacity(1)
    doc.circle(doc.page.width - 85, height - 33, continued ? 30 : 58).fillOpacity(0.12).fill('#ddd6fe').restore()
    const size = continued ? 40 : 58
    const top = continued ? 20 : 38
    doc.roundedRect(x, top, size, size, continued ? 10 : 15).fill('#ffffff')
    if (this.logo) doc.image(this.logo, x + 8, top + 8, { fit: [size - 16, size - 16], align: 'center', valign: 'center' })
    const textX = x + size + 18
    const textWidth = width - size - 18 - 90
    doc.font('Helvetica-Bold').fillColor('#ffffff')
    this.fitted(options.organization?.name || 'OpenDojos', textWidth, continued ? 14 : 20)
    doc.text(options.organization?.name || 'OpenDojos', textX, continued ? 23 : 45, { width: textWidth, lineBreak: false })
    doc.font('Helvetica').fillColor('#ddd6fe')
    this.fitted(options.title.toUpperCase(), width - size - 18 - 160, continued ? 8 : 10)
    doc.text(options.title.toUpperCase(), textX, continued ? 46 : 72, { width: width - size - 18, lineBreak: false })
    if (options.status) doc.font('Helvetica-Bold').fontSize(11).fillColor('#ffffff').text(options.status, x + width - 85, continued ? 24 : 46, { width: 85, align: 'right', lineBreak: false })
    doc.font('Helvetica').fontSize(9).fillColor('#ddd6fe')
    const receipt = options.title.toLowerCase().includes('receipt')
    if (options.reference) {
      this.fitted(options.reference, 220, 9, 6)
      doc.text(options.reference, x + width - 220, continued ? 47 : receipt ? 67 : 99, { width: 220, lineBreak: false, align: 'right' })
    }
    if (!continued && options.date) doc.fontSize(9).text(options.date, x + width - 220, receipt ? 82 : 115, { width: 220, align: 'right', lineBreak: false })
    doc.font('Helvetica').fontSize(11).fillColor(pdfColors.ink)
    this.y = continued ? 105 : 172
    doc.x = x; doc.y = this.y
  }

  newPage() { this.doc.addPage(); this.header(true) }
  ensureSpace(height: number) { if (this.y + height > this.bottom) this.newPage() }

  section(title: string, color = pdfColors.accent) {
    this.ensureSpace(110)
    this.doc.roundedRect(this.x, this.y + 2, 6, 18, 3).fill(color)
    this.doc.font('Helvetica-Bold').fontSize(14).fillColor(pdfColors.ink).text(title, this.x + 16, this.y + 1, { width: this.width - 16 })
    this.y = Math.max(this.y + 30, this.doc.y + 10)
  }

  hero(label: string, value: string, badge?: string) {
    this.ensureSpace(118)
    const { doc, x, y, width } = this
    doc.roundedRect(x, y, width, 100, 16).fill(pdfColors.lavender)
    doc.roundedRect(x, y, 7, 100, 4).fill(pdfColors.accent)
    doc.font('Helvetica-Bold').fontSize(11).fillColor(pdfColors.primary).text(label.toUpperCase(), x + 27, y + 20, { width: width - 54, lineBreak: false })
    doc.fillColor(pdfColors.ink)
    this.fitted(value, width - (badge ? 175 : 54), 30, 14)
    doc.text(value, x + 27, y + 39, { width: width - 54, lineBreak: false })
    if (badge) {
      doc.roundedRect(x + width - 121, y + 31, 94, 34, 17).fill('#dcfce7')
      doc.font('Helvetica-Bold').fontSize(10).fillColor('#15803d').text(badge, x + width - 114, y + 42, { width: 80, align: 'center', lineBreak: false })
    }
    this.y += 118
  }

  // Explicit wrapping also handles long references with no spaces, so no PDFKit
  // text call can silently flow onto an unbranded page or cover the footer.
  private lines(text: string, width: number) {
    const lines: string[] = []
    for (const paragraph of text.split('\n')) {
      let line = ''
      for (const word of paragraph.split(/\s+/)) {
        if (line && this.doc.widthOfString(`${line} ${word}`) > width) { lines.push(line); line = '' }
        for (const char of Array.from(`${line ? ' ' : ''}${word}`)) {
          if (line && this.doc.widthOfString(line + char) > width) { lines.push(line); line = '' }
          line += char
        }
      }
      lines.push(line)
    }
    return lines
  }

  details(items: readonly Detail[], tint = pdfColors.slate) {
    const { doc, x, width } = this
    const labelWidth = Math.min(135, width * 0.29)
    const valueWidth = width - labelWidth - 49
    const rows = items.flatMap(([label, value]) => {
      doc.font('Helvetica').fontSize(14)
      const values = this.lines(String(value ?? 'Not supplied'), valueWidth)
      doc.font('Helvetica-Bold').fontSize(10)
      const labels = this.lines(label.toUpperCase(), labelWidth)
      const result: Array<{ labels: string[], values: string[], height: number }> = []
      const maxLines = Math.max(1, Math.floor((this.bottom - 172 - 32) / 17))
      for (let offset = 0; offset < values.length; offset += maxLines) {
        const part = values.slice(offset, offset + maxLines)
        result.push({ labels, values: part, height: Math.max(31, part.length * 17 + 12, labels.length * 12 + 12) })
      }
      return result
    })
    let index = 0
    while (index < rows.length) {
      this.ensureSpace(rows[index]!.height + 20)
      let end = index
      let height = 20
      while (end < rows.length && this.y + height + rows[end]!.height <= this.bottom) height += rows[end++]!.height
      doc.roundedRect(x, this.y, width, height, 12).fill(tint)
      let rowY = this.y + 14
      for (; index < end; index++) {
        const row = rows[index]!
        doc.font('Helvetica-Bold').fontSize(10).fillColor(pdfColors.muted).text(row.labels.join('\n'), x + 18, rowY + 1, { width: labelWidth, lineGap: 0 })
        doc.font('Helvetica').fontSize(14).fillColor(pdfColors.ink).text(row.values.join('\n'), x + labelWidth + 30, rowY - 3, { width: valueWidth, align: 'right', lineGap: 0 })
        if (index < end - 1) doc.strokeColor(pdfColors.border).lineWidth(0.7).moveTo(x + 18, rowY + row.height - 7).lineTo(x + width - 18, rowY + row.height - 7).stroke()
        rowY += row.height
      }
      this.y += height + 19
    }
  }

  note(text: string, tint = pdfColors.lavender) {
    const { doc, x, width } = this
    doc.font('Helvetica').fontSize(10)
    const lines = this.lines(text, width - 28)
    for (let offset = 0; offset < lines.length; offset += 25) {
      const part = lines.slice(offset, offset + 25)
      const height = part.length * 13 + 28
      this.ensureSpace(height + 14)
      doc.roundedRect(x, this.y, width, height, 10).fill(tint)
      doc.font('Helvetica').fontSize(10).fillColor(pdfColors.ink).text(part.join('\n'), x + 14, this.y + 14, { width: width - 28 })
      this.y += height + 14
    }
  }

  stats(items: readonly Stat[], columns = 2) {
    const gap = 8
    const cardWidth = (this.width - (columns - 1) * gap) / columns
    for (let offset = 0; offset < items.length; offset += columns) {
      this.ensureSpace(78)
      const group = items.slice(offset, offset + columns)
      const cards = group.map(stat => {
        this.doc.font('Helvetica-Bold').fontSize(15)
        const values = this.lines(String(stat.value), cardWidth - 24)
        this.doc.font('Helvetica-Bold').fontSize(8)
        return { stat, values, labels: this.lines(stat.label.toUpperCase(), cardWidth - 24) }
      })
      const height = Math.max(...cards.map(card => 28 + card.values.length * 18 + card.labels.length * 10))
      this.ensureSpace(height + 16)
      cards.forEach(({ stat, values, labels }, index) => {
        const x = this.x + index * (cardWidth + gap)
        this.doc.roundedRect(x, this.y, cardWidth, height, 10).fill(stat.background || (index % 2 ? pdfColors.mint : pdfColors.lavender))
        this.doc.font('Helvetica-Bold').fontSize(15).fillColor(stat.color || pdfColors.primary).text(values.join('\n'), x + 12, this.y + 12, { width: cardWidth - 24 })
        this.doc.font('Helvetica-Bold').fontSize(8).fillColor(pdfColors.muted).text(labels.join('\n'), x + 12, this.y + 18 + values.length * 18, { width: cardWidth - 24 })
      })
      this.y += height + 16
    }
  }

  progress(percent: number, ready = false) {
    this.ensureSpace(28)
    this.doc.roundedRect(this.x + 12, this.y, this.width - 24, 8, 4).fill('#ddd6fe')
    const filled = (this.width - 24) * Math.min(100, Math.max(0, percent)) / 100
    if (filled > 0) this.doc.roundedRect(this.x + 12, this.y, filled, 8, Math.min(4, filled / 2)).fill(ready ? '#16a34a' : pdfColors.accent)
    this.y += 28
  }

  table(columns: readonly Column[], rows: readonly (readonly (string | number | null | undefined)[])[], empty = 'No records available.') {
    if (!rows.length) { this.note(empty, pdfColors.slate); return }
    const { doc, x, width } = this
    const total = columns.reduce((sum, column) => sum + column.width, 0)
    const widths = columns.map(column => column.width / total * width)
    const fontSize = columns.length > 5 ? 8 : 9
    doc.font('Helvetica-Bold').fontSize(fontSize)
    const headerHeight = Math.max(28, ...columns.map((column, index) => this.lines(column.label.toUpperCase(), widths[index]! - 14).length * 11 + 16))
    const header = () => {
      doc.roundedRect(x, this.y, width, headerHeight, 5).fill(pdfColors.primary)
      let columnX = x
      columns.forEach((column, index) => {
        doc.font('Helvetica-Bold').fontSize(fontSize).fillColor('#ffffff').text(column.label.toUpperCase(), columnX + 7, this.y + 8, { width: widths[index]! - 14, align: column.align || 'left' })
        columnX += widths[index]!
      })
      this.y += headerHeight
    }
    doc.font('Helvetica').fontSize(fontSize)
    const firstRowLines = Math.max(...columns.map((_, index) => this.lines(String(rows[0]?.[index] ?? '-'), widths[index]! - 14).length))
    const firstRowHeight = firstRowLines * 12 + 14
    this.ensureSpace(headerHeight + Math.min(firstRowHeight, this.bottom - 172 - headerHeight))
    header()
    rows.forEach((row, rowIndex) => {
      doc.font('Helvetica').fontSize(fontSize)
      const cells = columns.map((_, index) => this.lines(String(row[index] ?? '-'), widths[index]! - 14))
      const count = Math.max(...cells.map(cell => cell.length))
      let offset = 0
      while (offset < count) {
        const remaining = Math.min(count - offset, Math.floor((this.bottom - this.y - 14) / 12))
        if (remaining < 1 || (offset === 0 && remaining < count && count * 12 + 14 < this.bottom - 105 - headerHeight)) { this.newPage(); header(); continue }
        const height = remaining * 12 + 14
        doc.rect(x, this.y, width, height).fill(rowIndex % 2 ? '#ffffff' : pdfColors.lavender)
        let columnX = x
        columns.forEach((column, index) => {
          doc.font('Helvetica').fontSize(fontSize).fillColor(pdfColors.ink).text(cells[index]!.slice(offset, offset + remaining).join('\n'), columnX + 7, this.y + 7, { width: widths[index]! - 14, align: column.align || 'left', lineGap: 1 })
          columnX += widths[index]!
        })
        this.y += height
        offset += remaining
      }
    })
    this.y += 20
  }

  async finish() {
    const { doc, x, width } = this
    const pages = doc.bufferedPageRange()
    for (let index = pages.start; index < pages.start + pages.count; index++) {
      doc.switchToPage(index)
      const y = doc.page.height - 92
      doc.strokeColor('#ddd6fe').lineWidth(1).moveTo(x, y).lineTo(x + width, y).stroke()
      doc.font('Helvetica-Bold').fontSize(10).fillColor(pdfColors.primary).text(this.options.footer || 'Prepared for the student and their records.', x, y + 15, { width, align: 'center', lineBreak: false })
      doc.font('Helvetica').fontSize(8).fillColor(pdfColors.muted).text(`Generated ${this.generated}`, x, y + 31, { width, align: 'center', lineBreak: false })
      doc.text(`Page ${index + 1} of ${pages.count}`, x + width - 70, y + 31, { width: 70, align: 'right', lineBreak: false })
    }
    doc.end()
    return this.completed
  }
}

export async function createBrandedPdf(options: DocumentOptions) {
  return new BrandedPdf(options, await loadPdfImage(options.organization?.logo))
}
