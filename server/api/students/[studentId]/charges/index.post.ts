import { eventActor } from '../../../../utils/events'
import { saveStudentCharge } from '../../../../utils/student-collections'
import { assertRegularFeeLines } from '../../../../utils/regular-fee-boundary'
export default defineEventHandler(async event => {
  const actor = await eventActor(event)
  const body = await readBody(event)
  await assertRegularFeeLines(actor.organizationId, { lines: [{ bookingId: body?.eventBookingId, newCharge: body }] })
  return saveStudentCharge(actor, Number(getRouterParam(event, 'studentId')), body)
})
