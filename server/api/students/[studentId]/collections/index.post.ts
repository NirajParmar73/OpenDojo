import { eventActor } from '../../../../utils/events'
import { collectStudentFees } from '../../../../utils/student-collections'
import { reconcileStudentFeeNotifications } from '../../../../utils/student-notifications'
export default defineEventHandler(async event => {
  const actor = await eventActor(event)
  const studentId = Number(getRouterParam(event, 'studentId'))
  const body = await readBody(event)
  const result = await collectStudentFees(actor, studentId, body)
  await reconcileStudentFeeNotifications(studentId, actor.organizationId).catch(error => console.error('Could not reconcile fee notifications after collection.', error))
  return result
})
