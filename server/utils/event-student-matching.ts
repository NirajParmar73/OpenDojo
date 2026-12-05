type StudentIdentity = { id: number, firstName: string, lastName: string, dateOfBirth: Date | null, membershipNumber?: string | null }
type PublicBooking = { attendees: Array<{ type: string, name: string, dateOfBirth?: string, membershipNumber?: string, studentId?: number | null }>, guestProfile: { dateOfBirth?: string, membershipNumber?: string } | null }

const normalize = (value: string) => value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()

export function bookingMatchesStudent(booking: PublicBooking, student: StudentIdentity) {
  if (!student.dateOfBirth) return false
  const people = booking.attendees.filter(person => person.type === 'student')
  return people.some(person => {
    if (person.studentId && person.studentId !== student.id) return false
    const dateOfBirth = person.dateOfBirth || (people.length === 1 ? booking.guestProfile?.dateOfBirth : '')
    const membership = person.membershipNumber || (people.length === 1 ? booking.guestProfile?.membershipNumber : '')
    return normalize(person.name) === normalize(`${student.firstName} ${student.lastName}`)
      && dateOfBirth === student.dateOfBirth!.toISOString().slice(0, 10)
      && (!membership || !student.membershipNumber || normalize(membership) === normalize(student.membershipNumber))
  })
}
