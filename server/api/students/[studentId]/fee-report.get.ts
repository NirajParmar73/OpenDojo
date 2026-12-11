import { and, eq } from 'drizzle-orm'
import { createBrandedPdf, pdfColors } from '../../../utils/branded-pdf'
import { db, tables } from '../../../utils/database'
import { formatAmount } from '../../../utils/currency'
import { calculateFeeBalance } from '../../../utils/fees'
import { hasStudentReportAccess } from '../../../utils/permissions'
import { studentAdditionalBalances } from '../../../utils/student-collections'
import { bookingBalance } from '../../../../shared/utils/event-finance'

export default defineEventHandler(async (event) => {
  const session = await getUserSession(event)
  if (!session?.user) throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  const studentId = Number(getRouterParam(event, 'studentId'))
  const organizationId = session.user.organizationId
  if (!studentId || !organizationId) throw createError({ statusCode: 400, statusMessage: 'Invalid report request' })

  const student = await db.query.students.findFirst({
    where: and(eq(tables.students.id, studentId), eq(tables.students.organizationId, organizationId)),
    with: { dojo: true, program: true, feePauses: true },
  })
  if (!student) throw createError({ statusCode: 404, statusMessage: 'Student not found' })
  if (!await hasStudentReportAccess(session.user.id, organizationId, student.dojoId)) throw createError({ statusCode: 403, statusMessage: 'You do not have permission to view student reports' })

  const query = getQuery(event)
  const from = typeof query.from === 'string' && query.from ? new Date(`${query.from}T00:00:00`) : undefined
  const to = typeof query.to === 'string' && query.to ? new Date(`${query.to}T23:59:59.999`) : undefined
  if ((from && Number.isNaN(from.getTime())) || (to && Number.isNaN(to.getTime())) || (from && to && from > to)) throw createError({ statusCode: 400, statusMessage: 'Invalid report date range' })

  const [organization, payments, assignments] = await Promise.all([
    db.query.organizations.findFirst({ where: eq(tables.organizations.id, organizationId) }),
    db.query.payments.findMany({ where: eq(tables.payments.studentId, studentId), with: { assignment: { with: { feePlan: true } }, refunds: true }, orderBy: (payment, { desc }) => [desc(payment.paymentDate)] }),
    db.query.studentFeeAssignments.findMany({ where: eq(tables.studentFeeAssignments.studentId, studentId), with: { feePlan: true, payments: { with: { refunds: true } } } }),
  ])
  const [eventRows, eventBookings, charges] = await Promise.all([
    db.select({ row: tables.eventLedger, eventName: tables.campEvents.name }).from(tables.eventLedger).innerJoin(tables.eventBookings, eq(tables.eventBookings.id, tables.eventLedger.bookingId)).innerJoin(tables.campEvents, eq(tables.campEvents.id, tables.eventLedger.eventId)).where(and(eq(tables.eventBookings.studentId, studentId), eq(tables.campEvents.organizationId, organizationId))),
    db.select().from(tables.eventBookings).where(eq(tables.eventBookings.studentId, studentId)),
    studentAdditionalBalances(studentId),
  ])
  type LedgerEntry = {
    type: 'payment' | 'refund'
    date: Date
    reference: string
    description: string
    method: string
    amount: number
    payment: any
  }
  const ledger = (payments as any[]).flatMap((payment) => {
    const entries: LedgerEntry[] = [{
      type: 'payment',
      date: new Date(payment.paymentDate),
      reference: payment.receiptNumber,
      description: payment.assignment?.feePlan?.name || payment.feeItems.map((item: { label: string }) => item.label).join(', ') || 'General payment',
      method: payment.method || 'cash',
      amount: payment.amount,
      payment,
    }]
    for (const refund of payment.refunds.filter((item: any) => item.status === 'completed')) {
      entries.push({
        type: 'refund',
        date: new Date(refund.refundedAt),
        reference: refund.refundNumber,
        description: `Refund for ${payment.receiptNumber}`,
        method: refund.method,
        amount: -refund.amount,
        payment,
      })
    }
    return entries
  }).concat(eventRows.map(({ row, eventName }) => ({ type: row.kind === 'refund' ? 'refund' as const : 'payment' as const, date: new Date(`${row.occurredOn}T12:00:00Z`), reference: row.receiptNumber, description: eventName, method: row.method, amount: row.kind === 'refund' ? -row.amount : row.amount, payment: null }))).filter(entry => (!from || entry.date >= from) && (!to || entry.date <= to))
    .sort((a, b) => b.date.getTime() - a.date.getTime())
  const totalReceived = ledger.reduce((sum, entry) => sum + entry.amount, 0)
  const totalOutstanding = assignments.reduce((sum, assignment: any) => sum + calculateFeeBalance({ amount: assignment.feePlan.amount, discount: assignment.discount, frequency: assignment.feePlan.frequency, startDate: assignment.startDate, endDate: assignment.endDate, dueDay: assignment.dueDay, payments: assignment.payments, feePauses: student.feePauses }).outstandingAmount, 0) + charges.filter(charge => !charge.eventBookingId).reduce((sum, charge) => sum + charge.outstanding, 0) + eventBookings.reduce((sum, booking) => sum + bookingBalance(booking, eventRows.map(row => row.row)).outstanding, 0)
  const currency = organization?.currency || 'INR'

  const period = from || to ? `${from ? from.toLocaleDateString('en-IN') : 'Beginning'} - ${to ? to.toLocaleDateString('en-IN') : 'Today'}` : 'All payments'
  const pdf = await createBrandedPdf({ organization, title: 'Fee statement', date: period, status: 'REPORT' })
  pdf.section('Student details')
  pdf.details([['Student', `${student.firstName} ${student.lastName}`], ['Dojo', student.dojo?.name || 'Not assigned'], ['Program', student.program?.displayName || 'Not assigned'], ['Statement period', period]])
  pdf.stats([{ label: 'Received in selected period', value: formatAmount(totalReceived, currency) }, { label: 'Current outstanding balance', value: formatAmount(totalOutstanding, currency) }])
  pdf.section('Payment history', pdfColors.teal)
  pdf.table([{ label: 'Date', width: 75 }, { label: 'Reference', width: 105 }, { label: 'Description', width: 145 }, { label: 'Method', width: 80 }, { label: 'Amount', width: 90, align: 'right' }], ledger.map(entry => [entry.date.toLocaleDateString('en-IN'), entry.reference, entry.description, String(entry.method).replaceAll('_', ' '), formatAmount(entry.amount, currency)]), 'No payments or refunds recorded in this period.')
  const buffer = await pdf.finish()
  setHeader(event, 'Content-Type', 'application/pdf')
  setHeader(event, 'Content-Disposition', `attachment; filename="fee_statement_${student.firstName}_${student.lastName}.pdf"`)
  setHeader(event, 'Content-Length', buffer.length)
  return buffer
})
