import { and, eq, inArray } from 'drizzle-orm'
import { db, tables } from './database'

// Charge definitions belong to their module. Payment receipts may freely combine
// existing regular charges and event bookings through collectStudentFeesInTx.
export async function assertRegularFeeLines(organizationId: number, input: unknown) {
  const lines = input && typeof input === 'object' && 'lines' in input && Array.isArray(input.lines) ? input.lines : []
  const rows = lines.filter((line): line is Record<string, any> => !!line && typeof line === 'object')
  const reject = () => { throw createError({ statusCode: 409, statusMessage: 'Define camp and event charges in Event & camp finance. To receive payment, select the existing booking in Create receipt.' }) }
  if (rows.some(row => row.bookingId !== undefined || row.newCharge?.type === 'camp')) reject()
  const planIds = rows.flatMap(row => Number.isSafeInteger(row.newCharge?.feePlanId) ? [row.newCharge.feePlanId as number] : [])
  const chargeIds = rows.flatMap(row => Number.isSafeInteger(row.chargeId) ? [row.chargeId as number] : [])
  const [plans, charges] = await Promise.all([
    planIds.length ? db.select({ category: tables.feePlans.category }).from(tables.feePlans).where(and(eq(tables.feePlans.organizationId, organizationId), inArray(tables.feePlans.id, planIds))) : [],
    chargeIds.length ? db.select({ eventBookingId: tables.studentFeeCharges.eventBookingId, type: tables.studentFeeCharges.type }).from(tables.studentFeeCharges).where(and(eq(tables.studentFeeCharges.organizationId, organizationId), inArray(tables.studentFeeCharges.id, chargeIds))) : [],
  ])
  if (plans.some(plan => plan.category === 'camp') || charges.some(charge => charge.eventBookingId || charge.type === 'camp')) reject()
}
