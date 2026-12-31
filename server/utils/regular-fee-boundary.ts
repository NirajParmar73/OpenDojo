import { and, eq, inArray } from 'drizzle-orm'
import { db, tables } from './database'

// Applies to new receipt lines only. Existing mixed receipt allocations remain
// editable and refundable so historical receipts retain their identities.
export async function assertRegularFeeLines(organizationId: number, input: unknown) {
  const lines = input && typeof input === 'object' && 'lines' in input && Array.isArray(input.lines) ? input.lines : []
  const rows = lines.filter((line): line is Record<string, any> => !!line && typeof line === 'object')
  const reject = () => { throw createError({ statusCode: 409, statusMessage: 'Record camp and event charges and payments in Event & camp finance. Regular fee receipts cannot include new event fees.' }) }
  if (rows.some(row => row.bookingId !== undefined || row.newCharge?.type === 'camp')) reject()
  const planIds = rows.flatMap(row => Number.isSafeInteger(row.newCharge?.feePlanId) ? [row.newCharge.feePlanId as number] : [])
  const chargeIds = rows.flatMap(row => Number.isSafeInteger(row.chargeId) ? [row.chargeId as number] : [])
  const [plans, charges] = await Promise.all([
    planIds.length ? db.select({ category: tables.feePlans.category }).from(tables.feePlans).where(and(eq(tables.feePlans.organizationId, organizationId), inArray(tables.feePlans.id, planIds))) : [],
    chargeIds.length ? db.select({ eventBookingId: tables.studentFeeCharges.eventBookingId, type: tables.studentFeeCharges.type }).from(tables.studentFeeCharges).where(and(eq(tables.studentFeeCharges.organizationId, organizationId), inArray(tables.studentFeeCharges.id, chargeIds))) : [],
  ])
  if (plans.some(plan => plan.category === 'camp') || charges.some(charge => charge.eventBookingId || charge.type === 'camp')) reject()
}
