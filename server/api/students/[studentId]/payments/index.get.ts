import { db, tables } from '../../../../utils/database'
import { eq, and } from 'drizzle-orm'
import { getAccessibleDojoIds } from '../../../../utils/permissions'

export default defineEventHandler(async (event) => {
  const session = await getUserSession(event)
  if (!session?.user) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  const studentId = getRouterParam(event, 'studentId')
  if (!studentId) {
    throw createError({ statusCode: 400, statusMessage: 'Missing student ID' })
  }

  const orgId = session.user.organizationId
  if (!orgId) {
    throw createError({ statusCode: 400, statusMessage: 'User has no organization' })
  }

  // Verify student belongs to organization
  const student = await db.query.students.findFirst({
    where: and(
      eq(tables.students.id, Number(studentId)),
      eq(tables.students.organizationId, orgId)
    ),
  })
  if (!student) {
    throw createError({ statusCode: 404, statusMessage: 'Student not found' })
  }
  if (session.user.role === 'student') {
    if (Number((session.user as unknown as { studentId?: number }).studentId) !== student.id) throw createError({ statusCode: 403, statusMessage: 'Access denied' })
  } else {
    const ids = await getAccessibleDojoIds(session.user.id, orgId)
    if (ids !== null && (student.dojoId === null || !ids.includes(student.dojoId))) throw createError({ statusCode: 403, statusMessage: 'Access denied' })
  }

  const payments = await db.query.payments.findMany({
    where: eq(tables.payments.studentId, Number(studentId)),
    with: {
      assignment: {
        with: { feePlan: true },
      },
      refunds: true,
    },
    orderBy: (p, { desc }) => [desc(p.paymentDate)],
  })

  return payments.filter(payment => !payment.collectionId)
})
