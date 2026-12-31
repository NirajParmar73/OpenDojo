import { eventActor } from '../../../../utils/events'
import { collectStudentFees } from '../../../../utils/student-collections'
import { reconcileStudentFeeNotifications } from '../../../../utils/student-notifications'
import { assertRegularFeeLines } from '../../../../utils/regular-fee-boundary'
export default defineEventHandler(async event => {
  const actor = await eventActor(event)
  const studentId = Number(getRouterParam(event, 'studentId'))
  const body = await readBody(event)
  await assertRegularFeeLines(actor.organizationId, body)
  const result = await collectStudentFees(actor, studentId, body)
  await reconcileStudentFeeNotifications(studentId, actor.organizationId).catch(error => console.error('Could not reconcile fee notifications after collection.', error))
  return result
})
