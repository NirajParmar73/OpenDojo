import { eventActor } from '../../../../utils/events'
import { saveStudentCharge } from '../../../../utils/student-collections'
export default defineEventHandler(async event => saveStudentCharge(await eventActor(event), Number(getRouterParam(event, 'studentId')), await readBody(event), Number(getRouterParam(event, 'chargeId'))))
