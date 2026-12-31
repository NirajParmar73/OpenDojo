import { and, desc, eq, inArray, isNull } from 'drizzle-orm'
import { db, tables } from './database'
import { financeManagerRoles, isDojoWithinHierarchyNode } from './permissions'
import { isValidGradingTarget } from '../../shared/utils/grading-target'

type SyllabusDatabase = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0]

export type SyllabusScope = { scopeType: 'organization' | 'node' | 'dojo', scopeId: number | null, label?: string }

export async function getManageableSyllabusScopes(userId: number, organizationId: number): Promise<SyllabusScope[]> {
  const user = await db.query.users.findFirst({ where: and(eq(tables.users.id, userId), eq(tables.users.organizationId, organizationId)) })
  if (!user) return []
  if (['owner', 'admin'].includes(user.role)) return [{ scopeType: 'organization', scopeId: null, label: 'Entire organization' }]

  const assignments = await db.query.assignments.findMany({ where: eq(tables.assignments.userId, userId) })
  const management = assignments.filter(item => financeManagerRoles.includes(item.role))
  const nodes = await db.query.hierarchyNodes.findMany({ where: eq(tables.hierarchyNodes.organizationId, organizationId) })
  const dojos = await db.query.dojos.findMany({ where: eq(tables.dojos.organizationId, organizationId) })
  return management.map((assignment) => {
    const label = assignment.scopeType === 'node'
      ? nodes.find(node => node.id === assignment.scopeId)?.name || 'Assigned territory'
      : dojos.find(dojo => dojo.id === assignment.scopeId)?.name || 'Assigned dojo'
    return { scopeType: assignment.scopeType, scopeId: assignment.scopeId, label } as SyllabusScope
  }).filter((scope, index, all) => all.findIndex(item => item.scopeType === scope.scopeType && item.scopeId === scope.scopeId) === index)
}

export async function assertSyllabusScopeAccess(userId: number, organizationId: number, scopeType: SyllabusScope['scopeType'], scopeId: number | null) {
  const scopes = await getManageableSyllabusScopes(userId, organizationId)
  if (!scopes.some(scope => scope.scopeType === scopeType && scope.scopeId === scopeId)) {
    throw createError({ statusCode: 403, statusMessage: 'You cannot manage the syllabus for this scope' })
  }
}

export async function canAssessStudentSyllabus(userId: number, organizationId: number, dojoId: number | null) {
  const user = await db.query.users.findFirst({ where: and(eq(tables.users.id, userId), eq(tables.users.organizationId, organizationId)) })
  if (!user) return false
  if (['owner', 'admin'].includes(user.role)) return true
  if (!dojoId) return false
  const assignments = await db.query.assignments.findMany({ where: eq(tables.assignments.userId, userId) })
  for (const assignment of assignments.filter(item => financeManagerRoles.includes(item.role))) {
    if (assignment.scopeType === 'dojo' && assignment.scopeId === dojoId) return true
    if (assignment.scopeType === 'node' && await isDojoWithinHierarchyNode(organizationId, dojoId, assignment.scopeId)) return true
  }
  return false
}

export async function getNextBeltRank(studentId: number, organizationId: number, database: SyllabusDatabase = db, targetBeltRankId?: number) {
  const student = await database.query.students.findFirst({
    where: and(eq(tables.students.id, studentId), eq(tables.students.organizationId, organizationId)),
    with: { currentBeltRank: true },
  })
  if (!student) return { student: null, nextRank: null }
  const systems = await database.query.beltSystems.findMany({ where: eq(tables.beltSystems.organizationId, organizationId), with: { ranks: true } })
  // The registered target drives the student's grading syllabus until promotion
  // is awarded or participation is withdrawn. Merely selecting a target never
  // changes the student's awarded/current belt.
  const attempts = targetBeltRankId ? [] : await database.query.gradingExamAttempts.findMany({
    where: and(eq(tables.gradingExamAttempts.studentId, studentId), isNull(tables.gradingExamAttempts.gradingId), inArray(tables.gradingExamAttempts.attendanceStatus, ['registered', 'confirmed', 'appeared'])),
    with: { exam: true }, orderBy: [desc(tables.gradingExamAttempts.id)],
  })
  const selectedId = targetBeltRankId || attempts.find(attempt => attempt.exam.organizationId === organizationId && ['draft', 'open', 'completed'].includes(attempt.exam.status))?.targetBeltRankId
  const selected = systems.flatMap(system => system.ranks.map(rank => ({ ...rank, system }))).find(rank => rank.id === selectedId)
  if (selected && isValidGradingTarget(student, selected)) return { student, nextRank: selected }
  if (targetBeltRankId) throw createError({ statusCode: 400, statusMessage: 'Choose a higher target belt from this student\'s organization belt system' })
  const system = student.currentBeltRank
    ? systems.find(item => item.id === student.currentBeltRank?.systemId)
    : systems.find(item => item.programId === student.programId) || systems[0]
  const ranks = system?.ranks.slice().sort((left, right) => left.order - right.order) || []
  const currentIndex = ranks.findIndex(rank => rank.id === student.currentBeltRankId)
  return { student, nextRank: currentIndex >= 0 ? ranks[currentIndex + 1] || null : ranks[0] || null }
}

