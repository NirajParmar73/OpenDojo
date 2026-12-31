// bun run tests/finance-separation.integration.ts
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { inflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import postgres from 'postgres'
import { drizzle } from 'drizzle-orm/postgres-js'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import { defaultEventFormSettings } from '../shared/types/events'

const original = new URL(process.env.DATABASE_URL || '')
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(original.hostname))
const name = `opendojo_finance_test_${randomUUID().replaceAll('-', '')}`
assert.match(name, /^opendojo_finance_test_[a-f0-9]{32}$/)
const admin = postgres(original.toString(), { max: 1, onnotice: () => {} })
let created = false
let connection: ReturnType<typeof postgres> | undefined
try {
  await admin.unsafe(`CREATE DATABASE "${name}"`); created = true
  const url = new URL(original); url.pathname = `/${name}`; process.env.DATABASE_URL = url.toString()
  connection = postgres(url.toString(), { max: 1, onnotice: () => {} })
  await migrate(drizzle(connection), { migrationsFolder: 'server/database/drizzle-postgres' })
  Object.assign(globalThis, {
    createError: (input: { statusCode: number, statusMessage: string }) => Object.assign(new Error(input.statusMessage), input),
    defineEventHandler: (handler: unknown) => handler,
    getQuery: () => ({}), getRouterParam: (event: any, key: string) => event.params[key],
    setHeader: (event: any, key: string, value: unknown) => { event.headers[key] = value },
  })
  const { db, tables } = await import('../server/utils/database')
  const events = await import('../server/utils/events')
  const { assertRegularFeeLines } = await import('../server/utils/regular-fee-boundary')
  const { saveEventBookingFee } = await import('../server/utils/event-booking-fees')
  const collections = await import('../server/utils/student-collections')
  const [org] = await db.insert(tables.organizations).values({ name: 'Separate accounts', slug: name, currency: 'INR' }).returning()
  const [owner] = await db.insert(tables.users).values({ organizationId: org!.id, name: 'Owner', email: `${name}@example.test`, role: 'owner', passwordHash: 'test-only' }).returning()
  Object.assign(globalThis, { getUserSession: async () => ({ user: owner }) })
  const [level] = await db.insert(tables.hierarchyLevels).values({ organizationId: org!.id, name: 'Report region', order: 1 }).returning()
  const [node] = await db.insert(tables.hierarchyNodes).values({ organizationId: org!.id, levelId: level!.id, name: 'Report test region' }).returning()
  const [dojo] = await db.insert(tables.dojos).values({ organizationId: org!.id, nodeId: node!.id, name: 'Report test dojo' }).returning()
  const [student] = await db.insert(tables.students).values({ organizationId: org!.id, dojoId: dojo!.id, firstName: 'Separate', lastName: 'Student', dateOfBirth: new Date('2012-01-01T00:00:00Z') }).returning()
  const [plan] = await db.insert(tables.feePlans).values({ organizationId: org!.id, name: 'Monthly tuition', amount: 100000, frequency: 'monthly' }).returning()
  const [campPlan] = await db.insert(tables.feePlans).values({ organizationId: org!.id, name: 'Historical camp catalog fee', category: 'camp', amount: 300000, frequency: 'one-time' }).returning()
  const [assignment] = await db.insert(tables.studentFeeAssignments).values({ studentId: student!.id, feePlanId: plan!.id, startDate: new Date(new Date().getFullYear(), new Date().getMonth(), 1) }).returning()
  const [payment] = await db.insert(tables.payments).values({ studentId: student!.id, assignmentId: assignment!.id, amount: 100000, tuitionAmount: 100000, receiptNumber: 'RCP-REGULAR-ONLY', method: 'cash' }).returning()
  const http = { context: {}, params: { studentId: student!.id }, headers: {} } as any
  const actor = await events.eventActor(http)
  const overview = (await import('../server/api/finance/overview.get')).default
  const regularBefore = await overview(http)
  const camp = (await events.saveEvent(actor, { name: 'Special event account', terms: 'Participation and cancellation terms', registrationMode: 'public', status: 'open', startDate: '2099-12-26', endDate: '2099-12-28', registrationDeadline: '2099-12-01', prices: { student: 300000, parent: 0, transportOut: 0, transportReturn: 0, accommodation: 0, taxBps: 0 }, formSettings: { ...defaultEventFormSettings, requirePhoto: false, requirePhysicalCopy: false } }))!
  const booking = (await events.createEventBooking(actor, camp.id, { studentId: student!.id, requestKey: randomUUID(), attendees: [{ type: 'student', name: '' }], contactName: 'Parent', contactPhone: '9000000000', consent: { name: 'Parent', phone: '9000000000', accepted: true } }))!
  await saveEventBookingFee(actor, camp.id, booking.id, { version: booking.version, type: 'equipment', label: 'Event-only kit', amount: 10000, reason: 'Camp equipment supplied' })
  const eventPayment = (await events.addEventTransaction(actor, camp.id, { requestKey: randomUUID(), kind: 'payment', bookingId: booking.id, amount: 50000, method: 'cash', occurredOn: new Date().toISOString().slice(0, 10), description: 'Event deposit' }))!
  const regularAfter = await overview(http)
  assert.equal(regularAfter.summary.grossCollections, regularBefore.summary.grossCollections)
  assert.equal(regularAfter.summary.allTimeRevenue, 100000)
  assert.equal((await events.getEventDetail(actor, camp.id)).finances!.collected, 50000)
  assert.equal((await db.select().from(tables.studentFeeCharges)).length, 0, 'Event charges never create regular student fee charges')
  await assert.doesNotReject(assertRegularFeeLines(org!.id, { lines: [{ assignmentId: assignment!.id, amount: 1000 }, { newCharge: { type: 'uniform', label: 'Uniform' }, amount: 1000 }] }))
  for (const line of [{ bookingId: booking.id, amount: 1000 }, { newCharge: { type: 'camp' }, amount: 1000 }, { newCharge: { feePlanId: campPlan!.id, type: 'equipment' }, amount: 1000 }]) {
    await assert.rejects(assertRegularFeeLines(org!.id, { lines: [line] }), /Event & camp finance/)
  }
  const [oldCharge] = await db.insert(tables.studentFeeCharges).values({ organizationId: org!.id, studentId: student!.id, eventBookingId: booking.id, type: 'camp', label: 'Historical camp balance', amount: 310000 }).returning()
  await assert.rejects(assertRegularFeeLines(org!.id, { lines: [{ chargeId: oldCharge!.id, amount: 1000 }] }), /Event & camp finance/)
  const statement = await (await import('../server/api/students/[studentId]/fee-report.get')).default(http)
  const text = [...statement.toString('latin1').matchAll(/stream\r?\n([\s\S]*?)\nendstream/g)].flatMap(match => {
    try { return [...inflateSync(Buffer.from(match[1]!, 'latin1')).toString('latin1').matchAll(/<([a-f\d]+)>/gi)].map(value => Buffer.from(value[1]!, 'hex').toString('latin1')) } catch { return [] }
  }).join('')
  assert.ok(text.includes('RCP-REGULAR-ONLY'))
  assert.ok(!text.includes(eventPayment.receiptNumber), 'Regular statements exclude event transactions')
  assert.ok(!text.includes('2,600.00'), 'Regular outstanding balances exclude the 260000 event balance')
  const allocations = [{ paymentId: payment!.id, label: 'Regular tuition', amount: 100000 }, { eventId: camp.id, bookingId: booking.id, ledgerId: eventPayment.id, label: 'Event deposit', amount: 50000 }]
  await db.insert(tables.feeCollections).values([{ organizationId: org!.id, studentId: student!.id, requestKey: randomUUID(), receiptNumber: 'COL-HISTORICAL-MIXED', receivedOn: '2026-12-01', method: 'cash', amount: 150000, allocations }, { organizationId: org!.id, studentId: student!.id, requestKey: randomUUID(), receiptNumber: 'COL-HISTORICAL-EVENT', receivedOn: '2026-12-01', method: 'cash', amount: 50000, allocations: [allocations[1]!] }])
  const listed = await (await import('../server/api/fee-collections/index.get')).default(http)
  assert.equal(listed.find(receipt => receipt.receiptNumber === 'COL-HISTORICAL-MIXED')!.financeScope, 'combined')
  assert.equal(listed.find(receipt => receipt.receiptNumber === 'COL-HISTORICAL-EVENT')!.financeScope, 'event')
  console.log('PASS: independent regular/event totals, module-owned charge definitions, regular PDF balances and receipt classification')

  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
  const [exam] = await db.insert(tables.gradingExams).values({ organizationId: org!.id, dojoId: dojo!.id, name: 'Independent grading exam', scheduledAt: new Date('2099-12-01'), status: 'open' }).returning()
  const [attempt] = await db.insert(tables.gradingExamAttempts).values({ examId: exam!.id, studentId: student!.id, feeAmount: 15000 }).returning()
  const input = { requestKey: randomUUID(), receivedOn: today, method: 'bank_transfer', lines: [
    { assignmentId: assignment!.id, billingPeriod: today.slice(0, 7), amount: 10000 },
    { gradingAttemptId: attempt!.id, amount: 15000 },
    { bookingId: booking.id, amount: 20000 },
    { newCharge: { key: randomUUID(), type: 'miscellaneous', label: 'Other fee for common receipt' }, amount: 3000 },
  ] }
  const combined = await collections.collectStudentFees(actor, student!.id, input)
  assert.equal(combined.amount, 48000)
  assert.equal(combined.allocations.length, 4)
  assert.equal((await collections.collectStudentFees(actor, student!.id, input)).id, combined.id)
  assert.equal((await overview(http)).summary.allTimeRevenue, 128000, 'Only regular and grading portions enter regular finance')
  assert.equal((await events.getEventDetail(actor, camp.id)).finances!.collected, 70000, 'Only the camp portion enters event cash')
  const eventIndex = combined.allocations.findIndex(line => line.bookingId === booking.id)
  const refundInput = { requestKey: randomUUID(), allocationIndex: eventIndex, amount: 2000, refundedOn: today, method: 'cash', reason: 'Partial event portion refund' }
  await collections.refundCollection(actor, combined.id, refundInput)
  await collections.refundCollection(actor, combined.id, refundInput)
  assert.equal((await events.getEventDetail(actor, camp.id)).finances!.collected, 68000)
  assert.equal((await overview(http)).summary.allTimeRevenue, 128000, 'Event refunds never reduce regular or grading income')

  const beforeFailure = (await db.select().from(tables.feeCollections)).length
  await assert.rejects(collections.collectStudentFees(actor, student!.id, { ...input, requestKey: randomUUID(), lines: [
    { newCharge: { key: randomUUID(), type: 'uniform', label: 'Rolled back' }, amount: 1234 },
    { bookingId: booking.id, amount: 9999999 },
  ] }), /exceeds/)
  assert.equal((await db.select().from(tables.feeCollections)).length, beforeFailure)
  assert.equal((await db.select().from(tables.studentFeeCharges)).some(charge => charge.label === 'Rolled back'), false)

  const attendee = booking.attendees[0]!
  const outside = await db.insert(tables.eventBookings).values(Array.from({ length: 20 }, (_, index) => ({
    eventId: camp.id, reference: `EV-OUTSIDE-${index}`, requestKey: randomUUID(), status: 'confirmed',
    contactName: `Outside contact ${index}`, contactPhone: '9000000000',
    guestProfile: { dateOfBirth: '2012-01-01', membershipNumber: '', dojoName: 'Outside dojo', state: 'Gujarat', country: 'India' },
    attendees: [0, 1].map(person => ({ ...attendee, id: randomUUID(), studentId: null, name: `Outside student ${index}-${person}` })),
    prices: { ...booking.prices, student: 10000 }, consent: booking.consent,
  }))).returning()
  await db.insert(tables.eventRegistrationRequests).values({ eventId: camp.id, requestKey: randomUUID(), reference: 'APP-NOT-YET-APPROVED', studentName: 'Pending applicant', sourceType: 'external', contactName: 'Parent', contactPhone: '9000000000', attendees: [{ ...attendee, id: randomUUID(), studentId: null, name: 'Pending applicant' }], prices: booking.prices, consent: booking.consent })
  const direct = (await events.addEventCost(actor, camp.id, { requestKey: randomUUID(), supplier: 'Camp caterer', description: 'Meals and refreshments', category: 'direct', amount: 120000, tax: 12000, status: 'incurred', invoiceNumber: 'CATERING-INVOICE' }))!
  await events.addEventCost(actor, camp.id, { requestKey: randomUUID(), supplier: 'Event administration', description: 'Allocated event overhead', category: 'overhead', amount: 10000, tax: 0, status: 'committed' })
  const cancelled = (await events.addEventCost(actor, camp.id, { requestKey: randomUUID(), supplier: 'Cancelled supplier', description: 'Cancelled expense retained', category: 'direct', amount: 9999900, tax: 0 }))!
  await events.updateEventCost(actor, camp.id, cancelled.id, { status: 'cancelled' })
  await events.addEventTransaction(actor, camp.id, { requestKey: randomUUID(), kind: 'cost_payment', costId: direct.id, amount: 30000, method: 'bank_transfer', occurredOn: today, description: 'Catering deposit' })
  const income = (await events.addEventTransaction(actor, camp.id, { requestKey: randomUUID(), kind: 'income', amount: 20000, tax: 2000, method: 'cash', occurredOn: today, description: 'Local sponsorship' }))!
  await events.addEventTransaction(actor, camp.id, { requestKey: randomUUID(), kind: 'income_refund', sourceId: income.id, amount: 5000, method: 'cash', occurredOn: today, description: 'Sponsorship correction' })
  const final = await events.getEventDetail(actor, camp.id)
  assert.equal(final.registrationSummary!.guestStudents, 40)
  assert.equal(final.finances!.bookingRevenue, 710000, 'Group charges counted once and pending applications excluded')
  assert.equal(final.finances!.otherIncome, 13500)
  assert.equal(final.finances!.grossProfit, 591500)
  assert.equal(final.finances!.netProfit, 581500)
  assert.equal(final.finances!.supplierDue, 112000)
  assert.equal(final.finances!.cashSurplus, 53000)
  assert.equal(final.finances!.outstanding, 642000)

  // A second event and another tenant must never appear in this report.
  const unrelated = (await events.saveEvent(actor, { ...camp, id: undefined, name: 'Unrelated event secret', status: 'open' }))!
  await events.addEventCost(actor, unrelated.id, { requestKey: randomUUID(), supplier: 'Other event supplier secret', description: 'Unrelated cost', category: 'direct', amount: 9876543, tax: 0 })
  const reportHttp = { ...http, params: { id: camp.id }, headers: {} }
  const reportHandler = (await import('../server/api/events/[id]/financial-report.get')).default
  const report = await reportHandler(reportHttp)
  assert.equal(report.subarray(0, 4).toString(), '%PDF')
  assert.equal((reportHttp.headers as any)['Content-Type'], 'application/pdf')
  const reportText = [...report.toString('latin1').matchAll(/stream\r?\n([\s\S]*?)\nendstream/g)].flatMap(match => {
    try { return [...inflateSync(Buffer.from(match[1]!, 'latin1')).toString('latin1').matchAll(/<([a-f\d]+)>/gi)].map(value => Buffer.from(value[1]!, 'hex').toString('latin1')) } catch { return [] }
  }).join('').replaceAll(/\s+/g, '')
  for (const expected of ['Complete event financial report', 'Why profit and cash differ', 'Equals recorded cash surplus', combined.receiptNumber, outside[19]!.reference, 'Outside student 19-1', 'APP-NOT-YET-APPROVED', 'CATERING-INVOICE', 'Cancelled supplier', 'Local sponsorship', 'Sponsorship correction', 'INR 5915.00', 'INR 5815.00', 'INR 530.00', 'INR 6420.00']) {
    assert.ok(reportText.toLowerCase().includes(expected.replaceAll(/\s+/g, '').toLowerCase()), `Complete report includes ${expected}`)
  }
  assert.ok(!reportText.includes('Othereventsuppliersecret'))
  assert.ok(!reportText.includes('RCP-REGULAR-ONLY'))
  assert.ok((report.toString('latin1').match(/\/Type \/Page\b/g) || []).length > 3, 'Large reports paginate')
  mkdirSync('.cache/receipt-design', { recursive: true })
  writeFileSync('.cache/receipt-design/complete-event-financial-report.pdf', report)
  const [reader] = await db.insert(tables.users).values({ organizationId: org!.id, name: 'Read only', email: `${name}-reader@example.test`, role: 'instructor', passwordHash: 'test-only' }).returning()
  Object.assign(globalThis, { getUserSession: async () => ({ user: reader }) })
  await assert.rejects(reportHandler(reportHttp), (error: any) => [403, 404].includes(error.statusCode))
  const [foreignOrg] = await db.insert(tables.organizations).values({ name: 'Foreign tenant', slug: `${name}-foreign` }).returning()
  const [foreignOwner] = await db.insert(tables.users).values({ organizationId: foreignOrg!.id, name: 'Foreign owner', email: `${name}-foreign@example.test`, role: 'owner', passwordHash: 'test-only' }).returning()
  Object.assign(globalThis, { getUserSession: async () => ({ user: foreignOwner }) })
  await assert.rejects(reportHandler(reportHttp), (error: any) => error.statusCode === 404)
  console.log('PASS: combined receipt allocations, idempotency, per-portion refunds, rollback, complete multipage PDF, group revenue, unpaid bills, tax, profit, cash, event and tenant access boundaries')
} finally {
  await connection?.end()
  if (created) await admin.unsafe(`DROP DATABASE "${name}" WITH (FORCE)`)
  await admin.end()
}
