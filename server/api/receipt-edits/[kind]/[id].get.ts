import { eventActor } from '../../../utils/events'
import { getReceiptForEditing } from '../../../utils/receipt-editing'

export default defineEventHandler(async event => getReceiptForEditing(await eventActor(event), getRouterParam(event, 'kind') as 'payment' | 'collection', Number(getRouterParam(event, 'id'))))
