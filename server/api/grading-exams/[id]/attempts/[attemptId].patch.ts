import { z } from 'zod'
import { db, tables } from '../../../../utils/database'
import { eq, and } from 'drizzle-orm'
import { isDojoAccessible } from '../../../../utils/permissions'
import { prepareGradingSyllabus } from '../../../../utils/grading-candidates'

const schema = z.object({ targetBeltRankId: z.number().int().positive().optional(), completeSyllabus: z.boolean().optional(), feeAmount: z.number().int().nonnegative().optional(), attendanceStatus: z.enum(['registered', 'confirmed', 'appeared', 'absent', 'withdrawn']).optional(), result: z.enum(['pending', 'passed', 'failed']).optional(), paymentStatus: z.enum(['pending', 'paid', 'waived', 'refunded']).optional(), paymentMethod: z.enum(['cash', 'bank_transfer', 'card', 'other']).nullable().optional(), paymentReference: z.string().nullable().optional(), waiverReason: z.string().nullable().optional(), notes: z.string().nullable().optional() })
export default defineEventHandler(async (event) => {
  const session = await getUserSession(event); const examId = Number(getRouterParam(event, 'id')); const attemptId = Number(getRouterParam(event, 'attemptId'))
  if (!session?.user?.organizationId) throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  const actor = { id: session.user.id, organizationId: session.user.organizationId }
  const body = await readValidatedBody(event, schema.parse)
  return db.transaction(async tx => {
    const exam = await tx.query.gradingExams.findFirst({ where: and(eq(tables.gradingExams.id, examId), eq(tables.gradingExams.organizationId, actor.organizationId)) })
    if (!exam || !await isDojoAccessible(actor.id, actor.organizationId, exam.dojoId)) throw createError({ statusCode: 403, statusMessage: 'Access denied' })
    let existingAttempt = await tx.query.gradingExamAttempts.findFirst({ where: and(eq(tables.gradingExamAttempts.id, attemptId), eq(tables.gradingExamAttempts.examId, examId)), with: { student: { with: { currentBeltRank: true } } } }) as any
    if (!existingAttempt) throw createError({ statusCode: 404, statusMessage: 'Candidate not found' })
    if (['feeAmount', 'paymentStatus', 'paymentMethod', 'paymentReference', 'waiverReason'].some(key => key in body)) {
      const payment = await tx.query.payments.findFirst({ where: eq(tables.payments.gradingAttemptId, attemptId), columns: { id: true } })
      if (payment) throw createError({ statusCode: 409, statusMessage: 'This grading fee has receipt history. Manage payments and refunds through the student receipts.' })
    }
    if (body.result && body.result !== 'pending' && existingAttempt.attendanceStatus !== 'appeared') throw createError({ statusCode: 409, statusMessage: 'Mark the candidate as appeared before recording a result' })
    if (body.attendanceStatus && body.attendanceStatus !== 'appeared' && existingAttempt.result !== 'pending') throw createError({ statusCode: 409, statusMessage: 'Reset the result to pending before changing participation' })
    if (body.completeSyllabus && !body.targetBeltRankId) throw createError({ statusCode: 400, statusMessage: 'Choose a target belt to complete its syllabus' })
    if (body.targetBeltRankId) {
      await tx.select().from(tables.students).where(eq(tables.students.id, existingAttempt.studentId)).for('update')
      existingAttempt = await tx.query.gradingExamAttempts.findFirst({ where: and(eq(tables.gradingExamAttempts.id, attemptId), eq(tables.gradingExamAttempts.examId, examId)), with: { student: { with: { currentBeltRank: true } } } })
      if (!existingAttempt || existingAttempt.gradingId || existingAttempt.result !== 'pending') throw createError({ statusCode: 409, statusMessage: 'An awarded or resulted candidate cannot change target belt' })
      if (!['draft', 'open'].includes(exam.status) || ['withdrawn', 'absent'].includes(existingAttempt.attendanceStatus)) throw createError({ statusCode: 409, statusMessage: 'Choose an active candidate in an open grading exam' })
      await prepareGradingSyllabus(tx, { id: actor.id, organizationId: actor.organizationId }, existingAttempt.studentId, body.targetBeltRankId, body.completeSyllabus || false, examId)
    }
    const patch: any = { ...body }
    delete patch.completeSyllabus
    if (body.paymentStatus === 'paid') {
      patch.paidAt = new Date()
      // Exam-day collection is usually cash; staff can still override it later.
      if (body.paymentMethod === undefined) patch.paymentMethod = 'cash'
    }
    if (body.paymentStatus !== undefined && body.paymentStatus !== 'paid') patch.paidAt = null
    const [attempt] = await tx.update(tables.gradingExamAttempts).set(patch).where(and(eq(tables.gradingExamAttempts.id, attemptId), eq(tables.gradingExamAttempts.examId, examId))).returning()
    if (!attempt) throw createError({ statusCode: 404, statusMessage: 'Candidate not found' })
    if (body.attendanceStatus && body.attendanceStatus !== existingAttempt.attendanceStatus) await tx.insert(tables.auditLogs).values({ organizationId: actor.organizationId, actorUserId: actor.id, action: 'grading_exam.participation_changed', entityType: 'grading_exam_attempt', entityId: attempt.id, targetLabel: `${existingAttempt.student.firstName} ${existingAttempt.student.lastName}`, scopeType: 'dojo', scopeId: exam.dojoId, details: `Participation changed from ${existingAttempt.attendanceStatus} to ${body.attendanceStatus}.` })
    if (body.targetBeltRankId && body.targetBeltRankId !== existingAttempt.targetBeltRankId) await tx.insert(tables.auditLogs).values({ organizationId: actor.organizationId, actorUserId: actor.id, action: 'grading_exam.target_changed', entityType: 'grading_exam_attempt', entityId: attempt.id, targetLabel: `${existingAttempt.student.firstName} ${existingAttempt.student.lastName}`, scopeType: 'dojo', scopeId: exam.dojoId, details: JSON.stringify({ previousTarget: existingAttempt.targetBeltRankId, targetBeltRankId: body.targetBeltRankId, completeSyllabus: body.completeSyllabus || false }) })
    return attempt
  })
})
