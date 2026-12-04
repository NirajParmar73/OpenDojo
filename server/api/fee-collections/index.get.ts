import { eventActor } from '../../utils/events'
import { db, tables } from '../../utils/database'
import { and, desc, eq, inArray } from 'drizzle-orm'
export default defineEventHandler(async event => {
  const actor = await eventActor(event)
  if (actor.dojoIds !== null && !actor.dojoIds.length) return []
  return db.select({ id: tables.feeCollections.id, receiptNumber: tables.feeCollections.receiptNumber, amount: tables.feeCollections.amount, receivedOn: tables.feeCollections.receivedOn, method: tables.feeCollections.method, studentId: tables.students.id, firstName: tables.students.firstName, lastName: tables.students.lastName }).from(tables.feeCollections).innerJoin(tables.students, eq(tables.students.id, tables.feeCollections.studentId)).where(and(eq(tables.feeCollections.organizationId, actor.organizationId), actor.dojoIds === null ? undefined : inArray(tables.students.dojoId, actor.dojoIds))).orderBy(desc(tables.feeCollections.id)).limit(200)
})
