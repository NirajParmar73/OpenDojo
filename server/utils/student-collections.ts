import { createHash, randomUUID } from 'node:crypto'
import { and, asc, desc, eq, gte, inArray, isNull, lt, ne } from 'drizzle-orm'
import { z } from 'zod'
import { db, tables } from './database'
import { addEventTransactionInTx, automaticStatus, canManageEvent, canManageStudentFees, studentCanAttendEvent, type EventActor } from './events'
import { isDojoWithinHierarchyNode } from './permissions'
import { bookingBalance } from '../../shared/utils/event-finance'
import { feeCategories, feeCategoryOptions, type CollectionAllocation } from '../../shared/types/finance'
import { calculateFeeBalance } from './fees'
import { buildFeePeriodLedger } from './fee-ledger'
import { netPaymentAmount } from './refunds'
import { bookingMatchesStudent, bookingStudentIdentityIssues } from './event-student-matching'
import type { EventBookingIdentityReview } from '../../shared/types/events'

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
const money = z.number().int().min(0).max(100_000_000)
const positiveMoney = money.refine(value => value > 0, 'Enter a positive amount')
const fail = (message: string, statusCode = 400): never => { throw createError({ statusCode, statusMessage: message }) }
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
const parse = <T extends z.ZodType>(schema: T, input: unknown): z.output<T> => { const result = schema.safeParse(input); if (!result.success) return fail(result.error.issues.map(issue => issue.message).join('; ')); return result.data }

export async function collectionStudent(actor: EventActor, studentId: number, database: Tx | typeof db = db, lock = false) {
  if (actor.portal || !Number.isSafeInteger(studentId) || studentId <= 0) return fail('Student not found', 404)
  const query = database.select().from(tables.students).where(and(eq(tables.students.id, studentId), eq(tables.students.organizationId, actor.organizationId)))
  const [student] = await (lock ? query.for('update') : query)
  if (!student || (actor.dojoIds !== null && (student.dojoId === null || !actor.dojoIds.includes(student.dojoId)))) return fail('Student not found', 404)
  if (lock && !canManageStudentFees(actor, student.dojoId)) return fail('This student is outside your financial management scope', 403)
  return student
}
function requireManager(actor: EventActor) { if (!actor.manager) return fail('Fee changes and collections require an administrator for this territory', 403) }
async function financeAudit(tx: Tx, actor: EventActor, student: typeof tables.students.$inferSelect, action: string, entityType: string, entityId: number, details: string) {
  await tx.insert(tables.auditLogs).values({ organizationId: actor.organizationId, actorUserId: actor.userId, action, entityType, entityId, targetLabel: `${student.firstName} ${student.lastName}`, scopeType: student.dojoId ? 'dojo' : 'organization', scopeId: student.dojoId, details })
}

async function studentRecords(studentId: number, database: Tx | typeof db = db) {
  const [charges, payments, bookings, collections] = await Promise.all([
    database.select().from(tables.studentFeeCharges).where(eq(tables.studentFeeCharges.studentId, studentId)).orderBy(asc(tables.studentFeeCharges.id)),
    database.query.payments.findMany({ where: eq(tables.payments.studentId, studentId), with: { refunds: true } }),
    database.select().from(tables.eventBookings).where(eq(tables.eventBookings.studentId, studentId)),
    database.select().from(tables.feeCollections).where(eq(tables.feeCollections.studentId, studentId)).orderBy(desc(tables.feeCollections.id)),
  ])
  const eventIds = [...new Set(bookings.map(booking => booking.eventId))]
  const ledger = eventIds.length ? await database.select().from(tables.eventLedger).where(inArray(tables.eventLedger.eventId, eventIds)) : []
  const balances = charges.map(charge => {
    const booking = bookings.find(booking => booking.id === charge.eventBookingId)
    const balance = booking ? bookingBalance(booking, ledger) : null
    const paid = balance?.paid ?? payments.filter(payment => payment.feeItems.some(item => item.chargeId === charge.id)).reduce((sum, payment) => sum + netPaymentAmount(payment), 0)
    const amount = balance?.total ?? charge.amount
    return { ...charge, amount, paid, outstanding: Math.max(0, amount - paid), eventId: booking?.eventId || null, additionalFees: booking?.additionalFees || [], sourcePaymentIds: booking?.additionalFees.flatMap(fee => fee.sourcePaymentIds || []) || [], sourceCollectionIds: booking?.additionalFees.flatMap(fee => fee.sourceCollectionIds || []) || [] }
  })
  const receipts = collections.map(collection => ({ ...collection, allocations: collection.allocations.map(allocation => {
    const payment = payments.find(payment => payment.id === allocation.paymentId)
    const refunded = payment ? payment.refunds.filter(refund => refund.status === 'completed').reduce((sum, refund) => sum + refund.amount, 0) : ledger.filter(row => row.sourceId === allocation.ledgerId && row.kind === 'refund').reduce((sum, row) => sum + row.amount, 0)
    return { ...allocation, refunded, refundable: Math.max(0, allocation.amount - refunded) }
  }) }))
  return { charges: balances, payments, bookings, ledger, collections: receipts }
}

