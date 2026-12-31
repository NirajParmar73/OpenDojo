import { eventActor } from '../../../../../utils/events'
import { saveEventBookingFee } from '../../../../../utils/event-booking-fees'

export default defineEventHandler(async event => saveEventBookingFee(await eventActor(event), Number(getRouterParam(event, 'id')), Number(getRouterParam(event, 'bookingId')), await readBody(event)))
