import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { db, tables } from '../server/utils/database'
import { amendReceipt, getReceiptForEditing } from '../server/utils/receipt-editing'
import { collectStudentFees, refundCollection, saveStudentCharge, studentCollectionData } from '../server/utils/student-collections'
import { createEventBooking, saveEvent, type EventActor } from '../server/utils/events'
import { defaultEventFormSettings } from '../shared/types/events'

export async function runReceiptEditingChecks(actor: EventActor, instructor: EventActor, outside: EventActor, dojoId: number, planId: number) {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
  const [student] = await db.insert(tables.students).values({ organizationId: actor.organizationId, dojoId, firstName: 'Receipt', lastName: 'Corrections', dateOfBirth: new Date('2010-01-01T12:00:00Z') }).returning()
  const studentId = student!.id
  const [assignment] = await db.insert(tables.studentFeeAssignments).values({ studentId, feePlanId: planId, startDate: new Date(`${today.slice(0, 7)}-01T12:00:00Z`) }).returning()
  const charge = await saveStudentCharge(actor, studentId, { type: 'uniform', label: 'Uniform', amount: 10000, reason: 'Uniform supplied' })
  const camp = await saveEvent(actor, { name: 'Receipt correction camp', scopeDojoId: dojoId, startDate: '2099-12-26', endDate: '2099-12-28', registrationDeadline: '2099-12-01', status: 'open', terms: 'Participation terms', prices: { student: 10000, parent: 0, transportOut: 0, transportReturn: 0, accommodation: 0, taxBps: 0 }, formSettings: { ...defaultEventFormSettings, requirePhoto: false, requirePhysicalCopy: false } })
  const booking = await createEventBooking(actor, camp!.id, { studentId, requestKey: randomUUID(), attendees: [{ type: 'student', name: 'Receipt Corrections' }], contactName: 'Parent', contactPhone: '9000000000', consent: { name: 'Parent', phone: '9000000000', accepted: true } })
  const original = await collectStudentFees(actor, studentId, { requestKey: randomUUID(), receivedOn: today, method: 'cash', lines: [{ assignmentId: assignment!.id, billingPeriod: today.slice(0, 7), amount: 1000 }, { chargeId: charge.id, amount: 5000 }, { bookingId: booking!.id, amount: 1000 }] })
  const counts = async () => ({ collections: (await db.select().from(tables.feeCollections)).length, payments: (await db.select().from(tables.payments)).length, ledger: (await db.select().from(tables.eventLedger)).length })
  const before = await counts()
  const edit = await getReceiptForEditing(actor, 'collection', original.id)
  const body = { ...edit, requestKey: randomUUID(), reason: 'Correct original payment amounts', method: 'bank_transfer', reference: 'CORRECTED', existingLines: edit.existingLines.map(line => ({ key: line.key, amounts: line.parts.map(part => part.amount) })), lines: [] as unknown[] }
  const uniform = original.allocations.find(line => line.chargeId === charge.id)!
  const event = original.allocations.find(line => line.ledgerId)!
  body.existingLines.find(line => line.key === `payment:${uniform.paymentId}`)!.amounts = [6000]
  body.existingLines.find(line => line.key === `ledger:${event.ledgerId}`)!.amounts = [1500]
  // An existing receipt already identifies its booking. Profile corrections
  // must not send an amount amendment back through public booking matching.
  await db.update(tables.students).set({ firstName: 'Corrected', dateOfBirth: null, membershipNumber: 'UPDATED' }).where(eq(tables.students.id, studentId))
  const corrected = await amendReceipt(actor, 'collection', original.id, body)
  await db.update(tables.students).set({ firstName: student!.firstName, dateOfBirth: student!.dateOfBirth, membershipNumber: student!.membershipNumber }).where(eq(tables.students.id, studentId))
  assert.equal(corrected.id, original.id)
  assert.equal(corrected.receiptNumber, original.receiptNumber)
  assert.equal(corrected.amount, 8500)
  assert.deepEqual(await counts(), before)
  assert.equal((await db.query.payments.findFirst({ where: eq(tables.payments.id, uniform.paymentId!) }))!.amount, 6000)
  assert.equal((await db.query.eventLedger.findFirst({ where: eq(tables.eventLedger.id, event.ledgerId!) }))!.amount, 1500)
  const data = await studentCollectionData(actor, studentId)
  assert.equal(data.charges.find(row => row.id === charge.id)!.outstanding, 4000)
  assert.equal(data.bookings.find(row => row.id === booking!.id)!.outstanding, 8500)
  assert.equal((await amendReceipt(actor, 'collection', original.id, body)).id, original.id)
  await assert.rejects(amendReceipt(actor, 'collection', original.id, { ...body, requestKey: randomUUID() }), /changed/)
  const addition = { ...corrected, requestKey: randomUUID(), reason: 'Include equipment on the same receipt', existingLines: corrected.existingLines.map(line => ({ key: line.key, amounts: line.parts.map(part => part.amount) })), lines: [{ newCharge: { key: randomUUID(), type: 'equipment', label: 'Sparring kit' }, amount: 2000 }] }
  const extended = await amendReceipt(actor, 'collection', original.id, addition)
  assert.equal(extended.id, original.id)
  assert.equal(extended.receiptNumber, original.receiptNumber)
  assert.equal(extended.amount, 10500)
  assert.equal((await counts()).collections, before.collections)
  assert.equal((await counts()).payments, before.payments + 1)
  await amendReceipt(actor, 'collection', original.id, addition)
  assert.equal((await counts()).payments, before.payments + 1)
  const campIndex = original.allocations.findIndex(line => line.ledgerId)
  await refundCollection(actor, original.id, { requestKey: randomUUID(), allocationIndex: campIndex, amount: 500, refundedOn: today, method: 'cash', reason: 'Return part of camp payment' })
  const refunded = await getReceiptForEditing(actor, 'collection', original.id)
  const invalid = { ...refunded, requestKey: randomUUID(), reason: 'Invalid amount correction', existingLines: refunded.existingLines.map(line => ({ key: line.key, amounts: line.parts.map(part => part.amount) })), lines: [] }
  invalid.existingLines.find(line => line.key === `ledger:${event.ledgerId}`)!.amounts = [100]
  await assert.rejects(amendReceipt(actor, 'collection', original.id, invalid), /refunds/)
  assert.equal((await getReceiptForEditing(actor, 'collection', original.id)).version, refunded.version, 'Failed edits roll back all changes')
  await assert.rejects(getReceiptForEditing(instructor, 'collection', original.id), /administrator/)
  await assert.rejects(getReceiptForEditing(outside, 'collection', original.id), /not found/)
  await assert.rejects(collectStudentFees(actor, studentId, { requestKey: randomUUID(), receivedOn: today, method: 'cash', sourceCollectionId: original.id, lines: [{ chargeId: charge.id, amount: 100 }] }), /Edit receipt/)

  const [legacy] = await db.insert(tables.payments).values({ studentId, assignmentId: assignment!.id, amount: 2000, tuitionAmount: 1000, feeItems: [{ type: 'membership', label: 'Membership', amount: 1000 }], paymentDate: new Date(`${today}T12:00:00Z`), billingPeriod: today.slice(0, 7), method: 'cash', receiptNumber: `RCP-EDIT-${randomUUID()}` }).returning()
  const [refund] = await db.insert(tables.paymentRefunds).values({ paymentId: legacy!.id, amount: 500, tuitionAmount: 300, refundNumber: `REF-${randomUUID()}`, refundedAt: new Date(`${today}T12:00:00Z`), method: 'cash', reason: 'Earlier partial refund', status: 'completed' }).returning()
  const legacyEdit = await getReceiptForEditing(actor, 'payment', legacy!.id)
  const legacyBody = { ...legacyEdit, requestKey: randomUUID(), reason: 'Correct membership amount', existingLines: [{ key: `payment:${legacy!.id}`, amounts: [1100, 1200] }], lines: [] as unknown[] }
  const legacyCounts = await counts()
  const legacySaved = await amendReceipt(actor, 'payment', legacy!.id, legacyBody)
  assert.equal(legacySaved.kind, 'payment')
  assert.equal(legacySaved.id, legacy!.id)
  assert.equal(legacySaved.amount, 2300)
  assert.equal(legacySaved.receiptNumber, legacy!.receiptNumber)
  assert.deepEqual(await counts(), legacyCounts)
  const wrapBody = { ...legacySaved, requestKey: randomUUID(), reason: 'Add camp fee to the existing receipt', existingLines: [{ key: `payment:${legacy!.id}`, amounts: [1100, 1200] }], lines: [{ bookingId: booking!.id, amount: 500 }] }
  const wrapped = await amendReceipt(actor, 'payment', legacy!.id, wrapBody)
  assert.equal(wrapped.kind, 'collection')
  assert.equal(wrapped.receiptNumber, legacy!.receiptNumber)
  assert.equal(wrapped.amount, 2800)
  assert.equal((await db.query.payments.findFirst({ where: eq(tables.payments.id, legacy!.id) }))!.collectionId, wrapped.id)
  assert.equal((await db.query.paymentRefunds.findFirst({ where: eq(tables.paymentRefunds.id, refund!.id) }))!.paymentId, legacy!.id)
  assert.equal((await counts()).payments, legacyCounts.payments, 'Wrapping keeps the original payment and its cash')
  const wrappedCounts = await counts()
  await amendReceipt(actor, 'payment', legacy!.id, wrapBody)
  assert.deepEqual(await counts(), wrappedCounts)
  assert.equal((await getReceiptForEditing(actor, 'payment', legacy!.id)).id, wrapped.id)
  await refundCollection(actor, wrapped.id, { requestKey: randomUUID(), allocationIndex: 0, amount: 1800, refundedOn: today, method: 'cash', reason: 'Refund the remaining mixed payment' })
  const legacyRefunds = await db.query.paymentRefunds.findMany({ where: eq(tables.paymentRefunds.paymentId, legacy!.id) })
  assert.equal(legacyRefunds.reduce((sum, row) => sum + row.tuitionAmount, 0), 1100, 'Wrapped mixed receipts refund only the original tuition portion')
  const [exam] = await db.insert(tables.gradingExams).values({ organizationId: actor.organizationId, dojoId, name: 'Receipt grading corrections', scheduledAt: new Date('2099-12-01'), status: 'open' }).returning()
  const [attempt] = await db.insert(tables.gradingExamAttempts).values({ examId: exam!.id, studentId, feeAmount: 2000 }).returning()
  const grading = await collectStudentFees(actor, studentId, { requestKey: randomUUID(), receivedOn: today, method: 'cash', lines: [{ gradingAttemptId: attempt!.id, amount: 1000 }] })
  const gradingEdit = await getReceiptForEditing(actor, 'collection', grading.id)
  const gradingBody = { ...gradingEdit, requestKey: randomUUID(), reason: 'Correct grading payment to full amount', existingLines: [{ key: gradingEdit.existingLines[0]!.key, amounts: [2000] }], lines: [] }
  const gradingPaid = await amendReceipt(actor, 'collection', grading.id, gradingBody)
  assert.equal((await db.query.gradingExamAttempts.findFirst({ where: eq(tables.gradingExamAttempts.id, attempt!.id) }))!.paymentStatus, 'paid')
  const gradingPartial = await amendReceipt(actor, 'collection', grading.id, { ...gradingBody, version: gradingPaid.version, requestKey: randomUUID(), existingLines: [{ key: gradingEdit.existingLines[0]!.key, amounts: [1500] }] })
  assert.equal((await db.query.gradingExamAttempts.findFirst({ where: eq(tables.gradingExamAttempts.id, attempt!.id) }))!.paymentStatus, 'pending')
  await assert.rejects(amendReceipt(actor, 'collection', grading.id, { ...gradingBody, version: gradingPartial.version, requestKey: randomUUID(), existingLines: [{ key: gradingEdit.existingLines[0]!.key, amounts: [2500] }] }), /grading fee balance/)
  const simultaneous = await Promise.allSettled(['FIRST', 'SECOND'].map(reference => amendReceipt(actor, 'collection', grading.id, { ...gradingBody, version: gradingPartial.version, reference, requestKey: randomUUID(), existingLines: [{ key: gradingEdit.existingLines[0]!.key, amounts: [1500] }] })))
  assert.equal(simultaneous.filter(result => result.status === 'fulfilled').length, 1, 'One concurrent amendment wins')
  assert.equal(simultaneous.filter(result => result.status === 'rejected').length, 1, 'A concurrent stale amendment cannot overwrite it')
  console.log('PASS: COL and RCP edits preserve receipt numbers and payment IDs, update balances, append fees once, preserve refunds, reject stale/scope-invalid edits and roll back failures')
}
