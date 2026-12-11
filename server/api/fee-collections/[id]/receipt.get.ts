import { createBrandedPdf, pdfColors } from '../../../utils/branded-pdf'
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
  const organization = await db.query.organizations.findFirst({ where: eq(tables.organizations.id, actor.organizationId), columns: { name: true, logo: true } })
  const student = await db.query.students.findFirst({ where: eq(tables.students.id, receipt.studentId), with: { dojo: true, program: true } })
  const pdf = await createBrandedPdf({ organization, title: 'Payment receipt', reference: `Receipt ${receipt.receiptNumber}`, date: new Date(`${receipt.receivedOn}T12:00:00Z`).toLocaleDateString('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }), status: 'PAID', footer: 'Thank you for your payment.' })
  const money = (amount: number) => formatAmount(amount, data.currency)
  pdf.hero('Amount received', money(receipt.amount), 'PAYMENT PAID')
  pdf.section('Student details')
  pdf.details([['Student', data.student.name], ['Program', student?.program?.displayName || 'Not assigned'], ['Dojo', student?.dojo?.name || 'Not assigned']])
  pdf.section('Payment details', pdfColors.teal)
  const refunded = current.allocations.reduce((sum, item) => sum + item.refunded, 0)
  pdf.details([
    ...current.allocations.map(item => [item.label, money(item.amount)] as [string, string]),
    ['Payment method', receipt.method.replaceAll('_', ' ')],
    ...(receipt.reference ? [['Reference', receipt.reference] as [string, string]] : []),
    ...(refunded ? [['Refunded', money(refunded)] as [string, string], ['Net retained', money(receipt.amount - refunded)] as [string, string]] : []),
  ], pdfColors.mint)
  for (const item of current.allocations.filter(item => item.refunded)) pdf.note(`${item.label}: refunded ${money(item.refunded)}`)
  const bookingIds = [...new Set(current.allocations.flatMap(item => item.bookingId ? [item.bookingId] : []))]
  for (const id of bookingIds) {
    const booking = data.bookings.find(row => row.id === id)
    if (!booking) continue
    pdf.section(`Current booking charges: ${booking.eventName}`, pdfColors.teal)
    pdf.details([
      ['Booking', booking.reference],
      ['Registration and services before tax', money(booking.subtotal - booking.additionalFees.reduce((sum, fee) => sum + fee.amount, 0))],
      ...booking.additionalFees.map(fee => [`${fee.label} before tax (revision ${fee.version})`, money(fee.amount)] as [string, string]),
      ...(booking.discount ? [['Discount before tax', money(booking.discount)] as [string, string]] : []),
      ['Tax', money(booking.tax)], ['Total charges', money(booking.total)],
      ['Collected across all receipts', money(booking.paid)], ['Outstanding', money(booking.outstanding)],
    ], pdfColors.mint)
  }
  const currentCharges = current.allocations.filter(item => item.chargeId && !item.bookingId).flatMap(allocation => {
    const charge = data.charges.find(row => row.id === allocation.chargeId)
    return charge ? [charge] : []
  })
  if (currentCharges.length) {
    pdf.section('Current fee balances', pdfColors.teal)
    pdf.table([{ label: 'Fee', width: 3 }, { label: 'Charge', width: 1.4 }, { label: 'Paid', width: 1.4 }, { label: 'Due', width: 1.4 }, { label: 'Revision', width: 1 }], currentCharges.map(charge => [charge.label, money(charge.amount), money(charge.paid), money(charge.outstanding), charge.version]))
  }
  const paymentIds = current.allocations.flatMap(item => item.paymentId ? [item.paymentId] : [])
  const includedCharges = new Set(current.allocations.flatMap(item => item.chargeId ? [item.chargeId] : []))
  const additions = data.charges.filter(charge => !includedCharges.has(charge.id) && (charge.sourceCollectionId === receipt.id || charge.sourceCollectionIds.includes(receipt.id) || (charge.sourcePaymentId && paymentIds.includes(charge.sourcePaymentId)) || charge.sourcePaymentIds.some(id => paymentIds.includes(id))))
  if (additions.length) {
    pdf.section('Fees added after this receipt')
    for (const charge of additions) pdf.details([['Fee', charge.label], ['Charge', money(charge.amount)], ['Paid', money(charge.paid)], ['Due', money(charge.outstanding)], ['Revision', charge.version]])
    pdf.note('These additional charges do not change the amount originally received above.')
  }
  if (receipt.notes) { pdf.section('Notes'); pdf.note(receipt.notes) }
  const bytes = await pdf.finish()
  setHeader(event, 'Content-Type', 'application/pdf')
  setHeader(event, 'Content-Disposition', `inline; filename="${receipt.receiptNumber}.pdf"`)
  return bytes
})
