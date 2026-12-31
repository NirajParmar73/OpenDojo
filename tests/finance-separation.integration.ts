// bun run tests/finance-separation.integration.ts
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { inflateSync } from 'node:zlib'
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
  const [org] = await db.insert(tables.organizations).values({ name: 'Separate accounts', slug: name, currency: 'INR' }).returning()
  const [owner] = await db.insert(tables.users).values({ organizationId: org!.id, name: 'Owner', email: `${name}@example.test`, role: 'owner', passwordHash: 'test-only' }).returning()
  Object.assign(globalThis, { getUserSession: async () => ({ user: owner }) })
  const [student] = await db.insert(tables.students).values({ organizationId: org!.id, firstName: 'Separate', lastName: 'Student', dateOfBirth: new Date('2012-01-01T00:00:00Z') }).returning()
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
  assert.equal(listed.find(receipt => receipt.receiptNumber === 'COL-HISTORICAL-MIXED')!.financeScope, 'historical_combined')
  assert.equal(listed.find(receipt => receipt.receiptNumber === 'COL-HISTORICAL-EVENT')!.financeScope, 'event')
  console.log('PASS: independent regular/event totals, event-only charges, new receipt boundaries, regular PDF balances and historical receipt classification')
} finally {
  await connection?.end()
  if (created) await admin.unsafe(`DROP DATABASE "${name}" WITH (FORCE)`)
  await admin.end()
}
