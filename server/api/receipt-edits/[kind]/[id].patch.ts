import { eventActor } from '../../../utils/events'
import { amendReceipt } from '../../../utils/receipt-editing'
import { reconcileStudentFeeNotifications } from '../../../utils/student-notifications'
import { assertRegularFeeLines } from '../../../utils/regular-fee-boundary'

export default defineEventHandler(async event => {
  const actor = await eventActor(event)
  const body = await readBody(event)
  await assertRegularFeeLines(actor.organizationId, body)
  const receipt = await amendReceipt(actor, getRouterParam(event, 'kind') as 'payment' | 'collection', Number(getRouterParam(event, 'id')), body)
  await reconcileStudentFeeNotifications(receipt.studentId, actor.organizationId).catch(error => console.error('Could not reconcile fee notifications after receipt correction.', error))
  return receipt
})
