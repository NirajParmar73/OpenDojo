type StudentIdentity = { id: number, firstName: string, lastName: string, dateOfBirth: Date | null, membershipNumber?: string | null }
type PublicBooking = { attendees: Array<{ type: string, name: string, dateOfBirth?: string, membershipNumber?: string, studentId?: number | null }>, guestProfile: { dateOfBirth?: string, membershipNumber?: string } | null }

const normalize = (value: string) => value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()

function attendeeIdentityIssues(person: PublicBooking['attendees'][number], guestProfile: PublicBooking['guestProfile'], student: StudentIdentity) {
  const issues: string[] = []
  const dateOfBirth = person.dateOfBirth || guestProfile?.dateOfBirth
  const membership = person.membershipNumber || guestProfile?.membershipNumber
  if (person.studentId && person.studentId !== student.id) issues.push('the attendee is linked to another student')
  if (normalize(person.name) !== normalize(`${student.firstName} ${student.lastName}`)) issues.push('the student name differs')
  if (!student.dateOfBirth) issues.push('the student profile is missing a birth date')
  if (!dateOfBirth) issues.push('the camp booking is missing a birth date')
  else if (student.dateOfBirth && dateOfBirth !== student.dateOfBirth.toISOString().slice(0, 10)) issues.push('the birth dates differ')
  if (membership && student.membershipNumber && normalize(membership) !== normalize(student.membershipNumber)) issues.push('the membership numbers differ')
  return issues
}

export function bookingStudentIdentityIssues(booking: PublicBooking, student: StudentIdentity) {
  const people = booking.attendees.filter(person => person.type === 'student')
  if (people.length !== 1) return ['the booking must contain exactly one student']
  return attendeeIdentityIssues(people[0]!, booking.guestProfile, student)
}

export function bookingMatchesStudent(booking: PublicBooking, student: StudentIdentity) {
  const people = booking.attendees.filter(person => person.type === 'student')
  return people.some(person => attendeeIdentityIssues(person, people.length === 1 ? booking.guestProfile : null, student).length === 0)
}
