import { eventActor } from '../../../../../utils/events'
import { saveStudentEventFee } from '../../../../../utils/student-collections'
export default defineEventHandler(async event => saveStudentEventFee(await eventActor(event), Number(getRouterParam(event, 'studentId')), Number(getRouterParam(event, 'bookingId')), await readBody(event)))
