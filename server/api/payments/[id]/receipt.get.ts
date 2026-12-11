import { eq } from 'drizzle-orm'
import { db, tables } from '../../../utils/database'
import { formatAmount } from '../../../utils/currency'
import { formatFeePeriod } from '../../../utils/fee-period'
import { getAccessibleDojoIds } from '../../../utils/permissions'
import { createBrandedPdf, pdfColors } from '../../../utils/branded-pdf'
import { receiptAdditionalCharges } from '../../../utils/student-collections'

// PDFKit's built-in Helvetica font cannot encode the Indian Rupee glyph. Using
// the ISO currency code avoids it being rendered as a stray superscript "1".
function formatReceiptAmount(amount: number, currency: string) {
  return currency === 'INR' ? `INR ${(amount / 100).toFixed(2)}` : formatAmount(amount, currency)
}

export default defineEventHandler(async (event) => {
  const session = await getUserSession(event)
  if (!session?.user) throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })

  const paymentId = Number(getRouterParam(event, 'id'))
  const organizationId = session.user.organizationId
  if (!paymentId || !organizationId) throw createError({ statusCode: 400, statusMessage: 'Invalid receipt request' })

  const payment = await db.query.payments.findFirst({
    where: eq(tables.payments.id, paymentId),
    with: { student: { with: { dojo: true, program: true } }, programEnrollment: { with: { program: true } }, assignment: { with: { feePlan: true } }, refunds: true },
  }) as any
  if (!payment || payment.student.organizationId !== organizationId) throw createError({ statusCode: 404, statusMessage: 'Payment not found' })

  const portalStudentId = Number((session.user as unknown as Record<string, unknown>).studentId)
  if (session.user.role === 'student') {
    // Portal accounts are allowed to receive their own receipt only. They do
    // not inherit staff/dojo permissions and cannot enumerate other students.
    if (!portalStudentId || payment.studentId !== portalStudentId) throw createError({ statusCode: 403, statusMessage: 'Access denied' })
  } else if (payment.student.dojoId) {
    const accessibleDojoIds = await getAccessibleDojoIds(session.user.id, organizationId)
    if (accessibleDojoIds !== null && !accessibleDojoIds.includes(payment.student.dojoId)) throw createError({ statusCode: 403, statusMessage: 'Access denied' })
  } else if (session.user.role !== 'owner') {
    throw createError({ statusCode: 403, statusMessage: 'Access denied' })
  }

  if (payment.collectionId && session.user.role !== 'student') return sendRedirect(event, `/api/fee-collections/${payment.collectionId}/receipt`)

  const organization = await db.query.organizations.findFirst({ where: eq(tables.organizations.id, organizationId) })
  const pdf = await createBrandedPdf({ organization, title: 'Payment receipt', reference: `Receipt ${payment.receiptNumber}`, date: new Date(payment.paymentDate).toLocaleDateString('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }), status: 'PAID', footer: 'Thank you for your payment.' })
  const money = (amount: number) => formatReceiptAmount(amount, organization?.currency || 'INR')
  const totalRefunded = payment.refunds.filter((refund: any) => refund.status === 'completed').reduce((sum: number, refund: any) => sum + refund.amount, 0)
  pdf.hero('Amount received', money(payment.amount), 'PAYMENT PAID')
  pdf.section('Student details')
  pdf.details([
    ['Student', `${payment.student.firstName} ${payment.student.lastName}`],
    ['Program', payment.programEnrollment?.program?.displayName || payment.student.program?.displayName || 'Not assigned'],
    ['Dojo', payment.student.dojo?.name || 'Not assigned'],
  ])
  pdf.section('Payment details', pdfColors.teal)
  const feeItems = Array.isArray(payment.feeItems) ? payment.feeItems : []
  pdf.details([
    ['Fee plan', payment.assignment?.feePlan?.name || 'General payment'],
    ['Tuition', money(payment.tuitionAmount ?? payment.amount)],
    ...feeItems.map((item: { label: string, amount: number }) => [item.label, money(item.amount)] as [string, string]),
    ['Fee period', formatFeePeriod(payment.billingPeriod, payment.paymentDate, payment.assignment?.feePlan?.frequency)],
    ['Payment method', String(payment.method || 'cash').replaceAll('_', ' ')],
    ...(payment.referenceNumber ? [['Reference', payment.referenceNumber] as [string, string]] : []),
    ...(totalRefunded ? [['Refunded', money(totalRefunded)] as [string, string], ['Net retained', money(payment.amount - totalRefunded)] as [string, string]] : []),
  ], pdfColors.mint)
  const additions = await receiptAdditionalCharges(payment.studentId, payment.id)
  if (additions.length) {
    pdf.section('Fees added after this receipt')
    for (const charge of additions) pdf.details([
      ['Fee', charge.label],
      ...charge.additionalFees.map(fee => [`${fee.label} (before tax)`, money(fee.amount)] as [string, string]),
      ['Charge', money(charge.amount)], ['Paid subsequently', money(charge.paid)],
      ['Outstanding', money(charge.outstanding)], ['Revision', String(charge.version)],
    ])
    pdf.note('Additional fees do not change the amount originally received on this receipt.')
  }
  const buffer = await pdf.finish()
  setHeader(event, 'Content-Type', 'application/pdf')
  setHeader(event, 'Content-Disposition', `attachment; filename="receipt_${payment.receiptNumber}.pdf"`)
  setHeader(event, 'Content-Length', buffer.length)
  return buffer
})
