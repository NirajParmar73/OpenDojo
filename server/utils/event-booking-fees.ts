import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { db, tables } from './database'
import { automaticStatus, canManageEvent, type EventActor } from './events'
import { bookingBalance } from '../../shared/utils/event-finance'
import { feeCategories } from '../../shared/types/finance'

const schema = z.object({
  version: z.number().int().positive(), feeId: z.string().uuid().optional(),
  type: z.enum(feeCategories).refine(value => value !== 'tuition', 'Tuition belongs to regular student fees'),
  label: z.string().trim().min(1).max(200), amount: z.number().int().min(0).max(100_000_000),
  reason: z.string().trim().min(3).max(500),
})

export async function saveEventBookingFee(actor: EventActor, eventId: number, bookingId: number, input: unknown) {
  if (![eventId, bookingId].every(id => Number.isSafeInteger(id) && id > 0)) throw createError({ statusCode: 404, statusMessage: 'Booking not found' })
  const result = schema.safeParse(input)
  if (!result.success) throw createError({ statusCode: 400, statusMessage: result.error.issues.map(issue => issue.message).join('; ') })
  const body = result.data
  return db.transaction(async tx => {
    const [event] = await tx.select().from(tables.campEvents).where(and(eq(tables.campEvents.id, eventId), eq(tables.campEvents.organizationId, actor.organizationId))).for('update')
    if (!event) throw createError({ statusCode: 404, statusMessage: 'Event not found' })
    if (!canManageEvent(actor, event)) throw createError({ statusCode: 403, statusMessage: 'Only event managers can change participant fees' })
    if (event.deletedAt || ['cancelled', 'completed'].includes(event.status)) throw createError({ statusCode: 409, statusMessage: 'Reopen the event before changing participant charges' })
    const booking = await tx.query.eventBookings.findFirst({ where: and(eq(tables.eventBookings.id, bookingId), eq(tables.eventBookings.eventId, eventId)) })
    if (!booking) throw createError({ statusCode: 404, statusMessage: 'Booking not found' })
    if (booking.version !== body.version) throw createError({ statusCode: 409, statusMessage: 'This booking changed. Reload before saving the fee.' })
    if (['cancelled', 'waitlisted'].includes(booking.status)) throw createError({ statusCode: 409, statusMessage: 'Additional fees require an active reserved booking' })
    const fees = [...booking.additionalFees]
    const index = body.feeId ? fees.findIndex(fee => fee.id === body.feeId) : -1
    if (body.feeId && index < 0) throw createError({ statusCode: 404, statusMessage: 'Event fee not found' })
    const previous = index < 0 ? null : fees[index]!
    const fee = { ...previous, id: previous?.id || randomUUID(), type: body.type, label: body.label, amount: body.amount, version: (previous?.version || 0) + 1 }
    if (index < 0) fees.push(fee); else fees[index] = fee
    if (fees.length > 30 || fees.reduce((sum, row) => sum + row.amount, 0) > 100_000_000) throw createError({ statusCode: 400, statusMessage: 'Too many additional fees or total amount too large' })
    const ledger = await tx.select().from(tables.eventLedger).where(eq(tables.eventLedger.eventId, eventId))
    const before = bookingBalance(booking, ledger)
    const after = bookingBalance({ ...booking, additionalFees: fees }, ledger)
    if (after.total < before.paid && after.total < before.total) throw createError({ statusCode: 409, statusMessage: 'Refund the excess collection before reducing this event charge' })
    const [saved] = await tx.update(tables.eventBookings).set({ additionalFees: fees, version: booking.version + 1, updatedAt: new Date(), status: automaticStatus(event, { ...booking, additionalFees: fees }, ledger) }).where(eq(tables.eventBookings.id, bookingId)).returning()
    const details = JSON.stringify({ previous, fee, reason: body.reason })
    await tx.insert(tables.eventActivity).values({ eventId, bookingId, actor: actor.label, action: 'booking.additional_fee', details })
    await tx.insert(tables.auditLogs).values({ organizationId: actor.organizationId, actorUserId: actor.userId, action: 'event.fee_corrected', entityType: 'event_booking', entityId: bookingId, targetLabel: booking.reference, scopeType: event.scopeDojoId ? 'dojo' : event.scopeNodeId ? 'node' : 'organization', scopeId: event.scopeDojoId || event.scopeNodeId || null, details })
    return saved!
  })
}
