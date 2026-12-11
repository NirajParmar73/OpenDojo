import { and, eq } from 'drizzle-orm'
import { createBrandedPdf, loadPdfImage, pdfColors } from '../../../../../utils/branded-pdf'
import { db, tables } from '../../../../../utils/database'
import { hasStudentReportAccess } from '../../../../../utils/permissions'

export default defineEventHandler(async (event) => {
  const session = await getUserSession(event)
  if (!session?.user?.organizationId) throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  const studentId = Number(getRouterParam(event, 'studentId'))
  const achievementId = Number(getRouterParam(event, 'id'))
  const achievement = await db.query.studentAchievements.findFirst({ where: and(eq(tables.studentAchievements.id, achievementId), eq(tables.studentAchievements.studentId, studentId), eq(tables.studentAchievements.organizationId, session.user.organizationId)), with: { tournament: true } })
  const student = await db.query.students.findFirst({ where: and(eq(tables.students.id, studentId), eq(tables.students.organizationId, session.user.organizationId)), with: { dojo: true } })
  if (!achievement || !student) throw createError({ statusCode: 404, statusMessage: 'Achievement not found' })
  if (!await hasStudentReportAccess(session.user.id, session.user.organizationId, student.dojoId)) throw createError({ statusCode: 403, statusMessage: 'You do not have permission to view student reports' })
  const organization = await db.query.organizations.findFirst({ where: eq(tables.organizations.id, session.user.organizationId) })

  const pdf = await createBrandedPdf({ organization, title: 'Student achievement card', status: 'REPORT' })
  const avatar = await loadPdfImage(student.avatar)
  if (avatar) {
    pdf.doc.image(avatar, pdf.x, pdf.y, { fit: [80, 80] })
    pdf.doc.font('Helvetica-Bold').fontSize(18).fillColor(pdfColors.ink).text(`${student.firstName} ${student.lastName}`, pdf.x + 100, pdf.y + 20, { width: pdf.width - 100 })
    pdf.y += Math.max(100, pdf.doc.y - pdf.y + 20)
  }
  pdf.section('Student details')
  pdf.details([['Student', `${student.firstName} ${student.lastName}`], ['Dojo', student.dojo?.name || 'Not assigned'], ['Date of birth', student.dateOfBirth ? new Date(student.dateOfBirth).toLocaleDateString('en-IN') : 'Not recorded']])
  pdf.section('Tournament details', pdfColors.teal)
  pdf.details([['Tournament', achievement.tournamentName], ['Level / venue', `${achievement.tournamentLevel} / ${achievement.venue || 'Venue not recorded'}`], ['Dates', `${new Date(achievement.startDate).toLocaleDateString('en-IN')}${achievement.endDate ? ` - ${new Date(achievement.endDate).toLocaleDateString('en-IN')}` : ''}`]], pdfColors.mint)
  pdf.section('Participation and result')
  pdf.stats([{ label: 'Event', value: achievement.eventType || 'Not recorded' }, { label: 'Age category', value: achievement.ageCategory || 'Not recorded' }, { label: 'Weight category', value: achievement.weightCategory || 'Not recorded' }, { label: 'Place/result', value: achievement.result || 'Not recorded' }, { label: 'Medal', value: achievement.medalType || 'Not recorded' }, { label: 'Medals won', value: achievement.medalsWon || 0 }], 3)
  if (achievement.notes) pdf.note(`Notes: ${achievement.notes}`, pdfColors.mint)
  const buffer = await pdf.finish()
  setHeader(event, 'Content-Type', 'application/pdf')
  setHeader(event, 'Content-Disposition', `attachment; filename="achievement_${student.firstName}_${student.lastName}.pdf"`)
  return buffer
})
