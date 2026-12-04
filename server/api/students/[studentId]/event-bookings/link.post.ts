import { eventActor } from '../../../../utils/events'
import { linkStudentEventBooking } from '../../../../utils/student-collections'
export default defineEventHandler(async event => linkStudentEventBooking(await eventActor(event), Number(getRouterParam(event, 'studentId')), await readBody(event)))