export async function studentCollectionData(actor: EventActor, studentId: number) {
  const student = await collectionStudent(actor, studentId)
  const [records, plans, assignments, allEvents, revisions, organization, feePauses, gradingAttempts] = await Promise.all([
    studentRecords(studentId),
    db.query.feePlans.findMany({ where: and(eq(tables.feePlans.organizationId, actor.organizationId), eq(tables.feePlans.isActive, 1)), orderBy: (table, { asc }) => [asc(table.name)] }),
    db.query.studentFeeAssignments.findMany({ where: and(eq(tables.studentFeeAssignments.studentId, studentId), eq(tables.studentFeeAssignments.status, 'active')), with: { feePlan: true, payments: { with: { refunds: true } } } }),
    db.query.campEvents.findMany({ where: eq(tables.campEvents.organizationId, actor.organizationId) }),
    db.select({ revision: tables.studentChargeRevisions }).from(tables.studentChargeRevisions).innerJoin(tables.studentFeeCharges, eq(tables.studentFeeCharges.id, tables.studentChargeRevisions.chargeId)).where(eq(tables.studentFeeCharges.studentId, studentId)).orderBy(desc(tables.studentChargeRevisions.id)),
    db.query.organizations.findFirst({ where: eq(tables.organizations.id, actor.organizationId), columns: { currency: true } }),
    db.select().from(tables.studentFeePauses).where(eq(tables.studentFeePauses.studentId, studentId)),
    db.query.gradingExamAttempts.findMany({ where: eq(tables.gradingExamAttempts.studentId, studentId), with: { exam: true } }),
  ])
  const applicablePlans = (await Promise.all(plans.map(async plan => ((!plan.dojoId && !plan.scopeNodeId) || plan.dojoId === student.dojoId || (student.dojoId && plan.scopeNodeId && await isDojoWithinHierarchyNode(actor.organizationId, student.dojoId, plan.scopeNodeId))) ? plan : null))).filter(plan => plan !== null)
  const eligibleEvents = allEvents.filter(event => !event.deletedAt && ['open', 'closed', 'completed'].includes(event.status) && studentCanAttendEvent(actor, event, student.dojoId))
  return {
    canManage: canManageStudentFees(actor, student.dojoId), student: { id: student.id, name: `${student.firstName} ${student.lastName}` }, currency: organization?.currency || 'INR',
    categories: feeCategoryOptions, plans: applicablePlans,
    assignments: assignments.map(assignment => {
      const input = { ...assignment, amount: assignment.feePlan.amount, frequency: assignment.feePlan.frequency, feePauses }
      return { id: assignment.id, label: assignment.feePlan.name, frequency: assignment.feePlan.frequency, startDate: assignment.startDate, ...calculateFeeBalance(input), periods: buildFeePeriodLedger(input).periods }
    }),
    gradings: gradingAttempts.filter(attempt => attempt.exam.organizationId === actor.organizationId && attempt.exam.status !== 'cancelled' && !['withdrawn', 'absent'].includes(attempt.attendanceStatus)).map(attempt => {
      const linked = records.payments.filter(payment => payment.gradingAttemptId === attempt.id)
      const paid = linked.length ? linked.reduce((sum, payment) => sum + netPaymentAmount(payment), 0) : ['paid', 'waived'].includes(attempt.paymentStatus) ? attempt.feeAmount : 0
      return { id: attempt.id, label: attempt.exam.name, amount: attempt.feeAmount, paid, outstanding: attempt.paymentStatus === 'waived' ? 0 : Math.max(0, attempt.feeAmount - paid) }
    }),
    charges: records.charges, revisions: revisions.map(row => row.revision), collections: records.collections,
    events: eligibleEvents.map(event => ({ id: event.id, name: event.name, status: event.status, registrationDeadline: event.registrationDeadline, registrationMode: event.registrationMode, scopeNodeId: event.scopeNodeId, scopeDojoId: event.scopeDojoId })),
    bookings: records.bookings.map(booking => ({ id: booking.id, eventId: booking.eventId, eventName: allEvents.find(event => event.id === booking.eventId)?.name || 'Event', reference: booking.reference, status: booking.status, version: booking.version, additionalFees: booking.additionalFees, ...bookingBalance(booking, records.ledger) })),
  }
}

const chargeSchema = z.object({ type: z.enum(feeCategories), label: z.string().trim().min(1).max(200), amount: money, feePlanId: z.number().int().positive().optional(), eventBookingId: z.number().int().positive().optional(), sourcePaymentId: z.number().int().positive().optional(), sourceCollectionId: z.number().int().positive().optional(), reason: z.string().trim().min(3).max(500), version: z.number().int().positive().optional() })

export async function saveStudentCharge(actor: EventActor, studentId: number, input: unknown, chargeId?: number) {
  requireManager(actor)
  const body = parse(chargeSchema, input)
  return db.transaction(tx => saveStudentChargeInTx(tx, actor, studentId, body, chargeId))
}