async function syllabusScopeScore(syllabus: typeof tables.syllabi.$inferSelect, organizationId: number, dojoId: number | null, database: SyllabusDatabase) {
  if (syllabus.scopeType === 'organization') return 1
  if (!dojoId || !syllabus.scopeId) return -1
  if (syllabus.scopeType === 'dojo') return syllabus.scopeId === dojoId ? 1000 : -1
  if (!await isDojoWithinHierarchyNode(organizationId, dojoId, syllabus.scopeId)) return -1
  const nodes = await database.query.hierarchyNodes.findMany({ where: eq(tables.hierarchyNodes.organizationId, organizationId) })
  const dojo = await database.query.dojos.findFirst({ where: eq(tables.dojos.id, dojoId) })
  const byId = new Map(nodes.map(node => [node.id, node]))
  let nodeId: number | null = dojo?.nodeId || null
  let distance = 0
  while (nodeId !== null) {
    if (nodeId === syllabus.scopeId) return 500 - distance
    nodeId = byId.get(nodeId)?.parentId ?? null
    distance++
  }
  return -1
}

export async function resolvePublishedSyllabusVersion(organizationId: number, targetBeltRankId: number, dojoId: number | null, database: SyllabusDatabase = db) {
  const candidates = await database.query.syllabi.findMany({
    where: and(eq(tables.syllabi.organizationId, organizationId), eq(tables.syllabi.targetBeltRankId, targetBeltRankId)),
  })
  const scored = await Promise.all(candidates.map(async syllabus => ({ syllabus, score: await syllabusScopeScore(syllabus, organizationId, dojoId, database) })))
  for (const candidate of scored.filter(item => item.score >= 0).sort((a, b) => b.score - a.score)) {
    const version = await database.query.syllabusVersions.findFirst({
      where: and(eq(tables.syllabusVersions.syllabusId, candidate.syllabus.id), eq(tables.syllabusVersions.status, 'published')),
      orderBy: [desc(tables.syllabusVersions.version)],
    })
    if (version) return version
  }
  return null
}

export async function getVersionSections(versionId: number, database: SyllabusDatabase = db) {
  const versions: Array<typeof tables.syllabusVersions.$inferSelect> = []
  const seen = new Set<number>()
  let currentId: number | null = versionId
  while (currentId && !seen.has(currentId)) {
    seen.add(currentId)
    const version: typeof tables.syllabusVersions.$inferSelect | undefined = await database.query.syllabusVersions.findFirst({ where: eq(tables.syllabusVersions.id, currentId) })
    if (!version) break
    versions.unshift(version)
    currentId = version.parentVersionId
  }
  if (!versions.length) return []
  const sections = await database.query.syllabusSections.findMany({
    where: inArray(tables.syllabusSections.versionId, versions.map(version => version.id)),
    with: { items: true },
  })
  const versionOrder = new Map(versions.map((version, index) => [version.id, index]))
  return sections
    .sort((left, right) => (versionOrder.get(left.versionId)! - versionOrder.get(right.versionId)!) || left.order - right.order)
    .map(section => ({ ...section, items: section.items.slice().sort((left, right) => left.order - right.order) }))
}

type VersionSections = Awaited<ReturnType<typeof getVersionSections>>

function normalizedSyllabusLabel(value: string) {
  return value.trim().toLocaleLowerCase().replace(/\s+/g, ' ')
}

/** Merge cumulative sections with the same name for display while retaining
 * every underlying item id for assessment and migration. */
