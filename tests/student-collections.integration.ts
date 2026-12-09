// bun run tests/student-collections.integration.ts
// Only a uniquely named disposable local database is migrated or seeded.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import postgres from 'postgres'
import { drizzle } from 'drizzle-orm/postgres-js'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import { and, eq } from 'drizzle-orm'
import { defaultEventFormSettings } from '../shared/types/events'

const applicationUrl = new URL(process.env.DATABASE_URL || '')
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(applicationUrl.hostname), 'Use a local PostgreSQL database')
const name = `opendojo_collections_test_${randomUUID().replaceAll('-', '')}`
assert.match(name, /^opendojo_collections_test_[a-f0-9]{32}$/)
const admin = postgres(applicationUrl.toString(), { max: 1, onnotice: () => {} })
let connection: ReturnType<typeof postgres> | undefined
let created = false
try {
  await admin.unsafe(`CREATE DATABASE "${name}"`); created = true
  const url = new URL(applicationUrl); url.pathname = `/${name}`; process.env.DATABASE_URL = url.toString()
  connection = postgres(url.toString(), { max: 1, onnotice: () => {} })
  await migrate(drizzle(connection), { migrationsFolder: 'server/database/drizzle-postgres' })
  Object.assign(globalThis, { createError: (input: { statusCode: number, statusMessage: string }) => Object.assign(new Error(input.statusMessage), input) })
  const { db, tables } = await import('../server/utils/database')
  const events = await import('../server/utils/events')
  const service = await import('../server/utils/student-collections')
  const { calculateFeeBalance } = await import('../server/utils/fees')
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
  const [org] = await db.insert(tables.organizations).values({ name: 'Collection test', slug: name, currency: 'INR' }).returning()
  const [otherOrg] = await db.insert(tables.organizations).values({ name: 'Foreign collection test', slug: `${name}_other` }).returning()
  const [level] = await db.insert(tables.hierarchyLevels).values({ organizationId: org!.id, name: 'Territory', order: 1 }).returning()
  const [root] = await db.insert(tables.hierarchyNodes).values({ organizationId: org!.id, levelId: level!.id, name: 'State' }).returning()
  const nodes = await db.insert(tables.hierarchyNodes).values(['City A', 'City B'].map(name => ({ organizationId: org!.id, levelId: level!.id, parentId: root!.id, name }))).returning()
  const dojos = await db.insert(tables.dojos).values(nodes.map(node => ({ organizationId: org!.id, nodeId: node.id, name: node.name }))).returning()
  const users = await db.insert(tables.users).values(['owner', 'state_head', 'city_head', 'dojo_head', 'instructor'].map((role, index) => ({ organizationId: org!.id, role: role as 'owner', name: role, email: `${index}@collections.example.test`, passwordHash: 'test-only' }))).returning()
  await db.insert(tables.assignments).values([
    { userId: users[1]!.id, scopeType: 'node', scopeId: root!.id, role: 'state_head' },
    { userId: users[2]!.id, scopeType: 'node', scopeId: nodes[0]!.id, role: 'city_head' },
    { userId: users[3]!.id, scopeType: 'dojo', scopeId: dojos[0]!.id, role: 'dojo_head' },
    { userId: users[4]!.id, scopeType: 'dojo', scopeId: dojos[0]!.id, role: 'instructor' },
  ])
  const actorFor = async (user: typeof users[number]) => { Object.assign(globalThis, { getUserSession: async () => ({ user }) }); return events.eventActor({ context: {} } as any) }
  const actualOwner = await actorFor(users[0]!)
  const actualState = await actorFor(users[1]!)
  const actualCity = await actorFor(users[2]!)
  const actualDojo = await actorFor(users[3]!)
  const actualInstructor = await actorFor(users[4]!)
  const students = await db.insert(tables.students).values(dojos.map((location, index) => ({ organizationId: org!.id, dojoId: location.id, firstName: index ? 'Other' : 'First', lastName: 'Player', dateOfBirth: new Date('2010-01-01T12:00:00Z') }))).returning()
  const [foreignStudent] = await db.insert(tables.students).values({ organizationId: otherOrg!.id, firstName: 'Foreign', lastName: 'Player' }).returning()
  const questionId = randomUUID()
  const baseEvent = { name: 'Scoped camp', startDate: '2099-12-26', endDate: '2099-12-28', registrationDeadline: '2099-12-01', status: 'open', terms: 'Participation and cancellation terms', prices: { student: 50000, parent: 10000, transportOut: 1000, transportReturn: 1000, accommodation: 2000, taxBps: 0 }, formSettings: { ...defaultEventFormSettings, requirePhoto: false, requirePhysicalCopy: false, questions: [{ id: questionId, label: 'Diet', type: 'text', required: true, help: '', options: [] }] } }
  const stateEvent = await events.saveEvent(actualState, { ...baseEvent, scopeNodeId: root!.id })
  assert.equal(events.canManageEvent(actualCity, stateEvent!), false)
  const camp = await events.saveEvent(actualCity, { ...baseEvent, scopeNodeId: nodes[0]!.id })
  assert.equal(events.canManageEvent(actualState, camp!), true)
  assert.equal(events.canManageEvent(actualDojo, camp!), false)
  const ownDojoEvent = await events.saveEvent(actualDojo, { ...baseEvent, scopeDojoId: dojos[0]!.id })
  assert.equal(events.canManageEvent(actualCity, ownDojoEvent!), true)
  await assert.rejects(events.saveEvent(actualCity, { ...baseEvent, scopeNodeId: nodes[1]!.id }), /management scope/)
  await assert.rejects(events.saveEvent(actualCity, baseEvent), /management scope/)
  await assert.rejects(events.saveEvent(actualInstructor, { ...baseEvent, scopeDojoId: dojos[0]!.id }), /management scope/)
  assert.equal((await events.listEvents(actualCity)).canCreate, true)
  assert.equal((await events.listEvents(actualDojo)).events.find(event => event.id === ownDojoEvent!.id)!.canDelete, true)
  assert.equal((await events.getEventDetail(actualDojo, ownDojoEvent!.id)).canDelete, true)
  assert.equal((await events.listEvents(actualDojo)).events.find(event => event.id === camp!.id)!.canDelete, false)
  await events.deleteEvent(actualDojo, ownDojoEvent!.id)
  for (const role of ['country_head', 'district_head', 'zone_head'] as const) {
    const [head] = await db.insert(tables.users).values({ organizationId: org!.id, name: role, role, email: `${role}@collections.example.test`, passwordHash: 'test-only' }).returning()
    await db.insert(tables.assignments).values({ userId: head!.id, role, scopeType: 'node', scopeId: nodes[0]!.id })
    const actor = await actorFor(head!)
    assert.equal((await events.listEvents(actor)).canCreate, true)
    const own = await events.saveEvent(actor, { ...baseEvent, name: `${role} event`, scopeNodeId: nodes[0]!.id })
    await assert.rejects(events.saveEvent(actor, { ...baseEvent, scopeNodeId: nodes[1]!.id }), /management scope/)
    await events.deleteEvent(actor, own!.id)
  }
  console.log('PASS: hierarchy event creation, ancestor management, sibling/organization escalation denial and unused event deletion')

  const [plan] = await db.insert(tables.feePlans).values({ organizationId: org!.id, name: 'Monthly karate', amount: 100000, frequency: 'monthly' }).returning()
  const [uniformPlan] = await db.insert(tables.feePlans).values({ organizationId: org!.id, dojoId: dojos[0]!.id, name: 'Club uniform', category: 'uniform', amount: 10000, frequency: 'one-time' }).returning()
  const [foreignPlan] = await db.insert(tables.feePlans).values({ organizationId: otherOrg!.id, name: 'Private foreign fee', amount: 10000, frequency: 'one-time' }).returning()
  const [assignment] = await db.insert(tables.studentFeeAssignments).values({ studentId: students[0]!.id, feePlanId: plan!.id, startDate: new Date(`${today.slice(0, 7)}-01T12:00:00Z`) }).returning()
  const bookingBody = { studentId: students[0]!.id, requestKey: randomUUID(), attendees: [{ type: 'student', name: 'First Player' }], contactName: 'Parent', contactPhone: '9000000000', emergencyName: 'Parent', emergencyPhone: '9000000000', consent: { name: 'Parent', phone: '9000000000', accepted: true }, answers: { [questionId]: 'Vegetarian' } }
  await assert.rejects(events.createEventBooking(actualDojo, camp!.id, { ...bookingBody, answers: {} }), /Complete Diet/)
  const booking = await events.createEventBooking(actualDojo, camp!.id, bookingBody)
  assert.equal(booking!.studentId, students[0]!.id)
  const data = await service.studentCollectionData(actualDojo, students[0]!.id)
  assert.ok(data.categories.some(item => item.value === 'uniform'))
  assert.ok(data.categories.some(item => item.value === 'camp'))
  assert.ok(data.plans.some(item => item.id === uniformPlan!.id))
  assert.equal(data.plans.some(item => item.id === foreignPlan!.id), false)
  const charge = await service.saveStudentCharge(actualDojo, students[0]!.id, { type: 'uniform', feePlanId: uniformPlan!.id, label: 'Club uniform', amount: 10000, reason: 'Uniform ordered' })
  await db.update(tables.feePlans).set({ isActive: 0 }).where(eq(tables.feePlans.id, uniformPlan!.id))
  const archivedCorrection = await service.saveStudentCharge(actualDojo, students[0]!.id, { type: 'uniform', feePlanId: uniformPlan!.id, label: 'Club uniform - size corrected', amount: 10000, reason: 'Correct the uniform description', version: 1 }, charge.id)
  assert.equal(archivedCorrection.label, 'Club uniform - size corrected')
  await assert.rejects(service.saveStudentCharge(actualDojo, students[0]!.id, { type: 'miscellaneous', feePlanId: foreignPlan!.id, label: 'Invalid fee', amount: 100, reason: 'Invalid scope' }), /territory/)
  await assert.rejects(service.studentCollectionData(actualDojo, students[1]!.id), /Student not found/)
  await assert.rejects(service.studentCollectionData(actualOwner, foreignStudent!.id), /Student not found/)
  await db.insert(tables.assignments).values({ userId: users[2]!.id, scopeType: 'dojo', scopeId: dojos[1]!.id, role: 'member' })
  const mixedRoleActor = await actorFor(users[2]!)
  assert.equal((await service.studentCollectionData(mixedRoleActor, students[1]!.id)).canManage, false)
  await assert.rejects(service.saveStudentCharge(mixedRoleActor, students[1]!.id, { type: 'uniform', label: 'Other branch fee', amount: 1000, reason: 'Management role in another branch' }), /financial management scope/)
  await assert.rejects(events.saveEvent(mixedRoleActor, { ...baseEvent, scopeDojoId: dojos[1]!.id }), /management scope/)
  await assert.rejects(events.createEventBooking(mixedRoleActor, stateEvent!.id, { ...bookingBody, requestKey: randomUUID(), studentId: students[1]!.id }), /financial management scope/)
  await assert.rejects(service.saveStudentCharge(actualInstructor, students[0]!.id, { type: 'uniform', label: 'Uniform', amount: 10000, reason: 'Instructor attempt' }), /administrator/)
  const collectionBody = { requestKey: randomUUID(), receivedOn: today, method: 'cash', lines: [{ assignmentId: assignment!.id, billingPeriod: today.slice(0, 7), amount: 100000 }, { chargeId: charge.id, amount: 10000 }, { bookingId: booking!.id, amount: 20000 }] }
  const collected = await service.collectStudentFees(actualDojo, students[0]!.id, collectionBody)
  assert.equal(collected.amount, 130000)
  assert.deepEqual(await service.collectStudentFees(actualDojo, students[0]!.id, collectionBody), collected)
  const rows = await db.query.payments.findMany({ where: eq(tables.payments.collectionId, collected.id), with: { refunds: true } })
  assert.equal(rows.length, 2)
  assert.equal(rows.reduce((sum, row) => sum + row.amount, 0), 110000)
  const campLedger = await db.select().from(tables.eventLedger).where(eq(tables.eventLedger.bookingId, booking!.id))
  assert.equal(campLedger.reduce((sum, row) => sum + row.amount, 0), 20000)
  assert.equal(rows.reduce((sum, row) => sum + row.amount, 0) + campLedger.reduce((sum, row) => sum + row.amount, 0), collected.amount)
  const tuitionPayment = rows.find(row => row.assignmentId === assignment!.id)!
  assert.equal(calculateFeeBalance({ amount: plan!.amount, frequency: 'monthly', startDate: assignment!.startDate, payments: [tuitionPayment] }).outstandingAmount, 0)
  assert.equal((await service.studentCollectionData(actualDojo, students[0]!.id)).bookings.find(row => row.id === booking!.id)!.outstanding, 30000)
  await assert.rejects(events.createEventBooking(actualDojo, camp!.id, { ...bookingBody, requestKey: randomUUID(), studentId: students[1]!.id }), /outside your access/)
  await assert.rejects(events.deleteEvent(actualCity, camp!.id), /history/)
  const openCamp = (await events.listEvents(actualCity)).events.find(event => event.id === camp!.id)!
  assert.equal(openCamp.canDelete, false)
  assert.match(openCamp.deletionReason!, /Cancel each booking/)
  assert.equal((await events.getEventDetail(actualCity, camp!.id)).deletionReason, openCamp.deletionReason)
  console.log('PASS: custom fee catalog, required registration questions, camp deposit plus tuition and uniform in one atomic receipt with no duplicate collections')
  const [system] = await db.insert(tables.beltSystems).values({ organizationId: org!.id }).returning()
  const [rank] = await db.insert(tables.beltRanks).values({ systemId: system!.id, name: 'White', level: 'white', type: 'kyu', order: 1 }).returning()
  await db.update(tables.students).set({ currentBeltRankId: rank!.id }).where(eq(tables.students.id, students[0]!.id))
  const form = { id: randomUUID(), token: 'b'.repeat(64), name: 'Transport package', audience: '', description: '', studentFee: 60000, companionFee: 10000, taxBps: 500, includesTraining: true, includesMeals: true, includesAccommodation: false, includesTransportOut: true, includesTransportReturn: false, enabled: true }
  const packageEvent = await events.saveEvent(actualCity, { ...baseEvent, name: 'Package camp', confirmationRule: 'full', scopeNodeId: nodes[0]!.id })
  await db.update(tables.campEvents).set({ registrationForms: [form] }).where(eq(tables.campEvents.id, packageEvent!.id))
  await assert.rejects(events.createEventBooking(actualDojo, packageEvent!.id, { ...bookingBody, requestKey: randomUUID(), registrationFormId: randomUUID() }), /no longer available/)
  const packaged = await events.createEventBooking(actualDojo, packageEvent!.id, { ...bookingBody, requestKey: randomUUID(), registrationFormId: form.id })
  assert.equal(packaged!.registrationForm!.studentFee, 60000)
  assert.equal(packaged!.attendees[0]!.transportOut, true)
  assert.equal(packaged!.attendees[0]!.transportReturn, false)
  assert.equal((await service.studentCollectionData(actualDojo, students[0]!.id)).bookings.find(row => row.id === packaged!.id)!.total, 63000)
  await service.saveStudentEventFee(actualDojo, students[0]!.id, packaged!.id, { type: 'equipment', label: 'Camp equipment kit', amount: 1000, version: packaged!.version, sourcePaymentId: tuitionPayment.id, reason: 'Equipment added after registration' })
  let packageData = await service.studentCollectionData(actualDojo, students[0]!.id)
  const withExtra = packageData.bookings.find(row => row.id === packaged!.id)!
  assert.equal(withExtra.total, 64050)
  assert.equal(withExtra.paid, 0)
  assert.equal((await events.getEventDetail(actualCity, packageEvent!.id)).finances!.revenue, 61000)
  const packageReceipt = await service.collectStudentFees(actualDojo, students[0]!.id, { requestKey: randomUUID(), receivedOn: today, method: 'cash', lines: [{ bookingId: packaged!.id, amount: 10000 }] })
  packageData = await service.studentCollectionData(actualDojo, students[0]!.id)
  const afterPackagePayment = packageData.bookings.find(row => row.id === packaged!.id)!
  await service.saveStudentEventFee(actualDojo, students[0]!.id, packaged!.id, { type: 'equipment', label: 'Equipment kit corrected', amount: 500, version: afterPackagePayment.version, feeId: withExtra.additionalFees[0]!.id, sourceCollectionId: packageReceipt.id, reason: 'Correct equipment price' })
  const correctedPackage = (await service.studentCollectionData(actualDojo, students[0]!.id)).bookings.find(row => row.id === packaged!.id)!
  assert.equal(correctedPackage.total, 63525)
  assert.equal(correctedPackage.paid, 10000)
  assert.equal(correctedPackage.additionalFees[0]!.version, 2)
  assert.equal((await service.receiptAdditionalCharges(students[0]!.id, undefined, packageReceipt.id))[0]!.outstanding, 53525)
  await assert.rejects(service.saveStudentEventFee(actualDojo, students[0]!.id, packaged!.id, { type: 'equipment', label: 'Stale update', amount: 100, version: afterPackagePayment.version, feeId: withExtra.additionalFees[0]!.id, reason: 'Stale edit attempt' }), /changed/)
  await service.collectStudentFees(actualDojo, students[0]!.id, { requestKey: randomUUID(), receivedOn: today, method: 'cash', lines: [{ bookingId: packaged!.id, amount: 53525 }] })
  const fullyPaidPackage = (await service.studentCollectionData(actualDojo, students[0]!.id)).bookings.find(row => row.id === packaged!.id)!
  assert.equal(fullyPaidPackage.status, 'confirmed')
  await service.saveStudentEventFee(actualDojo, students[0]!.id, packaged!.id, { type: 'transport', label: 'Additional camp transport', amount: 1000, version: fullyPaidPackage.version, reason: 'Transport added after full payment' })
  const additionalDue = (await service.studentCollectionData(actualDojo, students[0]!.id)).bookings.find(row => row.id === packaged!.id)!
  assert.equal(additionalDue.outstanding, 1050)
  assert.equal(additionalDue.paid, 63525)
  assert.equal(additionalDue.status, 'pending')
  console.log('PASS: configured camp packages snapshot their rates, inclusions and tax for student registrations')
  console.log('PASS: later camp-specific fees update event revenue and tax, preserve actual cash, and remain versioned and linked to receipt supplements')

  const later = await service.saveStudentCharge(actualDojo, students[0]!.id, { type: 'membership', label: 'Annual membership', amount: 50000, sourcePaymentId: tuitionPayment.id, reason: 'Membership fee added later' })
  assert.equal((await db.query.payments.findFirst({ where: eq(tables.payments.id, tuitionPayment.id) }))!.amount, 100000)
  assert.equal((await service.receiptAdditionalCharges(students[0]!.id, tuitionPayment.id)).find(charge => charge.id === later.id)!.outstanding, 50000)
  const standalone = await service.collectStudentFees(actualDojo, students[0]!.id, { requestKey: randomUUID(), receivedOn: today, method: 'bank_transfer', lines: [{ chargeId: later.id, amount: 25000 }] })
  assert.equal(standalone.amount, 25000)
  const corrected = await service.saveStudentCharge(actualDojo, students[0]!.id, { type: 'membership', label: 'Membership corrected', amount: 40000, reason: 'Correct annual rate', version: 1 }, later.id)
  assert.equal(corrected.version, 2)
  await assert.rejects(service.saveStudentCharge(actualDojo, students[0]!.id, { type: 'membership', label: 'Old edit', amount: 50000, reason: 'Stale version', version: 1 }, later.id), /changed/)
  await assert.rejects(service.saveStudentCharge(actualDojo, students[0]!.id, { type: 'membership', label: 'Below received', amount: 20000, reason: 'Incorrect reduction', version: 2 }, later.id), /Refund the excess/)
  const parentBefore = (await db.select().from(tables.feeCollections)).length
  const paymentsBefore = (await db.select().from(tables.payments)).length
  await assert.rejects(service.collectStudentFees(actualDojo, students[0]!.id, { ...collectionBody, requestKey: randomUUID(), lines: [{ assignmentId: assignment!.id, billingPeriod: today.slice(0, 7), amount: 1000 }, { bookingId: 999999, amount: 1000 }] }), /booking not found/)
  assert.equal((await db.select().from(tables.feeCollections)).length, parentBefore)
  assert.equal((await db.select().from(tables.payments)).length, paymentsBefore)
  console.log('PASS: later fees preserve original cash, standalone partial collection, audited charge versions, stale edits and transaction rollback')

  const uniformIndex = collected.allocations.findIndex(row => row.chargeId === charge.id)
  const eventIndex = collected.allocations.findIndex(row => row.bookingId === booking!.id)
  const tuitionIndex = collected.allocations.findIndex(row => row.paymentId === tuitionPayment.id)
  const refundBody = { requestKey: randomUUID(), allocationIndex: uniformIndex, amount: 5000, refundedOn: today, method: 'cash', reason: 'Uniform partially returned' }
  await service.refundCollection(actualDojo, collected.id, refundBody)
  await service.refundCollection(actualDojo, collected.id, refundBody)
  const eventRefund = { ...refundBody, requestKey: randomUUID(), allocationIndex: eventIndex, amount: 10000, reason: 'Camp partial refund' }
  await service.refundCollection(actualDojo, collected.id, eventRefund)
  await service.refundCollection(actualDojo, collected.id, eventRefund)
  await service.refundCollection(actualDojo, collected.id, { ...refundBody, requestKey: randomUUID(), allocationIndex: tuitionIndex, amount: 25000, reason: 'Tuition partial refund' })
  await assert.rejects(service.refundCollection(actualDojo, collected.id, { ...refundBody, requestKey: randomUUID(), amount: 6000 }), /exceeds/)
  const refunded = await service.studentCollectionData(actualDojo, students[0]!.id)
  assert.equal(refunded.charges.find(row => row.id === charge.id)!.outstanding, 5000)
  assert.equal(refunded.bookings.find(row => row.id === booking!.id)!.outstanding, 40000)
  assert.equal(refunded.collections.find(row => row.id === collected.id)!.allocations[uniformIndex]!.refunded, 5000)
  const raced = await Promise.allSettled([1, 2].map(() => service.collectStudentFees(actualDojo, students[0]!.id, { requestKey: randomUUID(), receivedOn: today, method: 'cash', lines: [{ chargeId: charge.id, amount: 5000 }] })))
  assert.equal(raced.filter(row => row.status === 'fulfilled').length, 1)
  assert.equal(raced.filter(row => row.status === 'rejected').length, 1)
  console.log('PASS: allocation-specific refunds, refund retries, over-refund protection and simultaneous collection balance protection')

  const [receiptExam] = await db.insert(tables.gradingExams).values({ organizationId: org!.id, dojoId: dojos[0]!.id, name: 'Receipt grading', scheduledAt: new Date('2099-12-01'), status: 'open' }).returning()
  const [receiptAttempt] = await db.insert(tables.gradingExamAttempts).values({ examId: receiptExam!.id, studentId: students[0]!.id, feeAmount: 15000 }).returning()
  const beforeDrafts = (await db.select().from(tables.studentFeeCharges)).length
  const beforeReceiptPayments = (await db.select().from(tables.payments)).length
  const combinedDraft = { requestKey: randomUUID(), receivedOn: today, method: 'cash', lines: [
    { assignmentId: assignment!.id, billingPeriod: today.slice(0, 7), amount: 2000 },
    { newCharge: { key: randomUUID(), type: 'uniform', label: 'New uniform on receipt' }, amount: 5000 },
    { newCharge: { key: randomUUID(), type: 'membership', label: 'Membership on receipt' }, amount: 1200 },
    { bookingId: booking!.id, amount: 1000 },
    { gradingAttemptId: receiptAttempt!.id, amount: 5000 },
  ] }
  const [draftReceipt, draftRetry] = await Promise.all([service.collectStudentFees(actualDojo, students[0]!.id, combinedDraft), service.collectStudentFees(actualDojo, students[0]!.id, combinedDraft)])
  assert.equal(draftReceipt!.id, draftRetry!.id)
  assert.equal(draftReceipt!.amount, 14200)
  assert.equal((await db.select().from(tables.studentFeeCharges)).length, beforeDrafts + 2)
  assert.equal((await db.select().from(tables.payments)).length, beforeReceiptPayments + 4)
  const draftPayments = await db.query.payments.findMany({ where: eq(tables.payments.collectionId, draftReceipt!.id) })
  const draftLedger = await db.select().from(tables.eventLedger).where(eq(tables.eventLedger.id, draftReceipt!.allocations.find(row => row.bookingId)!.ledgerId!))
  assert.equal(draftPayments.reduce((sum, row) => sum + row.amount, 0) + draftLedger[0]!.amount, draftReceipt!.amount)
  assert.equal(draftPayments.find(row => row.gradingAttemptId === receiptAttempt!.id)!.tuitionAmount, 0)
  assert.equal((await db.query.gradingExamAttempts.findFirst({ where: eq(tables.gradingExamAttempts.id, receiptAttempt!.id) }))!.paymentStatus, 'pending')
  assert.equal((await service.studentCollectionData(actualDojo, students[0]!.id)).gradings.find(row => row.id === receiptAttempt!.id)!.outstanding, 10000)
  const gradingBalanceReceipt = await service.collectStudentFees(actualDojo, students[0]!.id, { requestKey: randomUUID(), receivedOn: today, method: 'cash', lines: [{ gradingAttemptId: receiptAttempt!.id, amount: 10000 }] })
  assert.equal((await db.query.gradingExamAttempts.findFirst({ where: eq(tables.gradingExamAttempts.id, receiptAttempt!.id) }))!.paymentStatus, 'paid')
  await assert.rejects(service.collectStudentFees(actualDojo, students[0]!.id, { requestKey: randomUUID(), receivedOn: today, method: 'cash', lines: [{ gradingAttemptId: receiptAttempt!.id, amount: 1 }] }), /grading fee balance/)
  await service.refundCollection(actualDojo, gradingBalanceReceipt!.id, { requestKey: randomUUID(), allocationIndex: 0, amount: 2500, refundedOn: today, method: 'cash', reason: 'Partial grading refund' })
  assert.equal((await db.query.gradingExamAttempts.findFirst({ where: eq(tables.gradingExamAttempts.id, receiptAttempt!.id) }))!.paymentStatus, 'pending')
  assert.equal((await service.studentCollectionData(actualDojo, students[0]!.id)).gradings.find(row => row.id === receiptAttempt!.id)!.outstanding, 2500)
  const draftCounts = { charges: (await db.select().from(tables.studentFeeCharges)).length, payments: (await db.select().from(tables.payments)).length, receipts: (await db.select().from(tables.feeCollections)).length, audit: (await db.select().from(tables.auditLogs)).length }
  await assert.rejects(service.collectStudentFees(actualDojo, students[0]!.id, { requestKey: randomUUID(), receivedOn: today, method: 'cash', lines: [{ newCharge: { key: randomUUID(), type: 'equipment', label: 'Must roll back' }, amount: 500 }, { bookingId: 999999, amount: 100 }] }), /booking not found/)
  assert.deepEqual({ charges: (await db.select().from(tables.studentFeeCharges)).length, payments: (await db.select().from(tables.payments)).length, receipts: (await db.select().from(tables.feeCollections)).length, audit: (await db.select().from(tables.auditLogs)).length }, draftCounts)
  await assert.rejects(service.collectStudentFees(actualDojo, students[0]!.id, { requestKey: randomUUID(), receivedOn: today, method: 'cash', lines: [{ newCharge: { key: randomUUID(), type: 'uniform', label: 'Foreign plan', feePlanId: foreignPlan!.id }, amount: 500 }] }), /territory/)
  console.log('PASS: one-save receipt drafts, atomic rollback, concurrent retries, monthly plus optional fee routing, grading instalments and refund synchronization')

  const [guest] = await db.insert(tables.eventBookings).values({ eventId: stateEvent!.id, guestProfile: { dateOfBirth: '2010-01-01', membershipNumber: '', dojoName: 'Public club', state: 'Gujarat', country: 'India' }, reference: `EV-${randomUUID().slice(0, 8)}`, requestKey: randomUUID(), status: 'pending', attendees: [{ id: randomUUID(), type: 'student', name: 'First Player', dateOfBirth: '2010-01-01', relationship: '', phone: '', email: '', meal: '', medicalNotes: '', transportOut: false, transportReturn: false, accommodation: false, room: '', busOut: '', busReturn: '', checkedInAt: null }], prices: baseEvent.prices, consent: { name: 'Parent', phone: '9000000000', accepted: true } }).returning()
  await events.addEventTransaction(actualState, stateEvent!.id, { requestKey: randomUUID(), kind: 'payment', bookingId: guest!.id, amount: 10000, method: 'cash', occurredOn: today, description: 'Original public payment' })
  await assert.rejects(service.linkStudentEventBooking(actualDojo, students[0]!.id, { reference: guest!.reference, eventId: camp!.id, reason: 'Reference belongs to another selected camp' }), /different camp or event/)
  assert.equal((await db.query.eventBookings.findFirst({ where: eq(tables.eventBookings.id, guest!.id) }))!.studentId, null)
  await db.update(tables.eventBookings).set({ attendees: guest!.attendees.map(person => ({ ...person, dateOfBirth: '2011-01-01' })) }).where(eq(tables.eventBookings.id, guest!.id))
  await assert.rejects(service.linkStudentEventBooking(actualDojo, students[0]!.id, { reference: guest!.reference, eventId: stateEvent!.id, reason: 'Check the mismatched registration' }), (error: any) => {
    assert.match(error.message, /birth dates differ/)
    assert.equal(error.statusCode, 403)
    assert.equal(error.data, undefined, 'Registration identity details are only disclosed to event administrators')
    return true
  })
  await assert.rejects(service.linkStudentEventBooking(actualDojo, students[0]!.id, { reference: guest!.reference, identityReviewToken: '0'.repeat(64), reason: 'Attempt to confirm outside event management scope' }), /Only an event administrator/)
  assert.equal((await db.query.eventBookings.findFirst({ where: eq(tables.eventBookings.id, guest!.id) }))!.studentId, null, 'A mismatch must not link or alter the existing booking')
  await db.update(tables.eventBookings).set({ attendees: guest!.attendees }).where(eq(tables.eventBookings.id, guest!.id))
  await db.update(tables.eventBookings).set({ status: 'confirmed' }).where(eq(tables.eventBookings.id, guest!.id))
  const bookingCountBeforeResolve = (await db.select().from(tables.eventBookings)).length
  const resolved = await service.resolveStudentEventBooking(actualDojo, students[0]!.id, { eventId: stateEvent!.id })
  assert.equal(resolved.status, 'linked')
  if (resolved.status === 'linked') assert.equal(resolved.bookingId, guest!.id)
  assert.equal((await db.select().from(tables.eventBookings)).length, bookingCountBeforeResolve)
  assert.equal((await db.query.eventBookings.findFirst({ where: eq(tables.eventBookings.id, guest!.id) }))!.status, 'confirmed')
  const linked = await service.linkStudentEventBooking(actualDojo, students[0]!.id, { reference: guest!.reference, eventId: stateEvent!.id, reason: 'Parent confirmed booking reference' })
  assert.equal(linked.studentId, students[0]!.id)
  assert.equal(linked.guestProfile, null)
  const linkedData = await service.studentCollectionData(actualDojo, students[0]!.id)
  assert.equal(linkedData.bookings.find(row => row.id === linked.id)!.paid, 10000)
  assert.equal((await service.resolveStudentEventBooking(actualDojo, students[0]!.id, { eventId: stateEvent!.id })).status, 'linked')
  await assert.rejects(service.resolveStudentEventBooking(actualDojo, students[1]!.id, { eventId: stateEvent!.id }), /Student not found/)
  await assert.rejects(service.resolveStudentEventBooking(mixedRoleActor, students[1]!.id, { eventId: stateEvent!.id }), /financial management scope/)
  await assert.rejects(service.resolveStudentEventBooking(actualInstructor, students[0]!.id, { eventId: stateEvent!.id }), /administrator/)
  await assert.rejects(service.linkStudentEventBooking(actualDojo, students[1]!.id, { reference: guest!.reference, reason: 'Wrong territory' }), /not found/)
  await events.setPublicEventRegistration(actualState, stateEvent!.id, { action: 'enable' })
  await db.update(tables.campEvents).set({ registrationForms: [{ ...form, token: 'c'.repeat(64) }] }).where(eq(tables.campEvents.id, stateEvent!.id))
  const supplier = await events.addEventCost(actualState, stateEvent!.id, { requestKey: randomUUID(), supplier: 'Venue', description: 'Cancellation administration', category: 'direct', amount: 2000, tax: 0, status: 'committed' })
  const beforeDeletion = await events.getEventDetail(actualState, stateEvent!.id)
  await events.updateEventBooking(actualState, stateEvent!.id, linked.id, { version: linked.version, status: 'cancelled', cancellationFee: 0 })
  await events.saveEvent(actualState, { ...baseEvent, scopeNodeId: root!.id, status: 'cancelled' }, stateEvent!.id)
  const cancelledCamp = (await events.listEvents(actualState)).events.find(event => event.id === stateEvent!.id)!
  assert.equal(cancelledCamp.canDelete, true)
  assert.equal(cancelledCamp.deletionReason, null)
  assert.equal((await events.getEventDetail(actualState, stateEvent!.id)).canDelete, true)
  await assert.rejects(events.deleteEvent(actualCity, stateEvent!.id), /organizing territory/)
  await assert.rejects(events.deleteEvent(actualInstructor, stateEvent!.id), /organizing territory/)
  await events.deleteEvent(actualState, stateEvent!.id)
  assert.equal((await events.listEvents(actualOwner)).events.some(event => event.id === stateEvent!.id), false)
  assert.equal((await events.listEvents(actualCity, true)).events.some(event => event.id === stateEvent!.id), false)
  const financialHistory = (await events.listEvents(actualState, true)).events.find(event => event.id === stateEvent!.id)!
  assert.ok(financialHistory.deletedAt)
  assert.equal(financialHistory.canDelete, false)
  assert.equal(financialHistory.finances!.collected, beforeDeletion.finances!.collected)
  const deleted = await events.getEventDetail(actualState, stateEvent!.id)
  assert.equal(deleted.bookings.length, beforeDeletion.bookings.length)
  assert.equal(deleted.ledger.length, beforeDeletion.ledger.length)
  assert.equal(deleted.costs.length, beforeDeletion.costs.length)
  assert.equal(deleted.event.publicRegistrationEnabled, false)
  assert.equal(deleted.event.publicRegistrationToken, null)
  assert.equal(deleted.event.registrationForms[0]!.enabled, false)
  assert.ok(deleted.activity.some(row => row.action === 'event.deleted'))
  await assert.rejects(events.saveEvent(actualState, { ...baseEvent, scopeNodeId: root!.id }, stateEvent!.id), /deleted/)
  await assert.rejects(events.setPublicEventRegistration(actualState, stateEvent!.id, { action: 'enable' }), /deleted/)
  await assert.rejects(events.deleteEvent({ ...actualOwner, organizationId: otherOrg!.id }, stateEvent!.id), /not found/)
  await events.updateEventCost(actualState, stateEvent!.id, supplier!.id, { status: 'cancelled' })
  const original = deleted.ledger.find(row => row.kind === 'payment')!
  await events.addEventTransaction(actualState, stateEvent!.id, { requestKey: randomUUID(), kind: 'refund', bookingId: linked.id, sourceId: original.id, amount: 4000, method: 'cash', occurredOn: today, description: 'Refund after cancelled camp deletion' })
  assert.equal((await events.getEventDetail(actualState, stateEvent!.id)).finances!.collected, 6000)
  assert.ok((await service.studentCollectionData(actualDojo, students[0]!.id)).bookings.some(row => row.id === linked.id))
  const emptyCancelled = await events.saveEvent(actualDojo, { ...baseEvent, scopeDojoId: dojos[0]!.id })
  await events.saveEvent(actualDojo, { ...baseEvent, scopeDojoId: dojos[0]!.id, status: 'cancelled' }, emptyCancelled!.id)
  await events.deleteEvent(actualDojo, emptyCancelled!.id)
  assert.equal(await db.query.campEvents.findFirst({ where: eq(tables.campEvents.id, emptyCancelled!.id) }), undefined)
  console.log('PASS: cancelled event deletion, territory permissions, hidden listing, retained financial history, revoked links, blocked reopening and post-deletion refunds')
  const resolutionCamp = await events.saveEvent(actualState, { ...baseEvent, name: 'Existing participation matching', scopeNodeId: root!.id })
  const identities = await db.insert(tables.students).values(['Single', 'Group', 'Ambiguous', 'Duplicate', 'Duplicate', 'Missing'].map((firstName, index) => ({ organizationId: org!.id, dojoId: dojos[0]!.id, firstName, lastName: 'Registrant', dateOfBirth: index === 5 ? null : new Date('2015-02-03T12:00:00Z') }))).returning()
  const publicBookingFor = async (index: number, group = false) => {
    const person = { ...guest!.attendees[0]!, name: `${identities[index]!.firstName} Registrant`, dateOfBirth: '2015-02-03', id: randomUUID() }
    const [booking] = await db.insert(tables.eventBookings).values({ eventId: resolutionCamp!.id, guestProfile: { dateOfBirth: '2015-02-03', membershipNumber: '', dojoName: 'Public club', state: 'Gujarat', country: 'India' }, reference: `EV-${randomUUID().slice(0, 8)}`, requestKey: randomUUID(), status: 'confirmed', attendees: group ? [person, { ...person, id: randomUUID(), name: 'Other Group Attendee', dateOfBirth: '2016-01-01' }] : [person], prices: baseEvent.prices, consent: { name: 'Parent', phone: '9000000000', accepted: true } }).returning()
    return booking!
  }
  const single = await publicBookingFor(0)
  const group = await publicBookingFor(1, true)
  await publicBookingFor(2); await publicBookingFor(2)
  await publicBookingFor(3)
  const resolutions = await Promise.all([0, 1, 2, 3, 5].map(index => service.resolveStudentEventBooking(actualDojo, identities[index]!.id, { eventId: resolutionCamp!.id })))
  assert.deepEqual(resolutions.map(result => result.status), ['linked', 'group', 'ambiguous', 'ambiguous', 'identity_required'])
  assert.equal((await db.query.eventBookings.findFirst({ where: eq(tables.eventBookings.id, group.id) }))!.studentId, null)
  assert.equal((await db.query.eventBookings.findFirst({ where: eq(tables.eventBookings.id, single.id) }))!.status, 'confirmed')
  await events.addEventTransaction(actualState, resolutionCamp!.id, { requestKey: randomUUID(), kind: 'payment', bookingId: single.id, amount: 50000, method: 'cash', occurredOn: today, description: 'Existing fully paid participation' })
  assert.equal((await service.studentCollectionData(actualDojo, identities[0]!.id)).bookings.find(booking => booking.id === single.id)!.outstanding, 0)
  const reviewBooking = await publicBookingFor(5)
  await events.addEventTransaction(actualState, resolutionCamp!.id, { requestKey: randomUUID(), kind: 'payment', bookingId: reviewBooking.id, amount: 10000, method: 'cash', occurredOn: today, description: 'Payment before identity review' })
  const reviewBody = { reference: reviewBooking.reference, eventId: resolutionCamp!.id, reason: 'Verified original registration with the parent' }
  const reviewToken = async (input: typeof reviewBody & { identityReviewToken?: string }) => {
    let token = ''
    await assert.rejects(service.linkStudentEventBooking(actualState, identities[5]!.id, input), (error: any) => {
      assert.equal(error.statusCode, 409)
      assert.equal(error.data.identityReview.canConfirm, true)
      assert.deepEqual(error.data.identityReview.issues, ['the student profile is missing a birth date'])
      assert.equal(error.data.identityReview.profile.dateOfBirth, '')
      assert.equal(error.data.identityReview.registration.dateOfBirth, '2015-02-03')
      token = error.data.identityReview.token
      return true
    })
    return token
  }
  const beforeReview = await db.query.eventBookings.findFirst({ where: eq(tables.eventBookings.id, reviewBooking.id) })
  const token = await reviewToken(reviewBody)
  assert.equal((await db.query.eventBookings.findFirst({ where: eq(tables.eventBookings.id, reviewBooking.id) }))!.studentId, null)
  await db.update(tables.students).set({ membershipNumber: 'REVIEW-UPDATED' }).where(eq(tables.students.id, identities[5]!.id))
  const currentToken = await reviewToken({ ...reviewBody, identityReviewToken: token })
  assert.notEqual(currentToken, token, 'Changed profile details require a fresh review')
  const confirmedLink = await service.linkStudentEventBooking(actualState, identities[5]!.id, { ...reviewBody, identityReviewToken: currentToken })
  assert.equal(confirmedLink.id, reviewBooking.id)
  assert.equal(confirmedLink.studentId, identities[5]!.id)
  assert.equal(confirmedLink.status, beforeReview!.status)
  assert.equal((await service.studentCollectionData(actualDojo, identities[5]!.id)).bookings.find(booking => booking.id === reviewBooking.id)!.paid, 10000)
  const reviewActivity = await db.query.eventActivity.findMany({ where: eq(tables.eventActivity.bookingId, reviewBooking.id) })
  assert.ok(reviewActivity.some(row => row.action === 'booking.linked_to_student' && row.details.includes(reviewBody.reason) && row.details.includes('Administrator confirmed identity differences')))
  console.log('PASS: identity differences require explicit event administrator review, stale reviews are rejected and confirmed links preserve the original booking and payments')
  console.log('PASS: confirmed public participation reused without duplicate bookings, preserved payments/status, hierarchy denials, group handling, ambiguous identities and fully paid registrations')
  const { runReceiptEditingChecks } = await import('./receipt-editing-checks')
  await runReceiptEditingChecks(actualDojo, actualInstructor, { ...actualDojo, dojoIds: [dojos[1]!.id] }, dojos[0]!.id, plan!.id)
  if (process.env.COLLECTION_HTTP_TEST === '1') {
    const { runCollectionHttpChecks } = await import('./collections-http')
    await runCollectionHttpChecks(url.toString(), org!.id, users[0]!.id, users[3]!.id, students[0]!.id, students[1]!.id, users[2]!.id)
  }
  await db.delete(tables.assignments).where(eq(tables.assignments.userId, users[3]!.id))
  const revoked = await actorFor(users[3]!)
  assert.equal(revoked.manager, false)
  await assert.rejects(service.studentCollectionData(revoked, students[0]!.id), /not found/)
  await db.delete(tables.organizations).where(and(eq(tables.organizations.id, org!.id)))
  assert.equal((await db.select().from(tables.feeCollections)).length, 0)
  console.log('PASS: explicit public booking linkage preserves prior payments, assignment revocation and workspace deletion cascades')
} finally {
  if (connection) await connection.end()
  if (created) { await admin`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = ${name} AND pid <> pg_backend_pid()`; await admin.unsafe(`DROP DATABASE "${name}"`) }
  await admin.end()
}