async function saveStudentChargeInTx(tx: Tx, actor: EventActor, studentId: number, body: z.output<typeof chargeSchema>, chargeId?: number) {
    const student = await collectionStudent(actor, studentId, tx, true)
    const existing = chargeId ? (await studentRecords(studentId, tx)).charges.find(charge => charge.id === chargeId) : null
    if (chargeId && !existing) return fail('Charge not found', 404)
    if (body.sourcePaymentId && body.sourceCollectionId) return fail('Select one original receipt')
    if (body.sourcePaymentId && !await tx.query.payments.findFirst({ where: and(eq(tables.payments.id, body.sourcePaymentId), eq(tables.payments.studentId, studentId)) })) return fail('Original receipt not found', 404)
    if (body.sourceCollectionId && !await tx.query.feeCollections.findFirst({ where: and(eq(tables.feeCollections.id, body.sourceCollectionId), eq(tables.feeCollections.studentId, studentId)) })) return fail('Original receipt not found', 404)
    let label = body.label
    let amount = body.amount
    let type = body.type
    if (body.feePlanId) {
      const plan = await tx.query.feePlans.findFirst({ where: and(eq(tables.feePlans.id, body.feePlanId), eq(tables.feePlans.organizationId, actor.organizationId)) })
      const keepingHistoricalPlan = existing?.feePlanId === body.feePlanId
      if (!plan || (!keepingHistoricalPlan && (!plan.isActive || (plan.dojoId && plan.dojoId !== student.dojoId) || (plan.scopeNodeId && (!student.dojoId || !await isDojoWithinHierarchyNode(actor.organizationId, student.dojoId, plan.scopeNodeId)))))) return fail('Fee is outside this student\'s territory', 403)
      if (!existing && plan.category === 'tuition' && plan.frequency !== 'one-time') return fail('Assign this recurring plan to the student, then collect it under tuition')
      type = existing?.type || plan.category
    }
    if (body.eventBookingId) {
      const booking = await tx.query.eventBookings.findFirst({ where: and(eq(tables.eventBookings.id, body.eventBookingId), eq(tables.eventBookings.studentId, studentId)) })
      if (!booking) return fail('Register this student for the event first', 404)
      const event = await tx.query.campEvents.findFirst({ where: and(eq(tables.campEvents.id, booking.eventId), eq(tables.campEvents.organizationId, actor.organizationId)) })
      if (!event) return fail('Event not found', 404)
      const ledger = await tx.select().from(tables.eventLedger).where(eq(tables.eventLedger.eventId, event.id))
      amount = bookingBalance(booking, ledger).total; label = `${event.name} - ${booking.reference}`; type = 'camp'
      const previous = await tx.query.studentFeeCharges.findFirst({ where: eq(tables.studentFeeCharges.eventBookingId, booking.id) })
      if (previous && previous.id !== chargeId) return fail('This booking already appears in the student\'s charges', 409)
    } else if (type === 'camp') return fail('Choose the student\'s event booking for camp fees')
    if (existing) {
      if (body.version !== existing.version) return fail('This charge changed. Reload before editing.', 409)
      if (existing.eventBookingId) return fail('Correct camp charges through the event booking')
      if (existing.type !== type || (existing.feePlanId || null) !== (body.feePlanId || null) || body.eventBookingId) return fail('Keep the original fee category; add a separate charge for another fee')
      if (amount < existing.paid) return fail('Refund the excess collection before reducing this charge')
    }
    const values = { type, label, amount, updatedAt: new Date() }
    const [saved] = existing ? await tx.update(tables.studentFeeCharges).set({ ...values, version: existing.version + 1 }).where(eq(tables.studentFeeCharges.id, existing.id)).returning() : await tx.insert(tables.studentFeeCharges).values({ ...values, organizationId: actor.organizationId, studentId, feePlanId: body.feePlanId, eventBookingId: body.eventBookingId, sourcePaymentId: body.sourcePaymentId, sourceCollectionId: body.sourceCollectionId, createdBy: actor.userId }).returning()
    await tx.insert(tables.studentChargeRevisions).values({ chargeId: saved!.id, version: saved!.version, label, amount, reason: body.reason, actorId: actor.userId })
    await financeAudit(tx, actor, student, existing ? 'charge.corrected' : 'charge.added', 'student_fee_charge', saved!.id, `${label}: ${amount}; ${body.reason}`)
    return saved!
}

const collectionSchema = z.object({
  requestKey: z.string().uuid(), receivedOn: z.string().date(), method: z.enum(['cash', 'bank_transfer', 'card', 'other']), reference: z.string().trim().max(200).default(''), notes: z.string().trim().max(2000).default(''),
  sourcePaymentId: z.number().int().positive().optional(), sourceCollectionId: z.number().int().positive().optional(),
  lines: z.array(z.object({
    chargeId: z.number().int().positive().optional(), bookingId: z.number().int().positive().optional(), assignmentId: z.number().int().positive().optional(), gradingAttemptId: z.number().int().positive().optional(),
    newCharge: z.object({ key: z.string().uuid(), type: z.enum(feeCategories), label: z.string().trim().min(1).max(200), feePlanId: z.number().int().positive().optional() }).optional(),
    billingPeriod: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(), amount: positiveMoney,
  }).refine(line => [line.chargeId, line.bookingId, line.assignmentId, line.gradingAttemptId, line.newCharge].filter(Boolean).length === 1, 'Choose one fee for each receipt line')).min(1).max(30),
})

export async function collectStudentFees(actor: EventActor, studentId: number, input: unknown) {
  requireManager(actor)
  const body = parse(collectionSchema, input)
  if (body.receivedOn > today()) return fail('A received payment cannot have a future date')
  if (body.sourcePaymentId || body.sourceCollectionId) return fail('Use Edit receipt to add fees to an existing receipt')
  return db.transaction(tx => collectStudentFeesInTx(tx, actor, studentId, body))
}

