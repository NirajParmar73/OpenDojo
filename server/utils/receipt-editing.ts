import { createHash, randomUUID } from 'node:crypto'
import { and, asc, eq, inArray, like } from 'drizzle-orm'
import { z } from 'zod'
import { db, tables } from './database'
import { automaticStatus, canManageStudentFees, type EventActor } from './events'
import { collectionStudent, collectStudentFeesInTx } from './student-collections'
import { bookingBalance } from '../../shared/utils/event-finance'
import { netPaymentAmount } from './refunds'
import type { CollectionAllocation } from '../../shared/types/finance'

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
type Database = Tx | typeof db
type Kind = 'payment' | 'collection'
const fail = (message: string, statusCode = 400): never => { throw createError({ statusCode, statusMessage: message }) }
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
const money = z.number().int().min(0).max(100_000_000)
const amendmentSchema = z.object({
  version: z.string().length(64), requestKey: z.string().uuid(), reason: z.string().trim().min(3).max(500),
  receivedOn: z.string().date(), method: z.enum(['cash', 'bank_transfer', 'card', 'other']), reference: z.string().trim().max(200).default(''), notes: z.string().trim().max(2000).default(''),
  existingLines: z.array(z.object({ key: z.string(), amounts: z.array(money).min(1).max(100) })).min(1).max(100),
  lines: z.array(z.unknown()).max(30).default([]),
})

async function receiptState(database: Database, actor: EventActor, kind: Kind, id: number) {
  if (!['payment', 'collection'].includes(kind) || !Number.isSafeInteger(id) || id <= 0) return fail('Receipt not found', 404)
  if (actor.portal || !actor.manager) return fail('Receipt editing requires a territory administrator', 403)
  let payment = kind === 'payment' ? await database.query.payments.findFirst({ where: eq(tables.payments.id, id) }) : undefined
  // Old links continue to address the same receipt after optional fees were added.
  if (payment?.collectionId) { kind = 'collection'; id = payment.collectionId }
  const collection = kind === 'collection' ? await database.query.feeCollections.findFirst({ where: and(eq(tables.feeCollections.id, id), eq(tables.feeCollections.organizationId, actor.organizationId)) }) : undefined
  const studentId = collection?.studentId || payment?.studentId
  if (!studentId || (kind === 'collection' && !collection)) return fail('Receipt not found', 404)
  const student = await collectionStudent(actor, studentId, database)
  if (!canManageStudentFees(actor, student.dojoId)) return fail('This student is outside your financial management scope', 403)
  const allocations: CollectionAllocation[] = collection?.allocations || [{ paymentId: payment!.id, label: 'Fees', amount: payment!.amount }]
  const paymentIds = allocations.flatMap(line => line.paymentId ? [line.paymentId] : [])
  const ledgerIds = allocations.flatMap(line => line.ledgerId ? [line.ledgerId] : [])
  const [payments, ledger] = await Promise.all([
    paymentIds.length ? database.query.payments.findMany({ where: and(inArray(tables.payments.id, paymentIds), eq(tables.payments.studentId, studentId)), with: { refunds: true }, orderBy: asc(tables.payments.id) }) : [],
    ledgerIds.length ? database.select().from(tables.eventLedger).where(inArray(tables.eventLedger.id, ledgerIds)).orderBy(asc(tables.eventLedger.id)) : [],
  ])
  const refunds = ledgerIds.length ? await database.select().from(tables.eventLedger).where(and(inArray(tables.eventLedger.sourceId, ledgerIds), eq(tables.eventLedger.kind, 'refund'))).orderBy(asc(tables.eventLedger.id)) : []
  const existingLines = allocations.map(line => {
    const paid = payments.find(row => row.id === line.paymentId)
    const cash = ledger.find(row => row.id === line.ledgerId)
    if ((!paid && !cash) || (cash && (cash.kind !== 'payment' || cash.bookingId !== line.bookingId || cash.eventId !== line.eventId))) return fail('Receipt records changed. Reload before editing.', 409)
    const tuition = paid ? paid.tuitionAmount ?? paid.amount : 0
    const hasTuition = !!paid && (tuition > 0 || !!paid.assignmentId || !paid.feeItems.length)
    const parts = paid ? [...(hasTuition ? [{ label: paid.assignmentId ? `Monthly / tuition fees${paid.billingPeriod ? ` (${paid.billingPeriod})` : ''}` : 'Tuition / general payment', amount: tuition }] : []), ...paid.feeItems.map(item => ({ label: item.label, amount: item.amount }))] : [{ label: line.label, amount: cash!.amount }]
    if (parts.reduce((sum, part) => sum + part.amount, 0) !== (paid?.amount ?? cash!.amount)) return fail('This receipt has an inconsistent fee breakdown. Correct it before editing.', 409)
    return { key: paid ? `payment:${paid.id}` : `ledger:${cash!.id}`, label: line.label, amount: paid?.amount ?? cash!.amount, parts, hasTuition, refunded: paid ? paid.refunds.filter(row => row.status === 'completed').reduce((sum, row) => sum + row.amount, 0) : refunds.filter(row => row.sourceId === cash!.id).reduce((sum, row) => sum + row.amount, 0) }
  })
  payment = kind === 'payment' ? payments[0] : undefined
  const receipt = { kind, id, studentId, receiptNumber: collection?.receiptNumber || payment!.receiptNumber, amount: collection?.amount ?? payment!.amount, receivedOn: collection?.receivedOn || payment!.paymentDate.toISOString().slice(0, 10), method: collection?.method || payment!.method || 'cash', reference: collection?.reference ?? payment!.referenceNumber ?? '', notes: collection?.notes ?? payment!.notes ?? '', existingLines }
  const version = createHash('sha256').update(JSON.stringify({ collection, payments: payments.map(row => ({ ...row, refunds: [...row.refunds].sort((a, b) => a.id - b.id) })), ledger, refunds })).digest('hex')
  return { receipt: { ...receipt, version, pdfUrl: kind === 'collection' ? `/api/fee-collections/${id}/receipt` : `/api/payments/${id}/receipt` }, student, collection, payments, ledger, refunds, allocations }
}

