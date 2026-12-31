import type { H3Event } from 'h3'
import { and, eq, sql } from 'drizzle-orm'
import { db, tables } from './database'
import { eventActor, getEventDetail } from './events'
import { createBrandedPdf, pdfColors } from './branded-pdf'
import { formatAmount } from './currency'

export async function eventFinancialReport(http: H3Event) {
  const detail = await getEventDetail(await eventActor(http), Number(getRouterParam(http, 'id')))
  if (!detail.canManage || !detail.finances) throw createError({ statusCode: 403, statusMessage: 'Event manager access required' })
  const { event, bookings, ledger, costs, finances: f, registrationSummary: registrations } = detail
  const [organization, collections] = await Promise.all([
    db.query.organizations.findFirst({ where: eq(tables.organizations.id, event.organizationId), columns: { name: true, logo: true } }),
    db.select({ receiptNumber: tables.feeCollections.receiptNumber, allocations: tables.feeCollections.allocations }).from(tables.feeCollections).where(and(
      eq(tables.feeCollections.organizationId, event.organizationId),
      sql`${tables.feeCollections.allocations} @> ${JSON.stringify([{ eventId: event.id }])}::jsonb`,
    )),
  ])
  const receiptFor = new Map(collections.flatMap(collection => collection.allocations.flatMap(line => line.eventId === event.id && line.ledgerId ? [[line.ledgerId, collection.receiptNumber] as const] : [])))
  const amount = (value: number) => formatAmount(value, event.currency)
  const generated = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })
  const pdf = await createBrandedPdf({
    organization, title: 'Complete event financial report', reference: `EVENT-${event.id}`, date: `${generated} IST`,
    status: event.status === 'completed' ? 'COMPLETED' : 'PROVISIONAL', landscape: true,
    footer: 'Event accounts - retain this report with the supporting receipts and bills.',
  })
  pdf.section(event.name)
  pdf.details([['Event dates', `${event.startDate} to ${event.endDate}`], ['Venue', event.venue || 'Not supplied'], ['Status', `${event.status}${event.deletedAt ? ' (archived)' : ''}`], ['Reporting period', 'All event activity recorded to the time of download'], ['Currency', event.currency]])
  pdf.stats([
    { label: 'Event revenue before tax', value: amount(f.revenue) },
    { label: 'Gross event profit', value: amount(f.grossProfit) },
    { label: 'Net profit before income tax', value: amount(f.netProfit) },
    { label: 'Cash surplus', value: amount(f.cashSurplus) },
  ], 4)
  pdf.note('Revenue uses booking charges and net other income before output tax. Gross profit deducts direct event bills; net profit also deducts overhead bills. Supplier tax is included in costs; input tax credits are not assumed. Unpaid fees and unpaid bills affect profit, so profit differs from cash surplus. Waitlisted bookings generate no revenue; cancelled bookings contribute only their cancellation charges. Results remain provisional until the event is completed.')

  pdf.section('Participation summary', pdfColors.teal)
  pdf.stats([
    { label: 'Organization students enrolled', value: registrations?.internalStudents || 0 },
    { label: 'Outside students enrolled', value: registrations?.guestStudents || 0 },
    { label: 'Accompanying people enrolled', value: registrations?.parents || 0 },
    { label: 'Waitlisted students', value: registrations?.waitlistedStudents || 0 },
    { label: 'Pending outside applications', value: registrations?.submitted || 0 },
    { label: 'Bookings with fees fully paid', value: registrations?.paidBookings || 0 },
  ], 3)
  pdf.section('Registered participants and booking balances')
  pdf.note('Each row is one booking, including every student and accompanying person in that booking. Group fees are shown once per booking. Amounts in this table include booking tax; net paid means collections less refunds. Cancelled and waitlisted bookings remain visible for reconciliation.', pdfColors.mint)
  pdf.table([
    { label: 'Booking / source / status', width: 2 }, { label: 'Participants / package', width: 3 },
    { label: 'Charges', width: 1, align: 'right' }, { label: 'Collected', width: 1, align: 'right' },
    { label: 'Refunded', width: 1, align: 'right' }, { label: 'Net paid', width: 1, align: 'right' },
    { label: 'Due', width: 1, align: 'right' }, { label: 'Credit due', width: 1, align: 'right' },
  ], bookings.map(booking => [
    `${booking.reference}\n${booking.studentId ? 'Organization student' : 'Outside participant'}\n${booking.status} / ${booking.paymentStatus}`,
    `${booking.attendees.map(person => `${person.name || 'Name pending'} (${person.type === 'student' ? 'student' : 'accompanying person'})`).join('\n')}\nPackage: ${booking.registrationForm?.name || 'General'}`,
    amount(booking.balance.total), amount(booking.balance.collected), amount(booking.balance.refunded), amount(booking.balance.paid), amount(booking.balance.outstanding), amount(booking.balance.credit),
  ]))
  const pendingRequests = detail.registrationRequests.filter(request => request.status !== 'approved')
  if (pendingRequests.length) {
    pdf.section('Outside applications without an approved booking', pdfColors.teal)
    pdf.note('Applications below do not add revenue or fees collected. Approved applications are represented by their bookings above.')
    pdf.table([{ label: 'Application', width: 2 }, { label: 'Students', width: 4 }, { label: 'Status', width: 1 }], pendingRequests.map(request => [request.reference, request.attendees.filter(person => person.type === 'student').map(person => person.name).join(', '), request.status]))
  }

  pdf.section('Revenue, collections and profit')
  pdf.table([{ label: 'Metric', width: 3 }, { label: 'Amount', width: 1, align: 'right' }], [
    ['Booking revenue before tax', amount(f.bookingRevenue)], ['Other income net of refunds, before tax', amount(f.otherIncome)],
    ['Total event revenue before tax', amount(f.revenue)], ['Direct event costs including supplier tax', amount(f.directCosts)],
    ['Gross event profit', amount(f.grossProfit)], ['Overhead costs including supplier tax', amount(f.overheadCosts)],
    ['Net event profit before income tax', amount(f.netProfit)], ['Output tax on booking charges and net other income', amount(f.outputTax)],
    ['Participant collections received', amount(f.grossCollections)], ['Participant refunds paid', amount(f.refunds)],
    ['Net participant collections', amount(f.collected)], ['Participant fees outstanding', amount(f.outstanding)],
    ['Participant credits / refunds due', amount(f.refundDue)], ['Net supplier payments', amount(f.costPaid)],
    ['Supplier balances outstanding', amount(f.supplierDue)], ['Cash surplus', amount(f.cashSurplus)],
  ])

  pdf.section('All event expenses and supplier settlements', pdfColors.teal)
  pdf.note('Active bills affect profit whether paid or unpaid. Cancelled bills are retained below but excluded from profit and supplier balances. Budget estimates are shown separately and are not treated as actual expenses.', pdfColors.mint)
  pdf.table([
    { label: 'Supplier / expense / invoice', width: 3 }, { label: 'Category / status / due date', width: 2 },
    { label: 'Before tax', width: 1, align: 'right' }, { label: 'Supplier tax', width: 1, align: 'right' },
    { label: 'Bill total', width: 1, align: 'right' }, { label: 'Net paid', width: 1, align: 'right' },
    { label: 'Due', width: 1, align: 'right' },
  ], costs.map(cost => {
    const paid = ledger.filter(row => row.costId === cost.id).reduce((sum, row) => sum + (row.kind === 'cost_payment' ? row.amount : row.kind === 'cost_refund' ? -row.amount : 0), 0)
    return [`${cost.supplier}\n${cost.description}\nInvoice: ${cost.invoiceNumber || '-'}`, `${cost.category}\n${cost.status}\n${cost.dueDate || '-'}`, amount(cost.amount), amount(cost.tax), amount(cost.amount + cost.tax), amount(paid), amount(cost.status === 'cancelled' ? 0 : Math.max(0, cost.amount + cost.tax - paid))]
  }))

  pdf.section('Complete event transaction ledger')
  pdf.note('This ledger contains only this event\'s allocations. A combined student receipt may also include regular or grading fees; those portions are excluded from every event total. Transaction amounts are unsigned; the transaction kind identifies payments and refunds. Cash surplus includes other income less its refunds and net supplier payments.')
  const kinds: Record<string, string> = { payment: 'Participant payment', refund: 'Participant refund', income: 'Other income', income_refund: 'Other income refund', cost_payment: 'Supplier payment', cost_refund: 'Supplier refund received' }
  const orderedLedger = [...ledger].sort((a, b) => a.occurredOn.localeCompare(b.occurredOn) || a.id - b.id)
  pdf.table([
    { label: 'Date / transaction', width: 2 }, { label: 'Kind / booking or supplier', width: 2 },
    { label: 'Receipt / original receipt', width: 2 }, { label: 'Method / reference / description', width: 3 },
    { label: 'Amount', width: 1, align: 'right' }, { label: 'Included tax', width: 1, align: 'right' },
  ], orderedLedger.map(row => {
    const booking = bookings.find(booking => booking.id === row.bookingId)
    const cost = costs.find(cost => cost.id === row.costId)
    const source = ledger.find(source => source.id === row.sourceId)
    return [`${row.occurredOn}\n${row.receiptNumber}`, `${kinds[row.kind] || row.kind}\n${booking?.reference || cost?.supplier || '-'}`, `${receiptFor.get(row.id) || row.receiptNumber}${source ? `\nRefund of: ${receiptFor.get(source.id) || source.receiptNumber}` : ''}`, `${row.method.replaceAll('_', ' ')}\n${row.reference || '-'}\n${row.description}`, amount(row.amount), amount(row.tax)]
  }))

  pdf.section('Budget comparison', pdfColors.teal)
  pdf.details([['Direct cost budget', amount(f.budgetDirect)], ['Total cost budget', amount(f.budgetTotal)], ['Budget less actual costs', amount(f.budgetVariance)], ['Forecast profit', amount(f.forecastProfit)]], pdfColors.mint)
  const buffer = await pdf.finish()
  setHeader(http, 'Content-Type', 'application/pdf')
  setHeader(http, 'Content-Disposition', `attachment; filename="event-${event.id}-complete-financial-report.pdf"`)
  return buffer
}