// Used by receipt amendments so new fee records share the original receipt and transaction.
export async function collectStudentFeesInTx(tx: Tx, actor: EventActor, studentId: number, input: unknown, target?: typeof tables.feeCollections.$inferSelect) {
    const body = parse(collectionSchema, input)
    requireManager(actor)
    if (body.receivedOn > today()) return fail('A received payment cannot have a future date')
    if (target && (target.organizationId !== actor.organizationId || target.studentId !== studentId)) return fail('Receipt not found', 404)
    const student = await collectionStudent(actor, studentId, tx, true)
    const prior = !target && await tx.query.feeCollections.findFirst({ where: and(eq(tables.feeCollections.organizationId, actor.organizationId), eq(tables.feeCollections.requestKey, body.requestKey)) })
    if (prior) { if (prior.studentId !== studentId) return fail('This request belongs to another student', 409); return prior }
    if (body.sourcePaymentId && body.sourceCollectionId) return fail('Select one original receipt')
    if (body.sourcePaymentId && !await tx.query.payments.findFirst({ where: and(eq(tables.payments.id, body.sourcePaymentId), eq(tables.payments.studentId, studentId)) })) return fail('Original receipt not found', 404)
    if (body.sourceCollectionId && !await tx.query.feeCollections.findFirst({ where: and(eq(tables.feeCollections.id, body.sourceCollectionId), eq(tables.feeCollections.studentId, studentId)) })) return fail('Original receipt not found', 404)
    const draftKeys = new Set<string>()
    const lines = []
    for (const line of body.lines) {
      if (!line.newCharge) { lines.push(line); continue }
      if (draftKeys.has(line.newCharge.key)) return fail('A fee can appear only once in a receipt')
      draftKeys.add(line.newCharge.key)
      if (line.newCharge.type === 'camp') return fail('Choose the student\'s registered camp booking for camp fees')
      const charge = await saveStudentChargeInTx(tx, actor, studentId, { ...line.newCharge, amount: line.amount, reason: 'Added when saving the receipt', sourcePaymentId: body.sourcePaymentId, sourceCollectionId: body.sourceCollectionId })
      if (charge.type === 'camp') return fail('Choose the student\'s registered camp booking for camp fees')
      lines.push({ ...line, newCharge: undefined, chargeId: charge.id })
    }
    const records = await studentRecords(studentId, tx)
    const total = (target?.amount || 0) + body.lines.reduce((sum, line) => sum + line.amount, 0)
    if (total > 100_000_000) return fail('Collection total is too large')
    const collection = target || (await tx.insert(tables.feeCollections).values({ organizationId: actor.organizationId, studentId, receiptNumber: `COL-${randomUUID().slice(0, 12).toUpperCase()}`, requestKey: body.requestKey, receivedOn: body.receivedOn, method: body.method, reference: body.reference, notes: body.notes, amount: total, createdBy: actor.userId }).returning())[0]!
    const allocations: CollectionAllocation[] = [...(target?.allocations || [])]
    const seen = new Set<string>()
    // Consistent event lock order also serializes simultaneous booking payments.
    const orderedLines = [...lines].sort((a, b) => {
      const eventFor = (line: typeof a) => records.bookings.find(booking => booking.id === (line.bookingId || records.charges.find(charge => charge.id === line.chargeId)?.eventBookingId))?.eventId || 0
      return eventFor(a) - eventFor(b)
    })
    for (const line of orderedLines) {
      const charge = line.chargeId ? records.charges.find(charge => charge.id === line.chargeId) : null
      if (line.chargeId && !charge) return fail('Charge not found', 404)
      const bookingId = line.bookingId || charge?.eventBookingId
      const key = bookingId ? `booking:${bookingId}` : line.assignmentId ? `assignment:${line.assignmentId}` : line.gradingAttemptId ? `grading:${line.gradingAttemptId}` : `charge:${line.chargeId}`
      if (seen.has(key)) return fail('A fee can appear only once in a collection')
      seen.add(key)
      if (bookingId) {
        const booking = records.bookings.find(booking => booking.id === bookingId)
        if (!booking) return fail('Student booking not found', 404)
        const row = await addEventTransactionInTx(tx, actor, booking.eventId, { kind: 'payment', bookingId, amount: line.amount, method: body.method, reference: body.reference, occurredOn: body.receivedOn, description: `Student collection ${collection!.receiptNumber}`, requestKey: randomUUID() }, studentId)
        allocations.push({ label: charge?.label || `Event booking ${booking.reference}`, amount: line.amount, chargeId: charge?.id, eventId: booking.eventId, bookingId, ledgerId: row!.id })
        continue
      }
      let label = charge?.label || 'Tuition'
      let assignmentId: number | null = null
      let programEnrollmentId: number | null = null
      let tuitionAmount = 0
      if (line.gradingAttemptId) {
        const [attempt] = await tx.select().from(tables.gradingExamAttempts).where(and(eq(tables.gradingExamAttempts.id, line.gradingAttemptId), eq(tables.gradingExamAttempts.studentId, studentId))).for('update')
        const exam = attempt ? await tx.query.gradingExams.findFirst({ where: and(eq(tables.gradingExams.id, attempt.examId), eq(tables.gradingExams.organizationId, actor.organizationId)) }) : null
        if (!attempt || !exam || exam.status === 'cancelled' || ['withdrawn', 'absent'].includes(attempt.attendanceStatus)) return fail('Grading registration not found', 404)
        const linked = records.payments.filter(payment => payment.gradingAttemptId === attempt.id)
        const paid = linked.reduce((sum, payment) => sum + netPaymentAmount(payment), 0)
        if (attempt.paymentStatus === 'waived' || (!linked.length && attempt.paymentStatus === 'paid') || line.amount > attempt.feeAmount - paid) return fail('Collection exceeds the remaining grading fee balance', 409)
        label = `${exam.name} grading fee`
        const [payment] = await tx.insert(tables.payments).values({ studentId, gradingAttemptId: attempt.id, collectionId: collection!.id, amount: line.amount, tuitionAmount: 0, feeItems: [{ type: 'grading_exam', label, amount: line.amount, gradingAttemptId: attempt.id }], paymentDate: new Date(`${body.receivedOn}T12:00:00Z`), method: body.method, referenceNumber: body.reference, receiptNumber: `RCP-${randomUUID().slice(0, 12).toUpperCase()}`, notes: `Part of ${collection!.receiptNumber}` }).returning()
        await tx.update(tables.gradingExamAttempts).set({ paymentStatus: paid + line.amount >= attempt.feeAmount ? 'paid' : 'pending', paidAt: paid + line.amount >= attempt.feeAmount ? new Date(`${body.receivedOn}T12:00:00Z`) : null, paymentMethod: body.method, paymentReference: body.reference || null, updatedAt: new Date() }).where(eq(tables.gradingExamAttempts.id, attempt.id))
        allocations.push({ label, amount: line.amount, paymentId: payment!.id, gradingAttemptId: attempt.id })
        continue
      }
      if (line.assignmentId) {
        const assignment = await tx.query.studentFeeAssignments.findFirst({ where: and(eq(tables.studentFeeAssignments.id, line.assignmentId), eq(tables.studentFeeAssignments.studentId, studentId), eq(tables.studentFeeAssignments.status, 'active')), with: { feePlan: true } })
        if (!assignment || !line.billingPeriod) return fail('Select an active tuition assignment and fee period')
        const start = assignment.startDate.toISOString().slice(0, 7)
        const end = assignment.endDate?.toISOString().slice(0, 7)
        if (line.billingPeriod < start || (end && line.billingPeriod > end)) return fail('Fee period is outside the assignment dates')
        const month = (value: string) => Number(value.slice(0, 4)) * 12 + Number(value.slice(5, 7))
        const step = ({ quarterly: 3, 'half-annually': 6, annual: 12, 'one-time': 0 } as Record<string, number>)[assignment.feePlan.frequency || 'monthly'] ?? 1
        const offset = month(line.billingPeriod) - month(start)
        if (step === 0 ? offset !== 0 : offset % step !== 0) return fail('Fee period must align with this plan\'s billing interval')
        assignmentId = assignment.id; programEnrollmentId = assignment.programEnrollmentId; tuitionAmount = line.amount; label = `${assignment.feePlan.name} (${line.billingPeriod})`
      } else if (!charge || line.amount > charge.outstanding) return fail('Collection exceeds the remaining fee balance', 409)
      const [payment] = await tx.insert(tables.payments).values({ studentId, assignmentId, programEnrollmentId, collectionId: collection!.id, amount: line.amount, tuitionAmount, feeItems: charge ? [{ type: charge.type, label: charge.label, amount: line.amount, chargeId: charge.id }] : [], paymentDate: new Date(`${body.receivedOn}T12:00:00Z`), billingPeriod: line.billingPeriod || null, method: body.method, referenceNumber: body.reference, receiptNumber: `RCP-${randomUUID().slice(0, 12).toUpperCase()}`, notes: `Part of ${collection!.receiptNumber}` }).returning()
      allocations.push({ label, amount: line.amount, chargeId: charge?.id, paymentId: payment!.id })
    }
    const [saved] = await tx.update(tables.feeCollections).set({ allocations, amount: total }).where(eq(tables.feeCollections.id, collection!.id)).returning()
    await financeAudit(tx, actor, student, 'fees.collected', 'fee_collection', saved!.id, `${saved!.receiptNumber}: ${total}`)
    return saved!
}

