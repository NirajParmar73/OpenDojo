import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile, writeFile, unlink } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { inflateSync } from 'node:zlib'
import test from 'node:test'
import ts from 'typescript'

const require = createRequire(import.meta.url)
let source = ts.transpileModule(await readFile('server/utils/branded-pdf.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
source = source.replace(/from '([^']+)'/g, (match, specifier) => specifier.startsWith('node:') ? match : `from '${pathToFileURL(require.resolve(specifier)).href}'`)
const { createBrandedPdf, pdfColors, loadPdfImage } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`)

function pages(buffer) {
  const streams = []
  // PDFKit writes LF delimiters. An optional CR before the closing LF would
  // randomly consume a compressed payload's final 0x0d byte and break inflation.
  for (const match of buffer.toString('latin1').matchAll(/stream\r?\n([\s\S]*?)\nendstream/g)) {
    let content
    try { content = inflateSync(Buffer.from(match[1], 'latin1')).toString('latin1') } catch { continue }
    if (!content.includes('BT')) continue
    streams.push([...content.matchAll(/<([a-f\d]+)>/gi)].map(part => Buffer.from(part[1], 'hex').toString('latin1')).join(''))
  }
  assert.equal(streams.length, [...buffer.toString('latin1').matchAll(/\/Type \/Page\b/g)].length, 'Every page contains printable content')
  return streams
}

test('the original colourful receipt fits one page and includes an SVG organization logo', async () => {
  const logo = `.pdf-test-${randomUUID()}.svg`
  await writeFile(`public/${logo}`, '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><circle cx="40" cy="40" r="35" fill="#5b21b6"/></svg>')
  try {
    const pdf = await createBrandedPdf({ organization: { name: 'Sample dojo', logo: `/${logo}` }, title: 'Payment receipt', reference: 'RCP-PREVIEW', status: 'PAID', footer: 'Thank you for your payment.' })
    pdf.hero('Amount received', 'INR 2400.00', 'PAYMENT PAID')
    pdf.section('Student details')
    pdf.details([['Student', 'Sample Student'], ['Program', 'Karate - Goju-Ryu'], ['Dojo', 'South Bopal Dojo Batch 1']])
    pdf.section('Payment details', pdfColors.teal)
    pdf.details([['Fee plan', 'Monthly'], ['Tuition', 'INR 2400.00'], ['Fee period', 'November 2026'], ['Payment method', 'cash']], pdfColors.mint)
    const buffer = await pdf.finish()
    const content = pages(buffer)
    assert.equal(content.length, 1, 'The footer must not create a blank second page')
    assert.match(content[0], /INR 2400.00/)
    assert.match(content[0], /November 2026/)
    assert.match(content[0], /Thank you for your payment/)
    assert.ok(buffer.includes(Buffer.from('/Subtype /Image')), 'SVG logos are converted to a supported image')
  } finally { await unlink(`public/${logo}`) }
})

test('long reports preserve every row and repeat branding and page numbers', async () => {
  const pdf = await createBrandedPdf({ organization: { name: 'Sample dojo' }, title: 'Attendance report' })
  pdf.section('Attendance history')
  pdf.table([{ label: 'Session', width: 1 }, { label: 'Notes', width: 3 }], Array.from({ length: 85 }, (_, index) => [`Session ${index}`, `Full note ${index}: ${'A long attendance note with useful information. '.repeat(3)}`]))
  pdf.note('FINAL REPORT NOTE')
  const content = pages(await pdf.finish())
  assert.ok(content.length > 3 && content.length < 20)
  assert.match(content.join(''), /Session 84/)
  assert.match(content.join(''), /FINAL REPORT NOTE/)
  content.forEach((page, index) => {
    assert.match(page, /Sample dojo/)
    assert.match(page, /ATTENDANCE REPORT/)
    assert.ok(page.includes(`Page ${index + 1} of ${content.length}`))
  })
})

test('landscape reports split long fields and unbroken references without losing the end', async () => {
  const pdf = await createBrandedPdf({ organization: { name: 'Sample dojo' }, title: 'Tournament performance report', landscape: true })
  pdf.details([['Details', `${'Detailed tournament information. '.repeat(160)}END OF DETAILS`]])
  pdf.table([{ label: 'Reference', width: 1 }, { label: 'Description', width: 1 }], [['X'.repeat(600), `${'Description '.repeat(180)}END OF ROW`]])
  const content = pages(await pdf.finish())
  assert.ok(content.length > 1 && content.length < 15)
  assert.ok(content[0].includes('Detailed tournament information'), 'The first page must contain report content')
  assert.ok(content.join('').replace(/\s+/g, '').includes('ENDOFDETAILS'))
  assert.ok(content.join('').replace(/\s+/g, '').includes('ENDOFROW'))
  assert.equal(await loadPdfImage('../package.json'), undefined)
  assert.equal(await loadPdfImage('/missing-logo.png'), undefined)
})
