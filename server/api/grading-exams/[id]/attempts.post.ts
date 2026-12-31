import { assignGradingCandidate, gradingCandidateSchema } from '../../../utils/grading-candidates'

export default defineEventHandler(async event => {
  const session = await getUserSession(event)
  const examId = Number(getRouterParam(event, 'id'))
  if (!session?.user?.organizationId) throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  if (!Number.isSafeInteger(examId) || examId <= 0) throw createError({ statusCode: 400, statusMessage: 'Invalid grading exam' })
  return assignGradingCandidate({ id: session.user.id, organizationId: session.user.organizationId }, examId, await readValidatedBody(event, gradingCandidateSchema.parse))
})