export async function refundCollection(actor: EventActor, collectionId: number, input: unknown) {
  requireManager(actor)
  const body = parse(z.object({ requestKey: z.string().uuid(), allocationIndex: z.number().int().min(0), amount: positiveMoney, refundedOn: z.string().date(), method: z.enum(['cash', 'bank_transfer', 'card', 'other']), reason: z.string().trim().min(3).max(500) }), input)
  if (body.refundedOn > today()) return fail('Refund date cannot be in the future')
  return db.transaction(async tx => {
    const collection = await tx.query.feeCollections.findFirst({ where: and(eq(tables.feeCollections.id, collectionId), eq(tables.feeCollections.organizationId, actor.organizationId)) })
    if (!collection) return fail('Receipt not found', 404)
    const student = await collectionStudent(actor, collection.studentId, tx, true)
    const allocation = collection.allocations[body.allocationIndex]
    if (!allocation || body.refundedOn < collection.receivedOn) return fail('Choose a receipt line and a valid refund date')
    if (allocation.eventId && allocation.ledgerId && allocation.bookingId) {
      const prior = await tx.query.eventLedger.findFirst({ where: and(eq(tables.eventLedger.eventId, allocation.eventId), eq(tables.eventLedger.requestKey, body.requestKey)) })
      if (prior) { if (prior.kind !== 'refund' || prior.sourceId !== allocation.ledgerId) return fail('Refund request belongs to another receipt line', 409); return { success: true } }
      await addEventTransactionInTx(tx, actor, allocation.eventId, { kind: 'refund', sourceId: allocation.ledgerId, bookingId: allocation.bookingId, amount: body.amount, method: body.method, occurredOn: body.refundedOn, description: body.reason, requestKey: body.requestKey }, student.id)
    } else if (allocation.paymentId) {
      const [payment] = await tx.select().from(tables.payments).where(and(eq(tables.payments.id, allocation.paymentId), eq(tables.payments.studentId, student.id))).for('update')
      if (!payment) return fail('Payment not found', 404)
      const refunds = await tx.select().from(tables.paymentRefunds).where(and(eq(tables.paymentRefunds.paymentId, payment.id), eq(tables.paymentRefunds.status, 'completed')))
      if (refunds.some(row => row.referenceNumber === `COLREF:${body.requestKey}`)) return { success: true }
      const remaining = payment.amount - refunds.reduce((sum, row) => sum + row.amount, 0)
      if (body.amount > remaining) return fail('Refund exceeds the remaining original payment', 409)
      const tuitionRemaining = Math.max(0, Math.min(remaining, (payment.tuitionAmount ?? payment.amount) - refunds.reduce((sum, row) => sum + row.tuitionAmount, 0)))
      const tuitionAmount = Math.min(tuitionRemaining, Math.round(body.amount * tuitionRemaining / remaining))
      await tx.insert(tables.paymentRefunds).values({ paymentId: payment.id, amount: body.amount, tuitionAmount, refundNumber: `REF-${randomUUID().slice(0, 12).toUpperCase()}`, refundedAt: new Date(`${body.refundedOn}T12:00:00Z`), method: body.method, referenceNumber: `COLREF:${body.requestKey}`, reason: body.reason, status: 'completed', createdBy: actor.userId })
      if (allocation.gradingAttemptId) {
        const [attempt] = await tx.select().from(tables.gradingExamAttempts).where(and(eq(tables.gradingExamAttempts.id, allocation.gradingAttemptId), eq(tables.gradingExamAttempts.studentId, student.id))).for('update')
        if (attempt) {
          const payments = await tx.query.payments.findMany({ where: eq(tables.payments.studentId, student.id), with: { refunds: true } })
          const paid = payments.filter(row => row.gradingAttemptId === attempt.id).reduce((sum, row) => sum + netPaymentAmount(row), 0)
          await tx.update(tables.gradingExamAttempts).set({ paymentStatus: paid <= 0 ? 'refunded' : paid >= attempt.feeAmount ? 'paid' : 'pending', paidAt: paid >= attempt.feeAmount ? attempt.paidAt : null, updatedAt: new Date() }).where(eq(tables.gradingExamAttempts.id, attempt.id))
        }
      }
    } else return fail('Receipt line not found', 404)
    await financeAudit(tx, actor, student, 'fees.refunded', 'fee_collection', collectionId, `${allocation.label}: ${body.amount}; ${body.reason}`)
    return { success: true }
  })
}

