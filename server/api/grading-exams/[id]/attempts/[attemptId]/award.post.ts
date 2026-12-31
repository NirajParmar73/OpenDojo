import { db, tables } from '../../../../../utils/database'
import { and, eq } from 'drizzle-orm'
import { isDojoAccessible } from '../../../../../utils/permissions'

export default defineEventHandler(async event => {
  const session = await getUserSession(event); const examId = Number(getRouterParam(event, 'id')); const attemptId = Number(getRouterParam(event, 'attemptId'))
  if (!session?.user?.organizationId || !examId || !attemptId) throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  const actor = { id: session.user.id, organizationId: session.user.organizationId }
  return db.transaction(async tx => {
    let attempt = await tx.query.gradingExamAttempts.findFirst({ where: and(eq(tables.gradingExamAttempts.id, attemptId), eq(tables.gradingExamAttempts.examId, examId)), with: { exam: true, student: { with: { currentBeltRank: true } }, targetBeltRank: { with: { system: true } } } }) as any
    if (!attempt || attempt.exam.organizationId !== actor.organizationId) throw createError({ statusCode: 404, statusMessage: 'Candidate not found' })
    if (!await isDojoAccessible(actor.id, actor.organizationId, attempt.exam.dojoId)) throw createError({ statusCode: 403, statusMessage: 'Access denied' })
    await tx.select().from(tables.students).where(eq(tables.students.id, attempt.studentId)).for('update')
    attempt = await tx.query.gradingExamAttempts.findFirst({ where: and(eq(tables.gradingExamAttempts.id, attemptId), eq(tables.gradingExamAttempts.examId, examId)), with: { exam: true, student: { with: { currentBeltRank: true } }, targetBeltRank: { with: { system: true } } } })
    if (!attempt) throw createError({ statusCode: 404, statusMessage: 'Candidate not found' })
    if (attempt.gradingId) return { success: true, gradingId: attempt.gradingId }
    if (attempt.attendanceStatus !== 'appeared') throw createError({ statusCode: 400, statusMessage: 'Only candidates marked as appeared can be awarded a promotion' })
    if (attempt.result !== 'passed' || !['paid', 'waived'].includes(attempt.paymentStatus)) throw createError({ statusCode: 400, statusMessage: 'Only passed candidates with a settled or waived grading fee can be awarded' })
    if (!attempt.targetBeltRank || attempt.targetBeltRank.system.organizationId !== actor.organizationId) throw createError({ statusCode: 400, statusMessage: 'Set a valid target rank before awarding promotion' })
    if (attempt.student.currentBeltRank && (attempt.targetBeltRank.systemId !== attempt.student.currentBeltRank.systemId || attempt.targetBeltRank.order <= attempt.student.currentBeltRank.order)) {
      throw createError({ statusCode: 400, statusMessage: 'The target rank is no longer above the student’s current belt' })
    }
    const [created] = await tx.insert(tables.studentGradings).values({ studentId: attempt.studentId, beltRankId: attempt.targetBeltRankId!, awardedDate: attempt.exam.scheduledAt, examiner: attempt.exam.name, notes: `Awarded from grading exam: ${attempt.exam.name}` }).returning()
    if (!created) throw createError({ statusCode: 500, statusMessage: 'Could not create the awarded grading' })
    await tx.update(tables.gradingExamAttempts).set({ gradingId: created.id }).where(eq(tables.gradingExamAttempts.id, attempt.id))
    await tx.update(tables.students).set({ currentBeltRankId: attempt.targetBeltRankId, updatedAt: new Date() }).where(eq(tables.students.id, attempt.studentId))
    await tx.update(tables.studentSyllabusAssignments).set({ status: 'completed', completedAt: new Date() }).where(and(eq(tables.studentSyllabusAssignments.studentId, attempt.studentId), eq(tables.studentSyllabusAssignments.targetBeltRankId, attempt.targetBeltRankId!)))
    await tx.insert(tables.auditLogs).values({ organizationId: actor.organizationId, actorUserId: actor.id, action: 'grading.awarded_from_exam', entityType: 'student_grading', entityId: created.id, targetLabel: `${attempt.student.firstName} ${attempt.student.lastName} - ${attempt.targetBeltRank.name}`, scopeType: 'dojo', scopeId: attempt.exam.dojoId })
    return { success: true, gradingId: created.id }
  })
})