export function mergeSyllabusSections(sections: VersionSections, activeVersionId: number) {
  const merged: Array<VersionSections[number] & {
    inherited: boolean
    sourceSectionIds: number[]
    items: Array<VersionSections[number]['items'][number] & { inherited: boolean }>
  }> = []
  const byName = new Map<string, typeof merged[number]>()

  for (const section of sections) {
    const key = normalizedSyllabusLabel(section.name)
    const inherited = section.versionId !== activeVersionId
    const items = section.items.map(item => ({ ...item, inherited }))
    const existing = byName.get(key)
    if (existing) {
      existing.sourceSectionIds.push(section.id)
      existing.items.push(...items)
      existing.inherited = existing.inherited && inherited
      if (!existing.description && section.description) existing.description = section.description
      continue
    }
    const displaySection = { ...section, inherited, sourceSectionIds: [section.id], items }
    byName.set(key, displaySection)
    merged.push(displaySection)
  }
  return merged
}

function syllabusItemMigrationKeys(sections: VersionSections) {
  const keys = new Map<number, string>()
  const sectionOccurrences = new Map<string, number>()
  for (const section of sections) {
    const sectionName = normalizedSyllabusLabel(section.name)
    const sectionOccurrence = (sectionOccurrences.get(sectionName) || 0) + 1
    sectionOccurrences.set(sectionName, sectionOccurrence)
    const itemOccurrences = new Map<string, number>()
    for (const item of section.items) {
      const itemName = normalizedSyllabusLabel(item.name)
      const itemOccurrence = (itemOccurrences.get(itemName) || 0) + 1
      itemOccurrences.set(itemName, itemOccurrence)
      keys.set(item.id, `${sectionName}:${sectionOccurrence}/${itemName}:${itemOccurrence}`)
    }
  }
  return keys
}

export async function getStudentSyllabusProgress(studentId: number, organizationId: number, database: SyllabusDatabase = db, targetBeltRankId?: number) {
  const { student, nextRank } = await getNextBeltRank(studentId, organizationId, database, targetBeltRankId)
  if (!student) return null
  if (!nextRank) return { student, targetRank: null, version: null, assignment: null, sections: [], ready: false, completed: 0, total: 0, reason: 'Highest configured rank reached' }

  let assignment = await database.query.studentSyllabusAssignments.findFirst({
    where: and(eq(tables.studentSyllabusAssignments.studentId, studentId), eq(tables.studentSyllabusAssignments.targetBeltRankId, nextRank.id)),
  })
  const latestVersion = await resolvePublishedSyllabusVersion(organizationId, nextRank.id, student.dojoId, database)
  let assessments = assignment
    ? await database.query.studentSyllabusAssessments.findMany({ where: eq(tables.studentSyllabusAssessments.assignmentId, assignment.id) })
    : []
  let version = assignment
    ? await database.query.syllabusVersions.findFirst({ where: eq(tables.syllabusVersions.id, assignment.versionId) })
    : latestVersion

  // A student with no recorded assessment has no progress to preserve, so a
  // newly published syllabus can safely replace the stale assignment.
  if (assignment && latestVersion && assignment.versionId !== latestVersion.id && assessments.length === 0) {
    await database.update(tables.studentSyllabusAssignments).set({ versionId: latestVersion.id, status: 'in_progress', completedAt: null }).where(eq(tables.studentSyllabusAssignments.id, assignment.id))
    assignment = { ...assignment, versionId: latestVersion.id, status: 'in_progress', completedAt: null }
    version = latestVersion
    assessments = []
  }
  if (!version) return { student, targetRank: nextRank, version: null, assignment: null, sections: [], ready: false, completed: 0, total: 0, reason: 'No published syllabus for the next rank' }

  const sections = await getVersionSections(version.id, database)
  const items = sections.flatMap(section => section.items)
  const assessmentByItem = new Map(assessments.map(item => [item.itemId, item]))
  const enrichedSections = mergeSyllabusSections(sections, version.id).map(section => ({
    ...section,
    items: section.items.map(item => ({ ...item, assessment: assessmentByItem.get(item.id) || null })),
  }))
  const required = items.filter(item => item.required)
  const completed = required.filter(item => assessmentByItem.get(item.id)?.status === 'ready').length
  const ready = required.length > 0 && completed === required.length
  if (assignment && assignment.status !== (ready ? 'eligible' : 'in_progress')) {
    await database.update(tables.studentSyllabusAssignments).set({ status: ready ? 'eligible' : 'in_progress', ...(!ready ? { completedAt: null } : {}) }).where(eq(tables.studentSyllabusAssignments.id, assignment.id))
    assignment = { ...assignment, status: ready ? 'eligible' : 'in_progress', completedAt: ready ? assignment.completedAt : null }
  }
  const migration = assignment && latestVersion && assignment.versionId !== latestVersion.id
    ? { available: true, assessmentCount: assessments.length, fromVersion: version.version, toVersion: latestVersion.version }
    : { available: false, assessmentCount: 0, fromVersion: version.version, toVersion: version.version }
  return { student, targetRank: nextRank, version, assignment, sections: enrichedSections, migration, ready, completed, total: required.length, reason: required.length ? null : 'The published syllabus has no required items' }
}