export async function receiptAdditionalCharges(studentId: number, paymentId?: number, collectionId?: number) {
  const records = await studentRecords(studentId)
  return records.charges.filter(charge => paymentId ? charge.sourcePaymentId === paymentId || charge.sourcePaymentIds.includes(paymentId) : charge.sourceCollectionId === collectionId || charge.sourceCollectionIds.includes(collectionId || 0))
}
export async function studentAdditionalBalances(studentId: number) {
  const [records, attempts] = await Promise.all([
    studentRecords(studentId),
    db.query.gradingExamAttempts.findMany({ where: eq(tables.gradingExamAttempts.studentId, studentId) }),
  ])
  const gradingBalances = attempts.filter(attempt => !['withdrawn', 'absent'].includes(attempt.attendanceStatus)).map(attempt => {
    const payments = records.payments.filter(payment => payment.gradingAttemptId === attempt.id)
    const paid = payments.length ? payments.reduce((sum, payment) => sum + netPaymentAmount(payment), 0) : ['paid', 'waived'].includes(attempt.paymentStatus) ? attempt.feeAmount : 0
    return { eventBookingId: null, outstanding: attempt.paymentStatus === 'waived' ? 0 : Math.max(0, attempt.feeAmount - paid) }
  })
  return [...records.charges, ...gradingBalances]
}

