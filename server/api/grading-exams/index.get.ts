import { db, tables } from '../../utils/database'
import { eq } from 'drizzle-orm'
import { getAccessibleDojoIds } from '../../utils/permissions'
import { canAssessStudentSyllabus } from '../../utils/syllabus'

export default defineEventHandler(async (event) => {
  const session = await getUserSession(event)
  if (!session?.user?.organizationId) throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  const actor = { id: session.user.id, organizationId: session.user.organizationId }
  const accessible = await getAccessibleDojoIds(actor.id, actor.organizationId)
  const exams = await db.query.gradingExams.findMany({
    where: eq(tables.gradingExams.organizationId, actor.organizationId),
    with: { dojo: true, attempts: { with: { student: true, targetBeltRank: true, payments: { columns: { id: true } } } } },
    orderBy: (exam, { desc }) => [desc(exam.scheduledAt)],
  })
  return Promise.all((accessible === null ? exams : exams.filter(exam => accessible.includes(exam.dojoId))).map(async exam => ({ ...exam, canCompleteSyllabus: await canAssessStudentSyllabus(actor.id, actor.organizationId, exam.dojoId) })))
})
