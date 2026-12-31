// bun run tests/grading-target.integration.ts
// Creates and removes a disposable local database; never migrates the app DB.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import postgres from 'postgres'
import { drizzle } from 'drizzle-orm/postgres-js'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import { and, eq } from 'drizzle-orm'

const original = new URL(process.env.DATABASE_URL || '')
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(original.hostname))
const name = `opendojo_grading_test_${randomUUID().replaceAll('-', '')}`
assert.match(name, /^opendojo_grading_test_[a-f0-9]{32}$/)
const admin = postgres(original.toString(), { max: 1, onnotice: () => {} })
let created = false
let connection: ReturnType<typeof postgres> | undefined
try {
  await admin.unsafe(`CREATE DATABASE "${name}"`); created = true
  const url = new URL(original); url.pathname = `/${name}`; process.env.DATABASE_URL = url.toString()
  connection = postgres(url.toString(), { max: 1, onnotice: () => {} })
  await migrate(drizzle(connection), { migrationsFolder: 'server/database/drizzle-postgres' })
  let activeUser: any
  Object.assign(globalThis, {
    createError: (input: { statusCode: number, statusMessage: string }) => Object.assign(new Error(input.statusMessage), input),
    defineEventHandler: (handler: unknown) => handler,
    getUserSession: async () => ({ user: activeUser }),
    getRouterParam: (event: any, key: string) => event.params[key],
    readValidatedBody: async (event: any, parse: (body: unknown) => unknown) => parse(event.body),
  })
  const { db, tables } = await import('../server/utils/database')
  const { getStudentSyllabusProgress } = await import('../server/utils/syllabus')
  const { getGradingEligibility } = await import('../server/utils/grading-eligibility')
  const create = (await import('../server/api/grading-exams/[id]/attempts.post')).default
  const patch = (await import('../server/api/grading-exams/[id]/attempts/[attemptId].patch')).default
  const award = (await import('../server/api/grading-exams/[id]/attempts/[attemptId]/award.post')).default
  const [org, foreignOrg] = await db.insert(tables.organizations).values([{ name: 'Grading test organization', slug: name }, { name: 'Foreign grading organization', slug: `${name}-foreign` }]).returning()
  const [level] = await db.insert(tables.hierarchyLevels).values({ organizationId: org!.id, name: 'Region', order: 1 }).returning()
  const nodes = await db.insert(tables.hierarchyNodes).values(['First branch', 'Other branch'].map(name => ({ organizationId: org!.id, levelId: level!.id, name }))).returning()
  const dojos = await db.insert(tables.dojos).values(nodes.map(node => ({ organizationId: org!.id, nodeId: node.id, name: node.name }))).returning()
  const users = await db.insert(tables.users).values(['owner', 'dojo_head', 'instructor', 'dojo_head'].map((role, i) => ({ organizationId: org!.id, name: role, role: role as 'owner', email: `${i}@grading.example.test`, passwordHash: 'test-only' }))).returning()
  await db.insert(tables.assignments).values(users.slice(1).map((user, i) => ({ userId: user.id, role: i === 1 ? 'instructor' as const : 'dojo_head' as const, scopeType: 'dojo' as const, scopeId: dojos[i === 2 ? 1 : 0]!.id })))
  activeUser = users[0]
  const [system] = await db.insert(tables.beltSystems).values({ organizationId: org!.id, name: 'Organization belts' }).returning()
  const ranks = await db.insert(tables.beltRanks).values(['White', 'Yellow', 'Orange', 'Green'].map((name, i) => ({ systemId: system!.id, name, level: 'kyu', type: 'kyu' as const, order: i + 1 }))).returning()
  const [wrongSystem, foreignSystem] = await db.insert(tables.beltSystems).values([{ organizationId: org!.id, name: 'Different discipline' }, { organizationId: foreignOrg!.id, name: 'Foreign belts' }]).returning()
  const invalidRanks = await db.insert(tables.beltRanks).values([wrongSystem, foreignSystem].map(system => ({ systemId: system!.id, name: 'Invalid target', level: 'kyu', type: 'kyu' as const, order: 5 }))).returning()
  const students = await db.insert(tables.students).values(['Main', 'Permission', 'No attendance', 'Concurrent', 'Browser'].map(firstName => ({ organizationId: org!.id, dojoId: dojos[0]!.id, firstName, lastName: 'Player', currentBeltRankId: ranks[0]!.id }))).returning()
  const sessions = await db.insert(tables.classSessions).values(Array.from({ length: 4 }, (_, i) => ({ dojoId: dojos[0]!.id, instructorId: users[0]!.id, date: new Date(Date.now() - (i + 1) * 86400000), startTime: '17:00', endTime: '18:00' }))).returning()
  await db.insert(tables.attendance).values(students.filter(student => student.firstName !== 'No attendance').flatMap(student => sessions.map(session => ({ studentId: student.id, sessionId: session.id, status: 'present' as const }))))
  const exam = (await db.insert(tables.gradingExams).values({ organizationId: org!.id, dojoId: dojos[0]!.id, name: 'Admin-selected grading', scheduledAt: new Date('2099-12-01'), status: 'open' }).returning())[0]!
  const syllabi = await db.insert(tables.syllabi).values([1, 2].map(index => ({ organizationId: org!.id, beltSystemId: system!.id, targetBeltRankId: ranks[index]!.id, scopeType: 'organization' as const, title: `${ranks[index]!.name} syllabus` }))).returning()
  const [yellowVersion] = await db.insert(tables.syllabusVersions).values({ syllabusId: syllabi[0]!.id, version: 1, status: 'published' }).returning()
  const [orangeVersion] = await db.insert(tables.syllabusVersions).values({ syllabusId: syllabi[1]!.id, version: 1, status: 'published', parentVersionId: yellowVersion!.id }).returning()
  const sections = await db.insert(tables.syllabusSections).values([yellowVersion, orangeVersion].map(version => ({ versionId: version!.id, name: 'Techniques' }))).returning()
  const items = await db.insert(tables.syllabusItems).values([
    { sectionId: sections[0]!.id, name: 'Earlier belt basics', required: true }, { sectionId: sections[0]!.id, name: 'Earlier belt kata', required: true },
    { sectionId: sections[1]!.id, name: 'Orange belt kata', required: true }, { sectionId: sections[1]!.id, name: 'Optional practice', required: false },
  ]).returning()
  const [pinned] = await db.insert(tables.studentSyllabusAssignments).values({ studentId: students[0]!.id, targetBeltRankId: ranks[2]!.id, versionId: orangeVersion!.id }).returning()
  const assessedAt = new Date('2026-01-01')
  await db.insert(tables.studentSyllabusAssessments).values([{ assignmentId: pinned!.id, itemId: items[0]!.id, status: 'ready', notes: 'Keep this original assessment', assessedBy: users[0]!.id, assessedAt }, { assignmentId: pinned!.id, itemId: items[2]!.id, status: 'not_ready', notes: 'Preserve previous coaching notes', assessedBy: users[0]!.id }])
  const http = (studentId: number, target = ranks[2]!.id, completeSyllabus = true) => ({ context: {}, params: { id: exam.id }, body: { studentId, targetBeltRankId: target, feeAmount: 5000, completeSyllabus } }) as any
  assert.equal((await getStudentSyllabusProgress(students[0]!.id, org!.id))!.targetRank!.id, ranks[1]!.id)
  await assert.rejects(create(http(students[1]!.id, ranks[2]!.id, false)), /Complete syllabus/)
  for (const target of [ranks[0]!.id, ...invalidRanks.map(rank => rank.id)]) await assert.rejects(create(http(students[1]!.id, target)), /higher target belt/)
  await assert.rejects(create(http(students[1]!.id, ranks[3]!.id)), /published syllabus/)
  await assert.rejects(create(http(students[2]!.id)), /attendance/)
  for (const user of [users[2], users[3]]) { activeUser = user; await assert.rejects(create(http(students[1]!.id)), (error: any) => error.statusCode === 403) }
  assert.equal((await db.select().from(tables.gradingExamAttempts)).length, 0)
  assert.equal((await db.select().from(tables.studentSyllabusAssignments)).length, 1, 'Failed and unauthorized selections leave no completion records')
  activeUser = users[1]
  const attempt = await create(http(students[0]!.id))
  const progress = (await getStudentSyllabusProgress(students[0]!.id, org!.id))!
  assert.equal(progress.targetRank!.id, ranks[2]!.id, 'Registered selection drives the profile and portal syllabus')
  assert.equal(progress.ready, true)
  assert.equal(progress.completed, 3)
  assert.equal(progress.sections.flatMap(section => section.items).filter(item => item.assessment?.status === 'ready').length, 4)
  assert.equal(progress.sections[0]!.items[0]!.assessment!.notes, 'Keep this original assessment')
  assert.equal(progress.sections[0]!.items[0]!.assessment!.assessedAt.getTime(), assessedAt.getTime())
  assert.equal(progress.sections.flatMap(section => section.items).find(item => item.id === items[2]!.id)!.assessment!.notes, 'Preserve previous coaching notes')
  assert.equal((await db.query.students.findFirst({ where: eq(tables.students.id, students[0]!.id) }))!.currentBeltRankId, ranks[0]!.id)
  const change = (body: unknown) => patch({ params: { id: exam.id, attemptId: attempt.id }, body } as any)
  await change({ targetBeltRankId: ranks[1]!.id, completeSyllabus: true })
  assert.equal((await getStudentSyllabusProgress(students[0]!.id, org!.id))!.targetRank!.id, ranks[1]!.id)
  await change({ targetBeltRankId: ranks[2]!.id, completeSyllabus: true })
  await assert.rejects(change({ targetBeltRankId: ranks[3]!.id, completeSyllabus: true }), /published syllabus/)
  assert.equal((await getStudentSyllabusProgress(students[0]!.id, org!.id))!.targetRank!.id, ranks[2]!.id, 'Failed retarget keeps the original target')
  activeUser = users[2]
  await assert.rejects(change({ targetBeltRankId: ranks[1]!.id, completeSyllabus: true }), (error: any) => error.statusCode === 403)
  activeUser = users[0]
  const concurrent = await Promise.allSettled([create(http(students[3]!.id)), create(http(students[3]!.id))])
  assert.equal(concurrent.filter(result => result.status === 'fulfilled').length, 1)
  const awardedHttp = { params: { id: exam.id, attemptId: attempt.id } } as any
  await assert.rejects(award(awardedHttp), /appeared/)
  await change({ attendanceStatus: 'appeared' }); await change({ result: 'passed' }); await change({ paymentStatus: 'waived', waiverReason: 'Organization waiver' })
  const awarded = await Promise.all([award(awardedHttp), award(awardedHttp)])
  assert.equal(awarded[0].gradingId, awarded[1].gradingId)
  assert.equal((await db.select().from(tables.studentGradings)).length, 1)
  assert.equal((await db.query.students.findFirst({ where: eq(tables.students.id, students[0]!.id) }))!.currentBeltRankId, ranks[2]!.id)
  assert.equal((await getStudentSyllabusProgress(students[0]!.id, org!.id))!.targetRank!.id, ranks[3]!.id)
  assert.equal((await db.query.studentSyllabusAssignments.findFirst({ where: eq(tables.studentSyllabusAssignments.id, pinned!.id) }))!.status, 'completed')
  await assert.rejects(change({ targetBeltRankId: ranks[3]!.id, completeSyllabus: true }), /awarded or resulted/)
  const audit = await db.query.auditLogs.findMany({ where: and(eq(tables.auditLogs.organizationId, org!.id), eq(tables.auditLogs.action, 'student.syllabus_completed_for_grading')) })
  assert.ok(audit.some(row => row.actorUserId === users[1]!.id && JSON.parse(row.details!).targetBeltRankId === ranks[2]!.id))
  const eligibility = await getGradingEligibility(users[0]!.id, org!.id)
  assert.equal(eligibility.candidates.find(candidate => candidate.studentId === students[3]!.id)!.nextRankId, ranks[2]!.id)
  console.log('PASS: selected higher belt, cumulative and optional syllabus completion, preserved notes and assessor, branch authorization, invalid ranks, unpublished syllabus and attendance rollback, atomic retargeting, concurrent assignment, award idempotency and next-belt transition')
  if (process.env.GRADING_HTTP_TEST === '1') {
    const { checkGradingHttp } = await import('./grading-target-http')
    await checkGradingHttp(url.toString(), { owner: users[0]!, student: students[4]!, exam, orangeId: ranks[2]!.id, orgId: org!.id })
  }
} finally {
  await connection?.end()
  if (created) await admin.unsafe(`DROP DATABASE "${name}" WITH (FORCE)`)
  await admin.end()
}
