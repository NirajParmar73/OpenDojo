import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import ts from 'typescript'

const source = ts.transpileModule(fs.readFileSync('server/utils/event-student-matching.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
const { bookingMatchesStudent, bookingStudentIdentityIssues } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`)
const student = { id: 1, firstName: 'First', lastName: 'Player', dateOfBirth: new Date('2010-01-01'), membershipNumber: 'KGI-1' }
const person = { type: 'student', name: ' first  PLAYER ', dateOfBirth: '2010-01-01', membershipNumber: 'kgi-1' }

test('public participation matches normalized name, birth date and supplied membership', () => {
  assert.equal(bookingMatchesStudent({ attendees: [person], guestProfile: null }, student), true)
  assert.equal(bookingMatchesStudent({ attendees: [{ ...person, dateOfBirth: '2011-01-01' }], guestProfile: null }, student), false)
  assert.equal(bookingMatchesStudent({ attendees: [{ ...person, membershipNumber: 'KGI-2' }], guestProfile: null }, student), false)
  assert.equal(bookingMatchesStudent({ attendees: [person], guestProfile: null }, { ...student, dateOfBirth: null }), false)
  assert.equal(bookingMatchesStudent({ attendees: [{ ...person, studentId: 2 }], guestProfile: null }, student), false)
})

test('single-student legacy bookings use their guest identity; group identities remain per attendee', () => {
  const booking = { attendees: [{ ...person, dateOfBirth: '', membershipNumber: '' }], guestProfile: { dateOfBirth: '2010-01-01', membershipNumber: 'KGI-1' } }
  assert.equal(bookingMatchesStudent(booking, student), true)
  assert.equal(bookingMatchesStudent({ ...booking, attendees: [...booking.attendees, { type: 'student', name: 'Other Player', dateOfBirth: '2012-01-01' }] }, student), false)
  assert.equal(bookingMatchesStudent({ guestProfile: null, attendees: [{ type: 'student', name: 'Other Player', dateOfBirth: '2012-01-01' }, person] }, student), true)
})

test('link failures identify the fields that need correcting', () => {
  const booking = { attendees: [person], guestProfile: null }
  assert.deepEqual(bookingStudentIdentityIssues(booking, student), [])
  assert.deepEqual(bookingStudentIdentityIssues(booking, { ...student, dateOfBirth: null }), ['the student profile is missing a birth date'])
  assert.deepEqual(bookingStudentIdentityIssues({ ...booking, attendees: [{ ...person, name: 'Other Player', dateOfBirth: '2011-01-01', membershipNumber: 'KGI-2' }] }, student), ['the student name differs', 'the birth dates differ', 'the membership numbers differ'])
  assert.deepEqual(bookingStudentIdentityIssues({ ...booking, attendees: [{ ...person, dateOfBirth: '' }] }, student), ['the camp booking is missing a birth date'])
  assert.deepEqual(bookingStudentIdentityIssues({ ...booking, attendees: [{ ...person, dateOfBirth: '' }], guestProfile: { dateOfBirth: '2010-01-01' } }, student), [])
  assert.deepEqual(bookingStudentIdentityIssues({ ...booking, attendees: [{ ...person, studentId: 2 }] }, student), ['the attendee is linked to another student'])
})