export async function saveStudentEventFee(actor: EventActor, studentId: number, bookingId: number, input: unknown) {
  requireManager(actor)
  const body = parse(z.object({ type: z.enum(feeCategories), label: z.string().trim().min(1).max(200), amount: money, reason: z.string().trim().min(3).max(500), version: z.number().int().positive(), feeId: z.string().uuid().optional(), sourcePaymentId: z.number().int().positive().optional(), sourceCollectionId: z.number().int().positive().optional() }), input)
  return db.transaction(async tx => {
    const student = await collectionStudent(actor, studentId, tx, true)
    const found = await tx.query.eventBookings.findFirst({ where: and(eq(tables.eventBookings.id, bookingId), eq(tables.eventBookings.studentId, studentId)) })
    if (!found) return fail('Student booking not found', 404)
    const [event] = await tx.select().from(tables.campEvents).where(and(eq(tables.campEvents.id, found.eventId), eq(tables.campEvents.organizationId, actor.organizationId))).for('update')
    if (!event) return fail('Event not found', 404)
    const booking = await tx.query.eventBookings.findFirst({ where: eq(tables.eventBookings.id, bookingId) })
    if (!booking || booking.version !== body.version) return fail('This booking changed. Reload before adding or correcting a fee.', 409)
    if (['cancelled', 'waitlisted'].includes(booking.status)) return fail('Additional fees require an active reserved booking')
    if (body.sourcePaymentId && body.sourceCollectionId) return fail('Select one original receipt')
    if (body.sourcePaymentId && !await tx.query.payments.findFirst({ where: and(eq(tables.payments.id, body.sourcePaymentId), eq(tables.payments.studentId, studentId)) })) return fail('Original receipt not found', 404)
    if (body.sourceCollectionId && !await tx.query.feeCollections.findFirst({ where: and(eq(tables.feeCollections.id, body.sourceCollectionId), eq(tables.feeCollections.studentId, studentId)) })) return fail('Original receipt not found', 404)
    const fees = [...booking.additionalFees]
    const index = body.feeId ? fees.findIndex(fee => fee.id === body.feeId) : -1
    if (body.feeId && index < 0) return fail('Camp fee not found', 404)
    const previous = index >= 0 ? fees[index]! : null
    const fee = { id: previous?.id || randomUUID(), type: body.type, label: body.label, amount: body.amount, version: (previous?.version || 0) + 1, sourcePaymentIds: [...new Set([...(previous?.sourcePaymentIds || []), ...(body.sourcePaymentId ? [body.sourcePaymentId] : [])])], sourceCollectionIds: [...new Set([...(previous?.sourceCollectionIds || []), ...(body.sourceCollectionId ? [body.sourceCollectionId] : [])])] }
    if (index >= 0) fees[index] = fee; else fees.push(fee)
    if (fees.length > 30 || fees.reduce((sum, fee) => sum + fee.amount, 0) > 100_000_000) return fail('Too many additional camp fees or total amount too large')
    const ledger = await tx.select().from(tables.eventLedger).where(eq(tables.eventLedger.eventId, event.id))
    const before = bookingBalance(booking, ledger)
    const after = bookingBalance({ ...booking, additionalFees: fees }, ledger)
    if (after.total < before.paid && after.total < before.total) return fail('Refund the excess collection before reducing this camp charge')
    await tx.update(tables.eventBookings).set({ additionalFees: fees, status: automaticStatus(event, { ...booking, additionalFees: fees }, ledger), version: booking.version + 1, updatedAt: new Date() }).where(eq(tables.eventBookings.id, bookingId))
    const charge = await tx.query.studentFeeCharges.findFirst({ where: eq(tables.studentFeeCharges.eventBookingId, bookingId) })
    if (!charge) {
      const [added] = await tx.insert(tables.studentFeeCharges).values({ organizationId: actor.organizationId, studentId, type: 'camp', eventBookingId: bookingId, label: `${event.name} - ${booking.reference}`, amount: after.total, sourcePaymentId: body.sourcePaymentId, sourceCollectionId: body.sourceCollectionId, createdBy: actor.userId }).returning()
      await tx.insert(tables.studentChargeRevisions).values({ chargeId: added!.id, version: 1, label: added!.label, amount: after.total, reason: body.reason, actorId: actor.userId })
    } else {
      const attach = !charge.sourcePaymentId && !charge.sourceCollectionId
      await tx.update(tables.studentFeeCharges).set({ amount: after.total, version: charge.version + 1, ...(attach ? { sourcePaymentId: body.sourcePaymentId, sourceCollectionId: body.sourceCollectionId } : {}), updatedAt: new Date() }).where(eq(tables.studentFeeCharges.id, charge.id))
      await tx.insert(tables.studentChargeRevisions).values({ chargeId: charge.id, version: charge.version + 1, label: charge.label, amount: after.total, reason: body.reason, actorId: actor.userId })
    }
    await tx.insert(tables.eventActivity).values({ eventId: event.id, bookingId, actor: actor.label, action: 'booking.additional_fee', details: JSON.stringify({ previous, fee, reason: body.reason }) })
    await financeAudit(tx, actor, student, 'event.fee_corrected', 'event_booking', bookingId, JSON.stringify({ previous, fee, reason: body.reason }))
    return { success: true }
  })
}

const bookingLinkSchema = z.object({ reference: z.string().trim().min(3).max(80), eventId: z.number().int().positive().optional(), reason: z.string().trim().min(3).max(500), identityReviewToken: z.string().regex(/^[a-f0-9]{64}$/).optional() })

export async function linkStudentEventBooking(actor: EventActor, studentId: number, input: unknown) {
  requireManager(actor)
  const body = parse(bookingLinkSchema, input)
  return db.transaction(tx => linkStudentEventBookingInTx(tx, actor, studentId, body))
}

