import { createBrandedPdf, pdfColors } from './branded-pdf'
import type { H3Event } from 'h3'
import { eventActor, getEventDetail } from './events'
import { formatAmount } from './currency'
import { db, tables } from './database'
import { eq } from 'drizzle-orm'
import { attendeeRequestsTransport } from '../../shared/utils/event-finance'

export async function eventReceipt(http: H3Event, portal = false) {
  const detail = await getEventDetail(await eventActor(http, portal), Number(getRouterParam(http, 'id')))
  const query = getQuery(http)
  const transaction = query.transactionId ? detail.ledger.find(row => row.id === Number(query.transactionId)) : null
  const booking = detail.bookings.find(row => row.id === (transaction?.bookingId || Number(query.bookingId)))
  if ((query.transactionId && !transaction) || (!transaction && !booking)) throw createError({ statusCode: 404, statusMessage: 'Receipt not found' })
  const organization = await db.query.organizations.findFirst({ where: eq(tables.organizations.id, detail.event.organizationId), columns: { name: true, logo: true } })
  const title = transaction ? `${transaction.kind.replaceAll('_', ' ')} receipt` : 'Booking summary'
  const pdf = await createBrandedPdf({ organization, title, reference: transaction?.receiptNumber || booking!.reference, date: transaction?.occurredOn || `${detail.event.startDate} - ${detail.event.endDate}`, status: transaction ? transaction.kind.toUpperCase() : booking!.status.toUpperCase(), footer: transaction ? 'Thank you. Retain this receipt for your records.' : 'Booking summary - payment status is shown separately.' })
  const amount = (value: number) => formatAmount(value, detail.event.currency)
  if (transaction) pdf.hero(transaction.kind === 'refund' ? 'Amount refunded' : 'Transaction amount', amount(transaction.amount), transaction.kind === 'payment' ? 'PAYMENT PAID' : undefined)
  pdf.section('Event details')
  pdf.details([['Event', detail.event.name], ['Dates', `${detail.event.startDate} - ${detail.event.endDate}`], ['Venue', detail.event.venue || 'Not supplied']])
  if (transaction) {
    pdf.section('Transaction details', pdfColors.teal)
    pdf.details([
      ['Date', transaction.occurredOn], ['Method', transaction.method.replaceAll('_', ' ')],
      ['Reference', transaction.reference || '-'], ['Description', transaction.description],
      ...(transaction.tax ? [['Included tax', amount(transaction.tax)] as [string, string]] : []),
      ...(transaction.sourceId ? [['Original transaction', String(detail.ledger.find(row => row.id === transaction.sourceId)?.receiptNumber || transaction.sourceId)] as [string, string]] : []),
    ], pdfColors.mint)
  }
  if (booking) {
    pdf.section('Booking details')
    pdf.details([['Booking', booking.reference], ['Status', booking.status], ['Contact', booking.contactName || 'Pending'], ['Phone', booking.contactPhone || 'Pending']])
    pdf.section('Participants', pdfColors.teal)
    pdf.table([{ label: 'Participant', width: 3 }, { label: 'Type', width: 1 }, { label: 'Services', width: 3 }], booking.attendees.map(person => [person.name || 'Parent name pending', person.type, `Stay: ${person.accommodation ? 'Yes' : 'No'}${detail.event.transportProvided || attendeeRequestsTransport(person) ? ` | Bus: ${person.transportOut ? 'Out' : '-'} / ${person.transportReturn ? 'Return' : '-'}` : ''}`]))
    pdf.section('Current booking balance', pdfColors.teal)
    pdf.details([
      ...booking.additionalFees.map(fee => [`${fee.label} before tax (revision ${fee.version})`, amount(fee.amount)] as [string, string]),
      ['Booking charges before tax', amount(booking.balance.net)], ['Tax', amount(booking.balance.tax)],
      ['Total', amount(booking.balance.total)], ['Net paid', amount(booking.balance.paid)],
      ['Outstanding', amount(booking.balance.outstanding)], ['Refund / credit due', amount(booking.balance.credit)],
    ], pdfColors.mint)
    pdf.note('Balances above are current at the time of download. A booking summary does not acknowledge payment; transaction receipts record individual settlements.')
    if (!transaction) {
      pdf.section('Consent')
      pdf.details([['Consent', booking.consent.accepted ? `${booking.consent.name}, ${booking.consent.acceptedAt}` : 'Pending']])
      if (booking.consent.terms) pdf.note(booking.consent.terms)
    }
  }
  const buffer = await pdf.finish()
  setHeader(http, 'Content-Type', 'application/pdf')
  setHeader(http, 'Content-Disposition', `attachment; filename="${transaction?.receiptNumber || booking!.reference}.pdf"`)
  return buffer
}
