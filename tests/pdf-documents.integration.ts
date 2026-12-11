// bun run tests/pdf-documents.integration.ts
// Uses only a uniquely named disposable LOCAL database. Previews go to .cache.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync, unlinkSync } from 'node:fs'
import postgres from 'postgres'
import { drizzle } from 'drizzle-orm/postgres-js'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import { defaultEventFormSettings } from '../shared/types/events'

const url = new URL(process.env.DATABASE_URL || '')
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname), 'PDF integration tests require a local database')
const name = `opendojo_pdf_test_${randomUUID().replaceAll('-', '')}`
assert.match(name, /^opendojo_pdf_test_[a-f0-9]{32}$/)
const admin = postgres(url.toString(), { max: 1, onnotice: () => {} })
const logo = `public/.pdf-test-${randomUUID()}.svg`
let connection: ReturnType<typeof postgres> | undefined
let created = false
try {
  await admin.unsafe(`CREATE DATABASE "${name}"`); created = true
  url.pathname = `/${name}`; process.env.DATABASE_URL = url.toString()
  connection = postgres(url.toString(), { max: 1, onnotice: () => {} })
  await migrate(drizzle(connection), { migrationsFolder: 'server/database/drizzle-postgres' })
  writeFileSync(logo, '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><circle cx="50" cy="50" r="44" fill="#5b21b6"/><path d="M30 27v46h9V54l24 19h13L47 50l27-23H61L39 46V27z" fill="white"/></svg>')
  let activeUser: any
  Object.assign(globalThis, {
    defineEventHandler: (handler: unknown) => handler,
    getUserSession: async () => ({ user: activeUser }),
    createError: (input: { statusCode: number, statusMessage: string }) => Object.assign(new Error(input.statusMessage), input),
    getRouterParam: (event: any, key: string) => event.params[key],
    getQuery: (event: any) => event.query || {},
    setHeader: (event: any, key: string, value: unknown) => { event.headers[key] = value },
  })
  const { db, tables } = await import('../server/utils/database')
  const events = await import('../server/utils/events')
  const { collectStudentFees } = await import('../server/utils/student-collections')
  const [organization] = await db.insert(tables.organizations).values({ name: 'Karate-Do Gojukai India', slug: name, logo: `/${logo.slice(7)}`, currency: 'INR' }).returning()
  const [owner] = await db.insert(tables.users).values({ organizationId: organization!.id, name: 'Preview administrator', email: 'pdf@example.test', role: 'owner', passwordHash: 'test-only' }).returning()
  activeUser = owner
  const [level] = await db.insert(tables.hierarchyLevels).values({ organizationId: organization!.id, name: 'Region', order: 1 }).returning()
  const [node] = await db.insert(tables.hierarchyNodes).values({ organizationId: organization!.id, levelId: level!.id, name: 'Ahmedabad' }).returning()
  const [dojo] = await db.insert(tables.dojos).values({ organizationId: organization!.id, nodeId: node!.id, name: 'South Bopal Dojo Batch 1' }).returning()
  const [student] = await db.insert(tables.students).values({ organizationId: organization!.id, dojoId: dojo!.id, firstName: 'Preview', lastName: 'Student', dateOfBirth: new Date('2010-01-01') }).returning()
  const [plan] = await db.insert(tables.feePlans).values({ organizationId: organization!.id, name: 'Monthly', amount: 80000, frequency: 'monthly' }).returning()
  const [assignment] = await db.insert(tables.studentFeeAssignments).values({ studentId: student!.id, feePlanId: plan!.id, startDate: new Date('2026-12-01') }).returning()
  const [payment] = await db.insert(tables.payments).values({ studentId: student!.id, amount: 240000, tuitionAmount: 240000, paymentDate: new Date('2026-11-16'), billingPeriod: '2026-11', method: 'cash', receiptNumber: 'RCP-PREVIEW-ORIGINAL' }).returning()
  const [refund] = await db.insert(tables.paymentRefunds).values({ paymentId: payment!.id, amount: 5000, tuitionAmount: 5000, refundedAt: new Date('2026-12-10'), method: 'cash', reason: 'Partial return recorded for the original receipt', refundNumber: 'REF-PREVIEW', createdBy: owner!.id }).returning()
  const http = (params: Record<string, number>, query = {}) => ({ params, query, context: {}, headers: {} }) as any
  const actor = await events.eventActor(http({}))
  const collection = await collectStudentFees(actor, student!.id, { requestKey: randomUUID(), receivedOn: '2026-12-10', method: 'bank_transfer', lines: [{ assignmentId: assignment!.id, billingPeriod: '2026-12', amount: 80000 }, { newCharge: { key: randomUUID(), type: 'grading_exam', label: 'Brown 2 double grading fee' }, amount: 300000 }] })
  const camp = await events.saveEvent(actor, { name: 'Winter camp', scopeDojoId: dojo!.id, startDate: '2099-12-26', endDate: '2099-12-28', registrationDeadline: '2099-12-01', status: 'open', terms: 'Participation terms', prices: { student: 10000, parent: 0, transportOut: 0, transportReturn: 0, accommodation: 0, taxBps: 0 }, formSettings: { ...defaultEventFormSettings, requirePhoto: false, requirePhysicalCopy: false } })
  const booking = await events.createEventBooking(actor, camp!.id, { requestKey: randomUUID(), studentId: student!.id, attendees: [{ type: 'student', name: 'Preview Student' }], contactName: 'Parent', contactPhone: '9000000000', consent: { name: 'Parent', phone: '9000000000', accepted: true } })
  const transaction = await events.addEventTransaction(actor, camp!.id, { requestKey: randomUUID(), kind: 'payment', bookingId: booking!.id, amount: 5000, method: 'cash', occurredOn: '2026-12-10', description: 'Camp deposit' })
  const [tournament] = await db.insert(tables.tournaments).values({ organizationId: organization!.id, dojoIds: [dojo!.id], name: 'State karate championship', level: 'State', startDate: new Date('2026-12-01'), venue: 'City sports centre' }).returning()
  const [achievement] = await db.insert(tables.studentAchievements).values({ organizationId: organization!.id, studentId: student!.id, tournamentId: tournament!.id, tournamentName: tournament!.name, tournamentLevel: tournament!.level, startDate: tournament!.startDate, eventType: 'Kata', ageCategory: 'Under 18', result: '1st place', placeSecured: 1, medalType: 'gold', medalsWon: 1, notes: 'Excellent performance and sportsmanship.' }).returning()
  const sessions = await db.insert(tables.classSessions).values(Array.from({ length: 26 }, (_, index) => ({ dojoId: dojo!.id, instructorId: owner!.id, date: new Date(Date.UTC(2026, 10, index + 1)), startTime: '17:00', endTime: '18:00', name: `Karate class ${index + 1}` }))).returning()
  await db.insert(tables.attendance).values(sessions.map((session, index) => ({ studentId: student!.id, sessionId: session.id, status: index % 5 ? 'present' as const : 'late' as const, notes: `Session ${index + 1}: ${'Practised kata, stance and controlled partner work. '.repeat(3)}` })))
  mkdirSync('.cache/receipt-design', { recursive: true })
  const write = async (label: string, handler: any, event: any) => {
    const bytes = await handler(event)
    assert.ok(Buffer.isBuffer(bytes), `${label} returns PDF bytes`)
    assert.equal(bytes.subarray(0, 5).toString(), '%PDF-')
    assert.equal(event.headers['Content-Type'], 'application/pdf')
    assert.ok(bytes.includes(Buffer.from('/Subtype /Image')), `${label} includes the organization logo`)
    writeFileSync(`.cache/receipt-design/${label}.pdf`, bytes)
    console.log(`PASS: ${label} PDF (${bytes.length} bytes)`)
  }
  await write('payment-receipt', (await import('../server/api/payments/[id]/receipt.get')).default, http({ id: payment!.id }))
  await write('collection-receipt', (await import('../server/api/fee-collections/[id]/receipt.get')).default, http({ id: collection.id }))
  await write('refund-receipt', (await import('../server/api/refunds/[id]/receipt.get')).default, http({ id: refund!.id }))
  const { eventReceipt } = await import('../server/utils/event-receipt')
  await write('camp-receipt', eventReceipt, http({ id: camp!.id }, { transactionId: transaction!.id }))
  await write('booking-summary', eventReceipt, http({ id: camp!.id }, { bookingId: booking!.id }))
  await write('fee-statement', (await import('../server/api/students/[studentId]/fee-report.get')).default, http({ studentId: student!.id }))
  await write('attendance-report', (await import('../server/api/reports/attendance/student/[studentId].get')).default, http({ studentId: student!.id }))
  const progress = (await import('../server/api/students/[studentId]/progress-report.get')).default
  await write('progress-report', progress, http({ studentId: student!.id }))
  await write('achievement-report', (await import('../server/api/students/[studentId]/achievements/[id]/report.get')).default, http({ studentId: student!.id, id: achievement!.id }))
  await write('tournament-report', (await import('../server/api/reports/tournaments/[id].get')).default, http({ id: tournament!.id }))
  const [portalUser] = await db.insert(tables.users).values({ organizationId: organization!.id, name: 'Preview student', email: 'pdf-student@example.test', role: 'student', passwordHash: 'test-only' }).returning()
  activeUser = { ...portalUser, studentId: student!.id }
  await write('portal-camp-receipt', (event: any) => eventReceipt(event, true), http({ id: camp!.id }, { transactionId: transaction!.id }))
  await write('portal-progress-report', progress, http({ studentId: student!.id }))
  activeUser = { ...activeUser, studentId: student!.id + 1000 }
  await assert.rejects(progress(http({ studentId: student!.id })), /permission/)
  const unchanged = await db.query.payments.findFirst({ where: (table, { eq }) => eq(table.id, payment!.id) })
  assert.equal(unchanged!.amount, 240000, 'Rendering must not change payment amounts')
  console.log('PASS: all receipt/report routes, portal ownership and unchanged payment data')
} finally {
  try { unlinkSync(logo) } catch { /* The test may fail before creating its logo. */ }
  if (connection) await connection.end()
  if (created) { await admin`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = ${name} AND pid <> pg_backend_pid()`; await admin.unsafe(`DROP DATABASE "${name}"`) }
  await admin.end()
}