async function linkStudentEventBookingInTx(tx: Tx, actor: EventActor, studentId: number, body: z.output<typeof bookingLinkSchema>) {
  const student = await collectionStudent(actor, studentId, tx, true)
  let booking = await tx.query.eventBookings.findFirst({ where: eq(tables.eventBookings.reference, body.reference) })
  if (!booking) return fail('Booking not found', 404)
  const [event] = await tx.select().from(tables.campEvents).where(and(eq(tables.campEvents.id, booking.eventId), eq(tables.campEvents.organizationId, actor.organizationId))).for('update')
  if (!event || event.deletedAt || !studentCanAttendEvent(actor, event, student.dojoId)) return fail('Booking not found', 404)
  if (body.eventId && booking.eventId !== body.eventId) return fail('This booking belongs to a different camp or event. Enter the booking reference for the selected camp.')
  booking = await tx.query.eventBookings.findFirst({ where: eq(tables.eventBookings.id, booking.id) })
  if (!booking) return fail('Booking not found', 404)
  if (booking.studentId === studentId) return booking
  if (booking.studentId || !booking.guestProfile) return fail('This booking is already linked to another student', 409)
  const students = booking.attendees.filter(person => person.type === 'student')
  if (students.length !== 1) return fail('A group booking must be managed through the event workspace; link only a single-student family booking')
  if (students[0]!.studentId && students[0]!.studentId !== studentId) return fail('This attendee is already linked to another student', 409)
  const identityIssues = bookingStudentIdentityIssues(booking, student)
  if (identityIssues.length) {
    if (!canManageEvent(actor, event)) return fail(`Cannot link this camp booking: ${identityIssues.join('; ')}. Only an event administrator can review and confirm these differences. Ask them to review this registration.`, 403)
    const person = students[0]!
    const profile = { name: `${student.firstName} ${student.lastName}`, dateOfBirth: student.dateOfBirth?.toISOString().slice(0, 10) || '', membershipNumber: student.membershipNumber || '' }
    const registration = { name: person.name, dateOfBirth: person.dateOfBirth || booking.guestProfile.dateOfBirth || '', membershipNumber: person.membershipNumber || booking.guestProfile.membershipNumber || '' }
    const token = createHash('sha256').update(JSON.stringify({ studentId, bookingId: booking.id, version: booking.version, profile, registration })).digest('hex')
    const identityReview: EventBookingIdentityReview = { token, canConfirm: canManageEvent(actor, event), issues: identityIssues, profile, registration }
    if (body.identityReviewToken !== token) throw createError({ statusCode: 409, statusMessage: `Cannot link this camp booking: ${identityIssues.join('; ')}. Review the student details before linking.`, data: { identityReview } })
  }
  const duplicate = await tx.query.eventBookings.findFirst({ where: and(eq(tables.eventBookings.eventId, event.id), eq(tables.eventBookings.studentId, studentId), ne(tables.eventBookings.status, 'cancelled')) })
  if (duplicate) return fail('This student already has a booking in this event', 409)
  const context = booking.guestProfile
  const [saved] = await tx.update(tables.eventBookings).set({ studentId, dojoId: student.dojoId, guestProfile: null, attendees: booking.attendees.map(person => person.type === 'student' ? { ...person, studentId } : person), notes: `${booking.notes}\nOriginal registration: ${context.dojoName}; ${context.city || ''}; ${context.state}; ${context.country}; ${context.instructorName || ''}`.trim(), version: booking.version + 1, updatedAt: new Date() }).where(eq(tables.eventBookings.id, booking.id)).returning()
  const details = `${booking.reference}; ${body.reason}${identityIssues.length ? `; Administrator confirmed identity differences: ${identityIssues.join('; ')}` : ''}`
  await financeAudit(tx, actor, student, 'event.booking_linked', 'event_booking', booking.id, details)
  await tx.insert(tables.eventActivity).values({ eventId: event.id, bookingId: booking.id, actor: actor.label, action: 'booking.linked_to_student', details })
  return saved!
}

export async function resolveStudentEventBooking(actor: EventActor, studentId: number, input: unknown) {
  requireManager(actor)
  const body = parse(z.object({ eventId: z.number().int().positive() }), input)
  return db.transaction(async tx => {
    const student = await collectionStudent(actor, studentId, tx, true)
    const [event] = await tx.select().from(tables.campEvents).where(and(eq(tables.campEvents.id, body.eventId), eq(tables.campEvents.organizationId, actor.organizationId))).for('update')
    if (!event || event.deletedAt || !['open', 'closed', 'completed'].includes(event.status) || !studentCanAttendEvent(actor, event, student.dojoId)) return fail('Camp or event not found', 404)
    const linked = await tx.query.eventBookings.findFirst({ where: and(eq(tables.eventBookings.eventId, event.id), eq(tables.eventBookings.studentId, studentId), ne(tables.eventBookings.status, 'cancelled')) })
    if (linked) return { status: 'linked' as const, bookingId: linked.id, reference: linked.reference }
    if (!student.dateOfBirth) return { status: 'identity_required' as const }
    const publicBookings = await tx.select().from(tables.eventBookings).where(and(eq(tables.eventBookings.eventId, event.id), isNull(tables.eventBookings.studentId), ne(tables.eventBookings.status, 'cancelled')))
    const matches = publicBookings.filter(booking => bookingMatchesStudent(booking, student))
    if (!matches.length) return { status: 'not_registered' as const }
    const references = matches.map(booking => ({ reference: booking.reference, status: booking.status }))
    if (matches.every(booking => booking.attendees.filter(person => person.type === 'student').length > 1)) return { status: 'group' as const, references }
    if (matches.length !== 1) return { status: 'ambiguous' as const, references }
    const booking = matches[0]!
    if (booking.status === 'waitlisted') return { status: 'waitlisted' as const, references }
    const birthDay = new Date(`${student.dateOfBirth!.toISOString().slice(0, 10)}T00:00:00Z`)
    const nextDay = new Date(birthDay.getTime() + 86400000)
    const profiles = await tx.query.students.findMany({ where: and(eq(tables.students.organizationId, actor.organizationId), gte(tables.students.dateOfBirth, birthDay), lt(tables.students.dateOfBirth, nextDay)), columns: { id: true, firstName: true, lastName: true, dateOfBirth: true, membershipNumber: true } })
    if (profiles.filter(profile => bookingMatchesStudent(booking, profile)).length !== 1) return { status: 'ambiguous' as const, references }
    const saved = await linkStudentEventBookingInTx(tx, actor, studentId, { reference: booking.reference, eventId: event.id, reason: 'Administrator reused the existing public participation when selecting camp fees' })
    return { status: 'linked' as const, bookingId: saved.id, reference: saved.reference }
  })
}
