import { deleteEvent, eventActor } from '../../../utils/events'
export default defineEventHandler(async event => deleteEvent(await eventActor(event), Number(getRouterParam(event, 'id'))))
