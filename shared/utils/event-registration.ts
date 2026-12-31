export function eventRegistrationDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now)
  const value = (type: string) => parts.find(part => part.type === type)!.value
  return `${value('year')}-${value('month')}-${value('day')}`
}

export function eventRegistrationClosureReason(event: { status: string, registrationDeadline: string }, now = new Date()) {
  if (event.status !== 'open') return `This event registration form is unavailable because the event is ${event.status}. Please contact the organizer.`
  if (event.registrationDeadline < eventRegistrationDate(now)) return `This event registration form is unavailable because registration closed on ${event.registrationDeadline} (India time). Please contact the organizer.`
  return null
}