export async function migrateStudentSyllabusToLatest(studentId: number, organizationId: number) {
  const { student, nextRank } = await getNextBeltRank(studentId, organizationId)
  if (!student || !nextRank) throw createError({ statusCode: 404, statusMessage: 'Student syllabus not found' })
  const assignment = await db.query.studentSyllabusAssignments.findFirst({
    where: and(eq(tables.studentSyllabusAssignments.studentId, studentId), eq(tables.studentSyllabusAssignments.targetBeltRankId, nextRank.id)),
  })
  if (!assignment) throw createError({ statusCode: 409, statusMessage: 'This student has not started the current syllabus' })
  const latestVersion = await resolvePublishedSyllabusVersion(organizationId, nextRank.id, student.dojoId)
  if (!latestVersion) throw createError({ statusCode: 409, statusMessage: 'No published syllabus is available for the next rank' })
  if (assignment.versionId === latestVersion.id) return { changed: false, preserved: 0, reassessmentRequired: 0, progress: await getStudentSyllabusProgress(studentId, organizationId) }

  const [oldSections, newSections, assessments] = await Promise.all([
    getVersionSections(assignment.versionId),
    getVersionSections(latestVersion.id),
    db.query.studentSyllabusAssessments.findMany({ where: eq(tables.studentSyllabusAssessments.assignmentId, assignment.id) }),
  ])
  const oldKeys = syllabusItemMigrationKeys(oldSections)
  const newKeys = syllabusItemMigrationKeys(newSections)
  const newItemByKey = new Map([...newKeys.entries()].map(([itemId, key]) => [key, itemId]))
  const preserved = assessments.flatMap((assessment) => {
    const key = oldKeys.get(assessment.itemId)
    const itemId = key ? newItemByKey.get(key) : undefined
    return itemId ? [{ ...assessment, itemId }] : []
  })

  await db.transaction(async (tx) => {
    await tx.delete(tables.studentSyllabusAssessments).where(eq(tables.studentSyllabusAssessments.assignmentId, assignment.id))
    await tx.update(tables.studentSyllabusAssignments).set({ versionId: latestVersion.id, status: 'in_progress', completedAt: null }).where(eq(tables.studentSyllabusAssignments.id, assignment.id))
    if (preserved.length) {
      await tx.insert(tables.studentSyllabusAssessments).values(preserved.map(assessment => ({
        assignmentId: assignment.id,
        itemId: assessment.itemId,
        status: assessment.status,
        notes: assessment.notes,
        assessedBy: assessment.assessedBy,
        assessedAt: assessment.assessedAt,
      })))
    }
  })

  return {
    changed: true,
    preserved: preserved.length,
    reassessmentRequired: assessments.length - preserved.length,
    progress: await getStudentSyllabusProgress(studentId, organizationId),
  }
}

export async function ensureStudentSyllabusAssignment(studentId: number, organizationId: number) {
  const progress = await getStudentSyllabusProgress(studentId, organizationId)
  if (!progress?.targetRank || !progress.version) throw createError({ statusCode: 409, statusMessage: progress?.reason || 'No syllabus is available' })
  if (progress.assignment) return { progress, assignment: progress.assignment }
  const [assignment] = await db.insert(tables.studentSyllabusAssignments).values({
    studentId,
    versionId: progress.version.id,
    targetBeltRankId: progress.targetRank.id,
  }).returning()
  if (!assignment) throw createError({ statusCode: 500, statusMessage: 'Could not start syllabus progress' })
  return { progress, assignment }
}
