import { eventActor } from '../../../../utils/events'
import { studentCollectionData } from '../../../../utils/student-collections'
export default defineEventHandler(async event => studentCollectionData(await eventActor(event), Number(getRouterParam(event, 'studentId'))))
