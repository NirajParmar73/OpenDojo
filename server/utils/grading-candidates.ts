import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { db, tables } from './database'
import { isDojoAccessible } from './permissions'
import { canAssessStudentSyllabus, getStudentSyllabusProgress } from './syllabus'

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
type Actor = { id: number, organizationId: number }
export const gradingCandidateSchema = z.object({ studentId: z.number().int().positive(), targetBeltRankId: z.number().int().positive(), feeAmount: z.number().int().nonnegative(), completeSyllabus: z.boolean().default(false) })

// Caller holds the student lock. Assessment and registration share a transaction
// so a failed assignment cannot leave a completed syllabus behind.
export async function prepareGradingSyllabus(tx: Tx, actor: Actor, studentId: number, targetBeltRankId: number, completeSyllabus: boolean, examId: number) {
  const current = await getStudentSyllabusProgress(studentId, actor.organizationId, tx)
  if (!completeSyllabus && current?.targetRank?.id !== targetBeltRankId) throw createError({ statusCode: 409, statusMessage: 'Select Complete syllabus to confirm a different target belt' })
  const progress = await getStudentSyllabusProgress(studentId, actor.organizationId, tx, targetBeltRankId)
  if (!progress?.version || !progress.total) throw createError({ statusCode: 409, statusMessage: progress?.reason || 'Publish a syllabus with required items for the selected target belt first' })
  if (!completeSyllabus) {
    if (!progress.ready) throw createError({ statusCode: 409, statusMessage: progress.reason || `${progress.completed}/${progress.total} required syllabus items are ready` })
    return
  }
  if (!await canAssessStudentSyllabus(actor.id, actor.organizationId, progress.student.dojoId)) throw createError({ statusCode: 403, statusMessage: 'Only an administrator for this student can complete their grading syllabus' })
  const assignment = progress.assignment || (await tx.insert(tables.studentSyllabusAssignments).values({ studentId, versionId: progress.version.id, targetBeltRankId }).returning())[0]!
  const changed = progress.sections.flatMap(section => section.items).filter(item => item.assessment?.status !== 'ready')
  const now = new Date()
  for (const item of changed) {
    await tx.insert(tables.studentSyllabusAssessments).values({ assignmentId: assignment.id, itemId: item.id, status: 'ready', notes: item.assessment?.notes || 'Administrator confirmed completion when selecting the grading target.', assessedBy: actor.id, assessedAt: now }).onConflictDoUpdate({
      target: [tables.studentSyllabusAssessments.assignmentId, tables.studentSyllabusAssessments.itemId],
      set: { status: 'ready', assessedBy: actor.id, assessedAt: now, updatedAt: now },
    })
  }
  await tx.update(tables.studentSyllabusAssignments).set({ status: 'eligible', completedAt: assignment.completedAt || now }).where(eq(tables.studentSyllabusAssignments.id, assignment.id))
  await tx.insert(tables.auditLogs).values({ organizationId: actor.organizationId, actorUserId: actor.id, action: 'student.syllabus_completed_for_grading', entityType: 'student', entityId: studentId, targetLabel: `${progress.student.firstName} ${progress.student.lastName}`, scopeType: 'dojo', scopeId: progress.student.dojoId, details: JSON.stringify({ examId, targetBeltRankId, targetBelt: progress.targetRank.name, versionId: progress.version.id, assignmentId: assignment.id, completedItems: changed.map(item => ({ itemId: item.id, previousStatus: item.assessment?.status || null })), inheritedItemsIncluded: true }) })
}

export async function assignGradingCandidate(actor: Actor, examId: number, input: unknown) {
  const body = gradingCandidateSchema.parse(input)
  return db.transaction(async tx => {
    const [student] = await tx.select().from(tables.students).where(and(eq(tables.students.id, body.studentId), eq(tables.students.organizationId, actor.organizationId))).for('update')
    const exam = await tx.query.gradingExams.findFirst({ where: and(eq(tables.gradingExams.id, examId), eq(tables.gradingExams.organizationId, actor.organizationId)) })
    if (!student || !exam || !await isDojoAccessible(actor.id, actor.organizationId, exam.dojoId)) throw createError({ statusCode: 403, statusMessage: 'Access denied' })
    if (student.status !== 'active' || student.dojoId !== exam.dojoId) throw createError({ statusCode: 400, statusMessage: 'Choose an active student from this exam dojo' })
    if (!['draft', 'open'].includes(exam.status)) throw createError({ statusCode: 409, statusMessage: 'Reopen the grading exam before assigning a student' })
    if (body.completeSyllabus && !await canAssessStudentSyllabus(actor.id, actor.organizationId, student.dojoId)) throw createError({ statusCode: 403, statusMessage: 'Only an administrator for this student can complete their grading syllabus' })
    const since = new Date(); since.setDate(since.getDate() - 90)
    const [attendance, attempts] = await Promise.all([
      tx.query.attendance.findMany({ where: eq(tables.attendance.studentId, student.id), with: { session: true } }),
      tx.query.gradingExamAttempts.findMany({ where: eq(tables.gradingExamAttempts.studentId, student.id), with: { exam: true } }),
    ])
    const recent = attendance.filter(record => record.session.date >= since)
    const attended = recent.filter(record => record.status === 'present' || record.status === 'late').length
    if (recent.length < 4 || Math.round(attended / recent.length * 100) < 80) throw createError({ statusCode: 409, statusMessage: 'The student does not yet meet the attendance requirement' })
    if (attempts.some(attempt => attempt.examId === examId)) throw createError({ statusCode: 409, statusMessage: 'This student is already on this exam list. Update their existing registration.' })
    if (attempts.some(attempt => attempt.paymentStatus === 'pending' && attempt.exam.organizationId === actor.organizationId && !['withdrawn', 'absent'].includes(attempt.attendanceStatus))) throw createError({ statusCode: 409, statusMessage: 'The student has a pending grading fee' })
    if (attempts.some(attempt => attempt.exam.organizationId === actor.organizationId && ['draft', 'open'].includes(attempt.exam.status) && ['registered', 'confirmed', 'appeared'].includes(attempt.attendanceStatus))) throw createError({ statusCode: 409, statusMessage: 'The student is already registered for an open grading exam' })
    await prepareGradingSyllabus(tx, actor, student.id, body.targetBeltRankId, body.completeSyllabus, examId)
    const [attempt] = await tx.insert(tables.gradingExamAttempts).values({ examId, studentId: student.id, targetBeltRankId: body.targetBeltRankId, feeAmount: body.feeAmount }).returning()
    await tx.insert(tables.auditLogs).values({ organizationId: actor.organizationId, actorUserId: actor.id, action: 'grading_exam.student_assigned', entityType: 'grading_exam_attempt', entityId: attempt!.id, targetLabel: `${student.firstName} ${student.lastName}`, scopeType: 'dojo', scopeId: exam.dojoId, details: JSON.stringify({ examId, targetBeltRankId: body.targetBeltRankId, completeSyllabus: body.completeSyllabus }) })
    return attempt!
  })
}
