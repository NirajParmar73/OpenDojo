import { eq } from 'drizzle-orm'
import { db, tables } from '../../utils/database'
import { calculateFeeBalance } from '../../utils/fees'
import { buildFeePeriodLedger } from '../../utils/fee-ledger'
import { getAccessibleDojoIds, getHierarchyManagementScope } from '../../utils/permissions'
import { netPaymentAmount, refundedAmount } from '../../utils/refunds'

export default defineEventHandler(async (event) => {
  const session = await getUserSession(event)
  if (!session?.user) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  const organizationId = session.user.organizationId
  if (!organizationId) {
    throw createError({ statusCode: 400, statusMessage: 'User has no organization' })
  }
  const accessibleDojoIds = await getAccessibleDojoIds(session.user.id, organizationId)
  const managementScope = await getHierarchyManagementScope(session.user.id, organizationId)
  const selectedDojoId = Number(getQuery(event).dojoId) || null
  const selectedProgramId = Number(getQuery(event).programId) || null
  if (selectedDojoId && accessibleDojoIds !== null && !accessibleDojoIds.includes(selectedDojoId)) {
    throw createError({ statusCode: 403, statusMessage: 'Report scope is not accessible' })
  }

  const now = new Date()
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)
  const nextMonthStart = new Date(now.getFullYear(), now.getMonth() + 1, 1)

  const assignments = await db.query.studentFeeAssignments.findMany({
    with: {
      student: { with: { dojo: true, feePauses: true } },
      feePlan: true,
      payments: { with: { refunds: true } },
    },
  }) as any[]

  const records = assignments
    .filter(assignment => assignment.student?.organizationId === organizationId && assignment.student.status !== 'archived' && assignment.status === 'active' && (accessibleDojoIds === null || (assignment.student.dojoId !== null && accessibleDojoIds.includes(assignment.student.dojoId))) && (!selectedDojoId || assignment.student.dojoId === selectedDojoId) && (!selectedProgramId || assignment.student.programId === selectedProgramId))
    .map((assignment) => {
      const balance = calculateFeeBalance({
        amount: assignment.feePlan.amount,
        discount: assignment.discount,
        frequency: assignment.feePlan.frequency,
        startDate: assignment.startDate,
        endDate: assignment.endDate,
        dueDay: assignment.dueDay,
        payments: assignment.payments,
        feePauses: assignment.student.feePauses,
      })
      const ledger = buildFeePeriodLedger({
        amount: assignment.feePlan.amount,
        discount: assignment.discount,
        frequency: assignment.feePlan.frequency,
        startDate: assignment.startDate,
        endDate: assignment.endDate,
        dueDay: assignment.dueDay,
        payments: assignment.payments,
        feePauses: assignment.student.feePauses,
      }, now)
      const firstUnpaid = [...ledger.periods].reverse().find(period => period.scheduled && period.outstandingAmount > 0)
      const firstUnpaidDueDate = firstUnpaid ? new Date(firstUnpaid.dueDate) : null
      const todayAtMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate())
      const daysOverdue = firstUnpaidDueDate && firstUnpaidDueDate < todayAtMidnight
        ? Math.floor((todayAtMidnight.getTime() - firstUnpaidDueDate.getTime()) / 86_400_000)
        : 0
      return {
        assignmentId: assignment.id,
        studentId: assignment.student.id,
        studentName: `${assignment.student.firstName} ${assignment.student.lastName}`,
        studentStatus: assignment.student.status,
        dojoName: assignment.student.dojo?.name || 'Unassigned',
        feePlanName: assignment.feePlan.name,
        frequency: assignment.feePlan.frequency,
        firstUnpaidDueDate,
        daysOverdue,
        paidThisMonth: assignment.payments.reduce((sum: number, payment: any) => {
          const paymentDate = new Date(payment.paymentDate)
          const received = paymentDate >= monthStart && paymentDate < nextMonthStart ? (payment.tuitionAmount ?? payment.amount) : 0
          const refunded = (payment.refunds || [])
            .filter((refund: any) => refund.status === 'completed' && new Date(refund.refundedAt) >= monthStart && new Date(refund.refundedAt) < nextMonthStart)
            .reduce((refundSum: number, refund: any) => refundSum + refund.tuitionAmount, 0)
          return sum + received - refunded
        }, 0),
        ...balance,
        collectionStatus: balance.outstandingAmount === 0 ? 'paid' : balance.overdue ? 'overdue' : 'pending',
      }
    })
    .sort((a, b) => {
      const order: Record<string, number> = { overdue: 0, pending: 1, paid: 2 }
      return (order[a.collectionStatus] ?? 99) - (order[b.collectionStatus] ?? 99) || b.outstandingAmount - a.outstandingAmount
    })

  const payments = await db.query.payments.findMany({
    with: { student: true, refunds: true },
  }) as any[]
  const organizationPayments = payments.filter(payment => payment.student?.organizationId === organizationId && (accessibleDojoIds === null || (payment.student.dojoId !== null && accessibleDojoIds.includes(payment.student.dojoId))) && (!selectedDojoId || payment.student.dojoId === selectedDojoId) && (!selectedProgramId || payment.student.programId === selectedProgramId))
  const chargeRows = await db.select({ charge: tables.studentFeeCharges, student: tables.students }).from(tables.studentFeeCharges).innerJoin(tables.students, eq(tables.students.id, tables.studentFeeCharges.studentId)).where(eq(tables.studentFeeCharges.organizationId, organizationId))
  const additionalFeeRecords = chargeRows.filter(({ charge, student }) => !charge.eventBookingId && (accessibleDojoIds === null || (student.dojoId !== null && accessibleDojoIds.includes(student.dojoId))) && (!selectedDojoId || student.dojoId === selectedDojoId) && (!selectedProgramId || student.programId === selectedProgramId)).map(({ charge, student }) => {
    const paid = organizationPayments.filter(payment => payment.feeItems.some((item: { chargeId?: number }) => item.chargeId === charge.id)).reduce((sum, payment) => sum + netPaymentAmount(payment), 0)
    return { chargeId: charge.id, studentId: student.id, studentName: `${student.firstName} ${student.lastName}`, label: charge.label, outstanding: Math.max(0, charge.amount - paid) }
  }).filter(charge => charge.outstanding > 0)
  const expenses = await db.query.expenses.findMany({ where: eq(tables.expenses.organizationId, organizationId) })
  const scopedExpenses = selectedProgramId ? [] : expenses.filter(expense => {
    if (expense.status !== 'paid') return false
    // A dojo filter is intentionally strict: shared organization or hierarchy
    // costs cannot be accurately assigned to one dojo without an allocation rule.
    if (selectedDojoId) return expense.scopeType === 'dojo' && expense.scopeId === selectedDojoId
    if (expense.scopeType === 'organization') return accessibleDojoIds === null
    if (expense.scopeType === 'dojo') return accessibleDojoIds === null || accessibleDojoIds.includes(expense.scopeId!)
    return accessibleDojoIds === null || managementScope.managedParentNodeIds.includes(expense.scopeId!)
  })
  const paidExpenses = scopedExpenses.reduce((sum, expense) => sum + expense.amount + expense.taxAmount, 0)
  const allDojos = await db.query.dojos.findMany({ where: eq(tables.dojos.organizationId, organizationId) })
  const scopedDojos = allDojos.filter(dojo => (accessibleDojoIds === null || accessibleDojoIds.includes(dojo.id)) && (!selectedDojoId || dojo.id === selectedDojoId))
  const revenueByDojo = new Map<number, number>()
  for (const payment of organizationPayments) {
    const dojoId = payment.student?.dojoId
    if (dojoId) revenueByDojo.set(dojoId, (revenueByDojo.get(dojoId) || 0) + netPaymentAmount(payment))
  }
  const expensesByDojo = new Map<number, number>()
  for (const expense of scopedExpenses) {
    if (expense.scopeType === 'dojo' && expense.scopeId) {
      const amount = expense.amount + expense.taxAmount
      expensesByDojo.set(expense.scopeId, (expensesByDojo.get(expense.scopeId) || 0) + amount)
    }
  }
  const dojoBreakdown = scopedDojos
    .map(dojo => {
      const revenue = revenueByDojo.get(dojo.id) || 0
      const paidExpenses = expensesByDojo.get(dojo.id) || 0
      return { dojoId: dojo.id, dojoName: dojo.name, revenue, paidExpenses, netRevenue: revenue - paidExpenses }
    })
    .sort((a, b) => b.netRevenue - a.netRevenue || a.dojoName.localeCompare(b.dojoName))
  const directDojoExpenses = dojoBreakdown.reduce((sum, dojo) => sum + dojo.paidExpenses, 0)
  const previousMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1)
  const collectedThisMonth = organizationPayments
    .reduce((sum, payment) => {
      const received = new Date(payment.paymentDate) >= monthStart && new Date(payment.paymentDate) < nextMonthStart ? payment.amount : 0
      const refunded = payment.refunds
        .filter((refund: any) => refund.status === 'completed' && new Date(refund.refundedAt) >= monthStart && new Date(refund.refundedAt) < nextMonthStart)
        .reduce((refundSum: number, refund: any) => refundSum + refund.amount, 0)
      return sum + received - refunded
    }, 0)
  const collectedPreviousMonth = organizationPayments
    .reduce((sum, payment) => {
      const received = new Date(payment.paymentDate) >= previousMonthStart && new Date(payment.paymentDate) < monthStart ? payment.amount : 0
      const refunded = payment.refunds
        .filter((refund: any) => refund.status === 'completed' && new Date(refund.refundedAt) >= previousMonthStart && new Date(refund.refundedAt) < monthStart)
        .reduce((refundSum: number, refund: any) => refundSum + refund.amount, 0)
      return sum + received - refunded
    }, 0)

  const amountsByMethod = organizationPayments.reduce((result: Record<string, number>, payment) => {
    result[payment.method || 'other'] = (result[payment.method || 'other'] || 0) + payment.amount
    for (const refund of payment.refunds.filter((item: any) => item.status === 'completed')) {
      result[refund.method || 'other'] = (result[refund.method || 'other'] || 0) - refund.amount
    }
    return result
  }, {})
  const paymentMethods = Object.entries(amountsByMethod).map(([method, amount]) => ({ method, amount }))

  const revenueTrend = Array.from({ length: 6 }, (_, index) => {
    const date = new Date(now.getFullYear(), now.getMonth() - (5 - index), 1)
    const nextDate = new Date(date.getFullYear(), date.getMonth() + 1, 1)
    const amount = organizationPayments.reduce((sum, payment) => {
      const received = new Date(payment.paymentDate) >= date && new Date(payment.paymentDate) < nextDate ? payment.amount : 0
      const refunded = payment.refunds
        .filter((refund: any) => refund.status === 'completed' && new Date(refund.refundedAt) >= date && new Date(refund.refundedAt) < nextDate)
        .reduce((refundSum: number, refund: any) => refundSum + refund.amount, 0)
      return sum + received - refunded
    }, 0)
    return {
      label: date.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' }),
      amount,
    }
  })

  return {
    summary: {
      programFiltered: Boolean(selectedProgramId),
      outstandingAmount: records.reduce((sum, record) => sum + record.outstandingAmount, 0),
      additionalOutstanding: additionalFeeRecords.reduce((sum, record) => sum + record.outstanding, 0),
      overdueAmount: records.filter(record => record.overdue).reduce((sum, record) => sum + record.outstandingAmount, 0),
      pendingStudents: new Set(records.map(record => record.studentId)).size,
      overdueStudents: new Set(records.filter(record => record.overdue).map(record => record.studentId)).size,
      paidAssignments: records.filter(record => record.collectionStatus === 'paid').length,
      collectedThisMonth,
      collectedPreviousMonth,
      grossCollections: organizationPayments.reduce((sum, payment) => sum + payment.amount, 0),
      refundedAmount: organizationPayments.reduce((sum, payment) => sum + refundedAmount(payment), 0),
      allTimeRevenue: organizationPayments.reduce((sum, payment) => sum + netPaymentAmount(payment), 0),
      paidExpenses,
      netRevenue: organizationPayments.reduce((sum, payment) => sum + netPaymentAmount(payment), 0) - paidExpenses,
      sharedExpenses: paidExpenses - directDojoExpenses,
      paymentCount: organizationPayments.length,
    },
    records,
    additionalFeeRecords,
    paymentMethods,
    revenueTrend,
    dojoBreakdown,
  }
})
