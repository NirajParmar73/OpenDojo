import { eventActor } from '../../../utils/events'
import { refundCollection } from '../../../utils/student-collections'
import { reconcileStudentFeeNotifications } from '../../../utils/student-notifications'
import { db, tables } from '../../../utils/database'
import { and, eq } from 'drizzle-orm'
export default defineEventHandler(async event => {
  const actor = await eventActor(event)
  const id = Number(getRouterParam(event, 'id'))
  const result = await refundCollection(actor, id, await readBody(event))
  const receipt = await db.query.feeCollections.findFirst({ where: and(eq(tables.feeCollections.id, id), eq(tables.feeCollections.organizationId, actor.organizationId)) })
  if (receipt) await reconcileStudentFeeNotifications(receipt.studentId, actor.organizationId).catch(error => console.error('Could not reconcile fee notifications after refund.', error))
  return result
})
