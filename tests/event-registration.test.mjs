import assert from 'node:assert/strict'
import test from 'node:test'
import { eventRegistrationClosureReason, eventRegistrationDate, eventStudentEnrollmentClosureReason } from '../shared/utils/event-registration.ts'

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

test('administrators can enroll students after public registration closes without reopening public links', () => {
  const now = new Date('2026-12-31T10:00:00Z')
  for (const status of ['open', 'closed']) {
    const event = { status, registrationDeadline: '2026-12-01' }
    assert.equal(eventStudentEnrollmentClosureReason(event, true, now), null)
    assert.ok(eventStudentEnrollmentClosureReason(event, false, now))
    assert.ok(eventRegistrationClosureReason(event, now))
  }
  for (const status of ['draft', 'completed', 'cancelled']) {
    assert.match(eventStudentEnrollmentClosureReason({ status, registrationDeadline: '2099-12-31' }, true, now), new RegExp(`event is ${status}`))
  }
  assert.match(eventStudentEnrollmentClosureReason({ status: 'open', registrationDeadline: '2099-12-31', deletedAt: '2026-12-30' }, true, now), /deleted/)
})
