import assert from 'node:assert/strict'
import test from 'node:test'
import { eventRegistrationClosureReason, eventRegistrationDate } from '../shared/utils/event-registration.ts'

test('registration remains open through the deadline in India time', () => {
  const event = { status: 'open', registrationDeadline: '2026-12-07' }
  assert.equal(eventRegistrationDate(new Date('2026-12-07T18:29:59Z')), '2026-12-07')
  assert.equal(eventRegistrationClosureReason(event, new Date('2026-12-07T18:29:59Z')), null)
  assert.match(eventRegistrationClosureReason(event, new Date('2026-12-07T18:30:00Z')), /registration closed on 2026-12-07/)
  assert.equal(eventRegistrationDate(new Date('2026-12-31T18:30:00Z')), '2027-01-01')
})

test('closed, draft, cancelled and completed events explain why their links cannot accept registration', () => {
  for (const status of ['closed', 'draft', 'cancelled', 'completed']) {
    assert.match(eventRegistrationClosureReason({ status, registrationDeadline: '2099-12-31' }), new RegExp(`event is ${status}`))
  }
})