export async function getReceiptForEditing(actor: EventActor, kind: Kind, id: number) {
  return (await receiptState(db, actor, kind, id)).receipt
}

export async function amendReceipt(actor: EventActor, kind: Kind, id: number, input: unknown) {
  const parsed = amendmentSchema.safeParse(input)
  if (!parsed.success) return fail(parsed.error.issues.map(issue => issue.message).join('; '))
  const body = parsed.data
  if (body.receivedOn > today()) return fail('A received payment cannot have a future date')
  return db.transaction(async tx => {
    const initial = await receiptState(tx, actor, kind, id)
    await collectionStudent(actor, initial.student.id, tx, true)
    // Match event/refund lock order; serialize concurrent corrections and collections.
    const studentBookings = await tx.select().from(tables.eventBookings).where(eq(tables.eventBookings.studentId, initial.student.id))
    const studentCharges = await tx.select().from(tables.studentFeeCharges).where(eq(tables.studentFeeCharges.studentId, initial.student.id))
    const addedEventIds = body.lines.flatMap(input => {
      const line = input as { bookingId?: number, chargeId?: number } | null
      const bookingId = line?.bookingId || studentCharges.find(charge => charge.id === line?.chargeId)?.eventBookingId
      const booking = studentBookings.find(row => row.id === bookingId)
      return booking ? [booking.eventId] : []
    })
    const eventIds = [...new Set([...initial.ledger.map(row => row.eventId), ...addedEventIds])].sort((a, b) => a - b)
    for (const eventId of eventIds) await tx.select().from(tables.campEvents).where(eq(tables.campEvents.id, eventId)).for('update')
    for (const paid of initial.payments) await tx.select().from(tables.payments).where(eq(tables.payments.id, paid.id)).for('update')
    const state = await receiptState(tx, actor, kind, id)
    const { receipt, student } = state
    // A successful retry returns the original receipt without appending fees again.
    const prior = await tx.query.auditLogs.findFirst({ where: and(eq(tables.auditLogs.organizationId, actor.organizationId), eq(tables.auditLogs.action, 'receipt.corrected'), eq(tables.auditLogs.entityType, `receipt_${kind}`), eq(tables.auditLogs.entityId, id), like(tables.auditLogs.details, `%"requestKey":"${body.requestKey}"%`)) })
    if (prior) return receipt
    if (body.version !== receipt.version) return fail('This receipt changed. Reload it before saving your edits.', 409)
    const submitted = new Map(body.existingLines.map(line => [line.key, line]))
    if (submitted.size !== receipt.existingLines.length || submitted.size !== body.existingLines.length || receipt.existingLines.some(line => !submitted.has(line.key))) return fail('Keep the original receipt lines; use refunds to reverse a payment')
    const allocations = state.allocations.map(line => ({ ...line }))
    if (!state.collection) allocations[0]!.label = receipt.existingLines[0]!.parts.map(part => part.label).join(' / ')
    for (const [index, line] of receipt.existingLines.entries()) {
      const amounts = submitted.get(line.key)!.amounts
      if (amounts.length !== line.parts.length) return fail('Keep the original fee categories')
      const amount = amounts.reduce((sum, value) => sum + value, 0)
      if (amount <= 0 || amount > 100_000_000 || amount < line.refunded) return fail('Each payment must be positive and cover its recorded refunds')
      const allocation = allocations[index]!
      if (allocation.paymentId) {
        const paid = state.payments.find(row => row.id === allocation.paymentId)!
        const completedRefunds = paid.refunds.filter(row => row.status === 'completed')
        const tuitionAmount = line.hasTuition ? amounts[0]! : 0
        if (tuitionAmount < completedRefunds.reduce((sum, row) => sum + row.tuitionAmount, 0)) return fail('Tuition must cover its recorded refunds')
        if (amount - tuitionAmount < completedRefunds.reduce((sum, row) => sum + row.amount - row.tuitionAmount, 0)) return fail('Additional fees must cover their recorded refunds')
        if (completedRefunds.some(row => body.receivedOn > row.refundedAt.toISOString().slice(0, 10))) return fail('Payment date cannot be later than a recorded refund')
        const feeItems = paid.feeItems.map((item, itemIndex) => ({ ...item, amount: amounts[itemIndex + (line.hasTuition ? 1 : 0)]! }))
        if (paid.gradingAttemptId) {
          const [attempt] = await tx.select().from(tables.gradingExamAttempts).where(eq(tables.gradingExamAttempts.id, paid.gradingAttemptId)).for('update')
          const linked = await tx.query.payments.findMany({ where: eq(tables.payments.gradingAttemptId, paid.gradingAttemptId), with: { refunds: true } })
          const net = linked.reduce((sum, row) => sum + netPaymentAmount(row), 0) + amount - paid.amount
          if (amount > paid.amount && (!attempt || attempt.paymentStatus === 'waived' || net > attempt.feeAmount)) return fail('Correction exceeds the remaining grading fee balance', 409)
          if (attempt) await tx.update(tables.gradingExamAttempts).set({ paymentStatus: attempt.paymentStatus === 'waived' ? 'waived' : net <= 0 ? 'refunded' : net >= attempt.feeAmount ? 'paid' : 'pending', paidAt: net >= attempt.feeAmount ? new Date(`${body.receivedOn}T12:00:00Z`) : null, paymentMethod: body.method, paymentReference: body.reference || null, updatedAt: new Date() }).where(eq(tables.gradingExamAttempts.id, attempt.id))
        }
        for (const [itemIndex, item] of paid.feeItems.entries()) {
          if (!item.chargeId || feeItems[itemIndex]!.amount <= item.amount) continue
          const charge = await tx.query.studentFeeCharges.findFirst({ where: and(eq(tables.studentFeeCharges.id, item.chargeId), eq(tables.studentFeeCharges.studentId, student.id)) })
          const allPaid = await tx.query.payments.findMany({ where: eq(tables.payments.studentId, student.id), with: { refunds: true } })
          const net = allPaid.filter(row => row.feeItems.some(fee => fee.chargeId === item.chargeId)).reduce((sum, row) => sum + netPaymentAmount(row), 0)
          if (!charge || net + feeItems[itemIndex]!.amount - item.amount > charge.amount) return fail('Correction exceeds the remaining fee balance. Correct the charge first.', 409)
        }
        await tx.update(tables.payments).set({ amount, tuitionAmount, feeItems, paymentDate: new Date(`${body.receivedOn}T12:00:00Z`), method: body.method, referenceNumber: body.reference, notes: state.collection ? paid.notes : body.notes, updatedAt: new Date() }).where(eq(tables.payments.id, paid.id))
      } else {
        const cash = state.ledger.find(row => row.id === allocation.ledgerId)!
        if (state.refunds.some(row => row.sourceId === cash.id && row.occurredOn < body.receivedOn)) return fail('Payment date cannot be later than a recorded refund')
        const booking = await tx.query.eventBookings.findFirst({ where: and(eq(tables.eventBookings.id, cash.bookingId!), eq(tables.eventBookings.studentId, student.id)) })
        const event = await tx.query.campEvents.findFirst({ where: and(eq(tables.campEvents.id, cash.eventId), eq(tables.campEvents.organizationId, actor.organizationId)) })
        if (!booking || !event) return fail('Original camp booking not found', 404)
        const ledger = await tx.select().from(tables.eventLedger).where(eq(tables.eventLedger.eventId, event.id))
        if (amount > cash.amount && (booking.status === 'waitlisted' || amount - cash.amount > bookingBalance(booking, ledger).outstanding)) return fail('Correction exceeds the camp balance', 409)
        await tx.update(tables.eventLedger).set({ amount, occurredOn: body.receivedOn, method: body.method, reference: body.reference }).where(eq(tables.eventLedger.id, cash.id))
        await tx.update(tables.eventBookings).set({ status: automaticStatus(event, booking, ledger.map(row => row.id === cash.id ? { ...row, amount } : row)), version: booking.version + 1, updatedAt: new Date() }).where(eq(tables.eventBookings.id, booking.id))
        await tx.insert(tables.eventActivity).values({ eventId: event.id, bookingId: booking.id, actor: actor.label, action: 'finance.payment_corrected', details: `${receipt.receiptNumber}: ${cash.amount} -> ${amount}; ${body.reason}` })
      }
      allocation.amount = amount
    }
    const amount = allocations.reduce((sum, line) => sum + line.amount, 0)
    if (amount > 100_000_000) return fail('Receipt total is too large')
    let collection = state.collection
    if (collection) {
      collection = (await tx.update(tables.feeCollections).set({ amount, allocations, receivedOn: body.receivedOn, method: body.method, reference: body.reference, notes: body.notes }).where(eq(tables.feeCollections.id, collection.id)).returning())[0]!
    } else if (body.lines.length) {
      // Wrap the existing payment only when adding fees. It keeps its number,
      // identity, refunds and cash; the list hides the wrapped child payment.
      collection = (await tx.insert(tables.feeCollections).values({ organizationId: actor.organizationId, studentId: student.id, receiptNumber: receipt.receiptNumber, requestKey: randomUUID(), amount, allocations, receivedOn: body.receivedOn, method: body.method, reference: body.reference, notes: body.notes, createdBy: actor.userId, createdAt: state.payments[0]!.createdAt }).returning())[0]!
      await tx.update(tables.payments).set({ collectionId: collection.id }).where(eq(tables.payments.id, state.payments[0]!.id))
    }
    if (body.lines.length) await collectStudentFeesInTx(tx, actor, student.id, { ...body, sourceCollectionId: collection!.id }, collection!)
    const updated = (await receiptState(tx, actor, collection ? 'collection' : 'payment', collection?.id || receipt.id)).receipt
    await tx.insert(tables.auditLogs).values({ organizationId: actor.organizationId, actorUserId: actor.userId, action: 'receipt.corrected', entityType: `receipt_${kind}`, entityId: id, targetLabel: receipt.receiptNumber, scopeType: student.dojoId ? 'dojo' : 'organization', scopeId: student.dojoId, details: JSON.stringify({ requestKey: body.requestKey, reason: body.reason, before: receipt, after: updated }) })
    return updated
  })
}
