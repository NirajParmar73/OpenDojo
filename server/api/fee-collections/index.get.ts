import { eventActor } from '../../utils/events'
import { db, tables } from '../../utils/database'
import { and, desc, eq, inArray } from 'drizzle-orm'
export default defineEventHandler(async event => {
  const actor = await eventActor(event)
  if (actor.dojoIds !== null && !actor.dojoIds.length) return []
  const collections = await db.select({ id: tables.feeCollections.id, receiptNumber: tables.feeCollections.receiptNumber, amount: tables.feeCollections.amount, receivedOn: tables.feeCollections.receivedOn, createdAt: tables.feeCollections.createdAt, allocations: tables.feeCollections.allocations, method: tables.feeCollections.method, studentId: tables.students.id, firstName: tables.students.firstName, lastName: tables.students.lastName, dojoName: tables.dojos.name }).from(tables.feeCollections).innerJoin(tables.students, eq(tables.students.id, tables.feeCollections.studentId)).leftJoin(tables.dojos, eq(tables.dojos.id, tables.students.dojoId)).where(and(eq(tables.feeCollections.organizationId, actor.organizationId), actor.dojoIds === null ? undefined : inArray(tables.students.dojoId, actor.dojoIds))).orderBy(desc(tables.feeCollections.id)).limit(200)
  const paymentIds = collections.flatMap(receipt => receipt.allocations.flatMap(line => line.paymentId ? [line.paymentId] : []))
  const ledgerIds = collections.flatMap(receipt => receipt.allocations.flatMap(line => line.ledgerId ? [line.ledgerId] : []))
  const [paymentRefunds, eventRefunds] = await Promise.all([
    paymentIds.length ? db.select({ paymentId: tables.paymentRefunds.paymentId, amount: tables.paymentRefunds.amount }).from(tables.paymentRefunds).where(and(inArray(tables.paymentRefunds.paymentId, paymentIds), eq(tables.paymentRefunds.status, 'completed'))) : [],
    ledgerIds.length ? db.select({ sourceId: tables.eventLedger.sourceId, amount: tables.eventLedger.amount }).from(tables.eventLedger).where(and(inArray(tables.eventLedger.sourceId, ledgerIds), eq(tables.eventLedger.kind, 'refund'))) : [],
  ])
  return collections.map(({ allocations, ...receipt }) => {
    const refundedAmount = allocations.reduce((sum, line) => sum + (line.paymentId ? paymentRefunds.filter(refund => refund.paymentId === line.paymentId).reduce((total, refund) => total + refund.amount, 0) : line.ledgerId ? eventRefunds.filter(refund => refund.sourceId === line.ledgerId).reduce((total, refund) => total + refund.amount, 0) : 0), 0)
    const hasRegularFees = allocations.some(line => line.paymentId)
    const hasEventFees = allocations.some(line => line.ledgerId || line.bookingId)
    return { ...receipt, financeScope: hasRegularFees ? hasEventFees ? 'historical_combined' : 'regular' : 'event', feeLabels: allocations.map(line => line.label), refundedAmount, refundableAmount: Math.max(0, receipt.amount - refundedAmount) }
  })
})
