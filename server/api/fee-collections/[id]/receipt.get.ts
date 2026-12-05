import PDFDocument from 'pdfkit'
import { and, eq } from 'drizzle-orm'
import { eventActor } from '../../../utils/events'
import { db, tables } from '../../../utils/database'
import { studentCollectionData } from '../../../utils/student-collections'
import { formatAmount } from '../../../utils/currency'
export default defineEventHandler(async event => {
  const actor = await eventActor(event)
  const receipt = await db.query.feeCollections.findFirst({ where: and(eq(tables.feeCollections.id, Number(getRouterParam(event, 'id'))), eq(tables.feeCollections.organizationId, actor.organizationId)) })
  if (!receipt) throw createError({ statusCode: 404, statusMessage: 'Receipt not found' })
  const data = await studentCollectionData(actor, receipt.studentId)
  const current = data.collections.find(row => row.id === receipt.id)!
  const organization = await db.query.organizations.findFirst({ where: eq(tables.organizations.id, actor.organizationId), columns: { name: true } })
  const doc = new PDFDocument({ margin: 48, size: 'A4' })
  const chunks: Buffer[] = []
  const bytes = new Promise<Buffer>((resolve, reject) => { doc.on('data', chunk => chunks.push(chunk)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject) })
  const money = (amount: number) => data.currency === 'INR' ? `INR ${(amount / 100).toFixed(2)}` : formatAmount(amount, data.currency)
  const line = (text: string) => { if (doc.y > 730) doc.addPage(); doc.font('Helvetica').fontSize(11).text(text).moveDown(0.5) }
  doc.font('Helvetica-Bold').fontSize(20).text(organization?.name || 'OpenDojos').moveDown()
  doc.fontSize(16).text('Payment receipt').moveDown()
  line(receipt.receiptNumber); line(data.student.name); line(`Received on: ${receipt.receivedOn}`)
  line(`Method: ${receipt.method.replaceAll('_', ' ')}${receipt.reference ? ` | ${receipt.reference}` : ''}`)
  line(`Amount received: ${money(receipt.amount)}`)
  for (const item of current.allocations) line(`${item.label}: ${money(item.amount)}${item.refunded ? ` | refunded ${money(item.refunded)}` : ''}`)
  const refunded = current.allocations.reduce((sum, item) => sum + item.refunded, 0)
  if (refunded) line(`Net retained after refunds: ${money(receipt.amount - refunded)}`)
  const bookingIds = [...new Set(current.allocations.flatMap(item => item.bookingId ? [item.bookingId] : []))]
  for (const id of bookingIds) {
    const booking = data.bookings.find(row => row.id === id)
    if (!booking) continue
    doc.moveDown().font('Helvetica-Bold').fontSize(14).text(`Current booking charges: ${booking.eventName}`).moveDown()
    line(`Booking: ${booking.reference}`)
    line(`Registration and services before tax: ${money(booking.subtotal - booking.additionalFees.reduce((sum, fee) => sum + fee.amount, 0))}`)
    for (const fee of booking.additionalFees) line(`${fee.label}: ${money(fee.amount)} before tax (revision ${fee.version})`)
    if (booking.discount) line(`Discount before tax: ${money(booking.discount)}`)
    line(`Tax: ${money(booking.tax)} | Total charges: ${money(booking.total)}`)
    line(`Collected across all receipts: ${money(booking.paid)} | Outstanding: ${money(booking.outstanding)}`)
  }
  for (const allocation of current.allocations.filter(item => item.chargeId && !item.bookingId)) {
    const charge = data.charges.find(row => row.id === allocation.chargeId)
    if (charge) line(`Current ${charge.label}: charge ${money(charge.amount)} | paid ${money(charge.paid)} | due ${money(charge.outstanding)} | revision ${charge.version}`)
  }
  const paymentIds = current.allocations.flatMap(item => item.paymentId ? [item.paymentId] : [])
  const includedCharges = new Set(current.allocations.flatMap(item => item.chargeId ? [item.chargeId] : []))
  const additions = data.charges.filter(charge => !includedCharges.has(charge.id) && (charge.sourceCollectionId === receipt.id || charge.sourceCollectionIds.includes(receipt.id) || (charge.sourcePaymentId && paymentIds.includes(charge.sourcePaymentId)) || charge.sourcePaymentIds.some(id => paymentIds.includes(id))))
  if (additions.length) {
    doc.moveDown().font('Helvetica-Bold').fontSize(14).text('Fees added after this receipt').moveDown()
    for (const charge of additions) line(`${charge.label}: charge ${money(charge.amount)} | paid ${money(charge.paid)} | due ${money(charge.outstanding)} | revision ${charge.version}`)
    line('These additional charges do not change the amount originally received above.')
  }
  if (receipt.notes) line(`Notes: ${receipt.notes}`)
  doc.end()
  setHeader(event, 'Content-Type', 'application/pdf')
  setHeader(event, 'Content-Disposition', `inline; filename="${receipt.receiptNumber}.pdf"`)
  return bytes
})
