import { eq } from 'drizzle-orm'
import { createBrandedPdf, pdfColors } from '../../../utils/branded-pdf'
import { db, tables } from '../../../utils/database'
import { formatAmount } from '../../../utils/currency'
import { getAccessibleDojoIds } from '../../../utils/permissions'

function receiptAmount(amount: number, currency: string) {
  return currency === 'INR' ? `INR ${(amount / 100).toFixed(2)}` : formatAmount(amount, currency)
}

export default defineEventHandler(async (event) => {
  const session = await getUserSession(event)
  if (!session?.user?.organizationId) throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  const refundId = Number(getRouterParam(event, 'id'))
  if (!refundId) throw createError({ statusCode: 400, statusMessage: 'Invalid refund receipt request' })

  const refund = await db.query.paymentRefunds.findFirst({
    where: eq(tables.paymentRefunds.id, refundId),
    with: { payment: { with: { student: { with: { dojo: true } } } }, creator: true },
  }) as any
  const payment = refund?.payment
  if (!refund || !payment || payment.student.organizationId !== session.user.organizationId) {
    throw createError({ statusCode: 404, statusMessage: 'Refund not found' })
  }

  const portalStudentId = Number((session.user as unknown as Record<string, unknown>).studentId)
  if (session.user.role === 'student') {
    if (!portalStudentId || payment.studentId !== portalStudentId) throw createError({ statusCode: 403, statusMessage: 'Access denied' })
  } else if (payment.student.dojoId) {
    const accessible = await getAccessibleDojoIds(session.user.id, session.user.organizationId)
    if (accessible !== null && !accessible.includes(payment.student.dojoId) && session.user.role !== 'admin') {
      throw createError({ statusCode: 403, statusMessage: 'Access denied' })
    }
  } else if (!['owner', 'admin'].includes(session.user.role)) {
    throw createError({ statusCode: 403, statusMessage: 'Access denied' })
  }

  const organization = await db.query.organizations.findFirst({
    where: eq(tables.organizations.id, session.user.organizationId),
  })
  const currency = organization?.currency || 'INR'
  const pdf = await createBrandedPdf({ organization, title: 'Refund receipt', reference: refund.refundNumber, date: new Date(refund.refundedAt).toLocaleDateString('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }), status: 'REFUNDED', footer: 'Retain this refund receipt with the original payment receipt.' })
  pdf.hero('Amount refunded', receiptAmount(refund.amount, currency))
  pdf.section('Refund details', pdfColors.teal)
  const rows: Array<[string, string]> = [
    ['Student', `${payment.student.firstName} ${payment.student.lastName}`],
    ['Dojo', payment.student.dojo?.name || 'Not assigned'],
    ['Original receipt', payment.receiptNumber],
    ['Original payment', receiptAmount(payment.amount, currency)],
    ['Tuition returned', receiptAmount(refund.tuitionAmount, currency)],
    ['Refund method', String(refund.method).replaceAll('_', ' ')],
    ...(refund.referenceNumber ? [['Reference', refund.referenceNumber] as [string, string]] : []),
    ['Reason', refund.reason],
    ['Recorded by', refund.creator?.name || 'Organization administrator'],
  ]
  pdf.details(rows, pdfColors.mint)
  const buffer = await pdf.finish()
  setHeader(event, 'Content-Type', 'application/pdf')
  setHeader(event, 'Content-Disposition', `attachment; filename="refund_${refund.refundNumber}.pdf"`)
  setHeader(event, 'Content-Length', buffer.length)
  return buffer
})
