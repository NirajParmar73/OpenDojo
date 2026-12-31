import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import postgres from 'postgres'
import { drizzle } from 'drizzle-orm/postgres-js'
import { eq } from 'drizzle-orm'
import * as tables from '../database/schema'
import { assertDatabaseEnvironment } from '../../shared/utils/app-environment'
import { defaultEventFormSettings } from '../../shared/types/events'

if (process.env.OPENDOJO_ENV !== 'demo') throw new Error('Dummy data can only be seeded in demo mode.')
assertDatabaseEnvironment(process.env.DATABASE_URL || '', 'demo')
const connection = postgres(process.env.DATABASE_URL!, { max: 1 })
const database = drizzle(connection, { schema: tables })
const credentials = '\nOwner: owner@demo.example.test / OpenDojoDemo123!\nBranch admin: branch@demo.example.test / OpenDojoDemo123!\nStudent portal: demo.student / OpenDojoDemo123!'
try {
  const existing = await database.query.organizations.findFirst({ where: eq(tables.organizations.slug, 'local-demo') })
  if (existing) {
    console.log('Demo data already exists; your local edits were retained.' + credentials)
  } else {
    const require = createRequire(import.meta.resolve('nuxt-auth-utils'))
    const { Scrypt } = await import(pathToFileURL(require.resolve('@adonisjs/hash/drivers/scrypt')).href)
    const passwordHash = await new Scrypt({}).make('OpenDojoDemo123!')
    // Staff and event services use the same database; provide Nuxt's error helper.
    Object.assign(globalThis, { createError: (input: { statusCode: number, statusMessage: string }) => Object.assign(new Error(input.statusMessage), input) })
    const now = new Date()
    const date = (days: number) => new Date(now.getTime() + days * 86400000).toISOString().slice(0, 10)
    await database.transaction(async tx => {
      // Core seed is atomic. The following event examples use the real services.
      const [organization] = await tx.insert(tables.organizations).values({ name: 'OpenDojo Local Demo', slug: 'local-demo', currency: 'INR', subscriptionPlan: 'business', subscriptionStatus: 'active', autoGrantStudentPortalAccess: false }).returning()
      const [level] = await tx.insert(tables.hierarchyLevels).values({ organizationId: organization!.id, name: 'Demo region', order: 1 }).returning()
      const [node] = await tx.insert(tables.hierarchyNodes).values({ organizationId: organization!.id, levelId: level!.id, name: 'Demo region' }).returning()
      const dojos = await tx.insert(tables.dojos).values(['Demo Central Dojo', 'Demo Riverside Dojo'].map(name => ({ organizationId: organization!.id, nodeId: node!.id, name, city: 'Pune', stateProvince: 'Maharashtra', country: 'India' }))).returning()
      const users = await tx.insert(tables.users).values([{ name: 'Demo Owner', email: 'owner@demo.example.test', role: 'owner' }, { name: 'Demo Branch Admin', email: 'branch@demo.example.test', role: 'dojo_head' }].map(user => ({ ...user, organizationId: organization!.id, passwordHash, emailVerifiedAt: now }))).returning()
      await tx.insert(tables.assignments).values({ userId: users[1]!.id, scopeType: 'dojo', scopeId: dojos[0]!.id, role: 'dojo_head' })
      const [system] = await tx.insert(tables.beltSystems).values({ organizationId: organization!.id, name: 'Demo karate grades' }).returning()
      const [belt] = await tx.insert(tables.beltRanks).values({ systemId: system!.id, name: 'Yellow belt', level: 'Beginner', order: 1, type: 'kyu', color: '#eab308' }).returning()
      const students = await tx.insert(tables.students).values(['Aarav', 'Diya', 'Kabir', 'Meera', 'Rohan', 'Sara', 'Vivaan', 'Tara'].map((name, index) => ({ organizationId: organization!.id, dojoId: dojos[index < 4 ? 0 : 1]!.id, firstName: name, lastName: 'Demo', membershipNumber: `DEMO-${index + 1}`, dateOfBirth: new Date('2012-04-10T00:00:00Z'), currentBeltRankId: belt!.id, phone: '9000000000', emergencyContact: 'Demo Guardian', emergencyPhone: '9000000000' }))).returning()
      await tx.insert(tables.studentPortalAccounts).values({ studentId: students[0]!.id, username: 'demo.student', passwordHash, mustChangePassword: false })
      const [plan] = await tx.insert(tables.feePlans).values({ organizationId: organization!.id, name: 'Demo monthly tuition', amount: 150000, frequency: 'monthly' }).returning()
      for (let index = 0; index < students.length; index++) {
        const student = students[index]!
        const [assignment] = await tx.insert(tables.studentFeeAssignments).values({ studentId: student.id, feePlanId: plan!.id, startDate: new Date(now.getFullYear(), now.getMonth(), 1) }).returning()
        if (index < 3) await tx.insert(tables.payments).values({ studentId: student.id, assignmentId: assignment!.id, amount: index === 2 ? 50000 : 150000, tuitionAmount: index === 2 ? 50000 : 150000, receiptNumber: `RCP-DEMO-${index + 1}`, paymentDate: now, billingPeriod: date(0).slice(0, 7), method: 'cash', notes: 'Local demo tuition payment' })
      }
    })
    console.log('Created dummy organization, two dojos, eight students and tuition examples.' + credentials)
  }
  // Can resume event seeding if setup was interrupted after the core seed.
  const organization = (await database.query.organizations.findFirst({ where: eq(tables.organizations.slug, 'local-demo') }))!
  const owner = (await database.query.users.findFirst({ where: eq(tables.users.email, 'owner@demo.example.test') }))!
  const camp = await database.query.campEvents.findFirst({ where: eq(tables.campEvents.organizationId, organization.id) })
  if (!camp) {
    Object.assign(globalThis, { createError: (input: { statusCode: number, statusMessage: string }) => Object.assign(new Error(input.statusMessage), input) })
    const services = await import('../utils/events')
    const publicService = await import('../utils/public-event-registration')
    const forms = await import('../utils/event-registration-forms')
    const actor = { organizationId: organization.id, userId: owner.id, studentId: null, student: null, dojoIds: null, portal: false, manager: true, managedDojoIds: null, nodeIds: [], nodes: [], locations: [], label: 'Demo owner' }
    const date = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10)
    const event = (await services.saveEvent(actor, { name: 'Demo Open Karate Camp', description: 'Try organization students, outside invite links, approvals, instalments, refunds and supplier bills here.', venue: 'Demo Training Centre, Pune', startDate: date(60), endDate: date(62), registrationDeadline: date(50), status: 'open', registrationMode: 'public', capacity: 100, transportProvided: false, prices: { student: 300000, parent: 150000, transportOut: 0, transportReturn: 0, accommodation: 50000, taxBps: 0 }, confirmationRule: 'deposit', deposit: 100000, terms: 'Dummy camp participation terms. Contact the demo organizer to cancel. No real payments.', fixedBudget: 500000, overheadBudget: 50000, formSettings: { ...defaultEventFormSettings, requirePhoto: false, requirePhysicalCopy: false } }))!
    await forms.saveRegistrationForm(actor, event.id, { action: 'create', form: { name: 'Residential package', audience: 'Outstation participants', studentFee: 450000, companionFee: 250000, taxBps: 0, includesTraining: true, includesMeals: true, includesAccommodation: true, includesTransportOut: false, includesTransportReturn: false } })
    const students = await database.query.students.findMany({ where: eq(tables.students.organizationId, organization.id), orderBy: tables.students.id })
    for (let index = 0; index < 4; index++) {
      const booking = (await services.createEventBooking(actor, event.id, { studentId: students[index]!.id, requestKey: randomUUID(), attendees: [{ type: 'student', name: '' }], contactName: 'Demo Guardian', contactPhone: '9000000000', consent: { name: 'Demo Guardian', phone: '9000000000', accepted: true }, waitlist: index === 3 }))!
      if (index < 2) await services.addEventTransaction(actor, event.id, { requestKey: randomUUID(), kind: 'payment', bookingId: booking.id, amount: index === 0 ? 300000 : 100000, method: 'cash', occurredOn: date(0), description: 'Dummy camp fee payment' })
    }
    const link = await services.setPublicEventRegistration(actor, event.id, { action: 'enable' })
    for (let index = 0; index < 3; index++) {
      await publicService.submitPublicEventRegistration({ context: {} } as any, link.token!, { requestKey: randomUUID(), sourceType: 'external', sourceDojoName: 'Demo Outside Academy', sourceCity: 'Mumbai', sourceState: 'Maharashtra', sourceCountry: 'India', instructorName: 'Demo Outside Coach', dateOfBirth: '2011-05-06', attendees: [{ type: 'student', name: `Outside Participant ${index + 1}`, dateOfBirth: '2011-05-06' }], contactName: 'Demo Outside Parent', contactPhone: '9000000000', consent: { name: 'Demo Outside Parent', phone: '9000000000', accepted: true } })
    }
    const requests = (await services.getEventDetail(actor, event.id)).registrationRequests
    await services.reviewEventRegistration(actor, event.id, requests[0]!.id, { action: 'approve' })
    const cost = (await services.addEventCost(actor, event.id, { requestKey: randomUUID(), supplier: 'Demo Catering', description: 'Camp meals', category: 'direct', amount: 200000, tax: 0, status: 'committed', dueDate: date(30) }))!
    await services.addEventTransaction(actor, event.id, { requestKey: randomUUID(), kind: 'cost_payment', costId: cost.id, amount: 50000, method: 'cash', occurredOn: date(0), description: 'Dummy catering deposit' })
    await services.addEventTransaction(actor, event.id, { requestKey: randomUUID(), kind: 'income', amount: 50000, method: 'cash', occurredOn: date(0), description: 'Dummy sponsorship' })
    console.log(`Camp ready: http://localhost:3100/events/${event.id}`)
    console.log(`Outside registration: http://localhost:3100/event-registration/${link.token}`)
  }
} finally { await connection.end() }
