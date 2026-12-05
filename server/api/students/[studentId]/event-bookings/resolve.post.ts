import { eventActor } from '../../../../utils/events'
import { resolveStudentEventBooking } from '../../../../utils/student-collections'

export default defineEventHandler(async event => {
  const actor = await eventActor(event)
  return resolveStudentEventBooking(actor, Number(getRouterParam(event, 'studentId')), await readBody(event))
})
