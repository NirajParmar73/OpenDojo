import { and, eq } from 'drizzle-orm'
import { createBrandedPdf, pdfColors } from '../../../utils/branded-pdf'
import { db, tables } from '../../../utils/database'
import { hasStudentReportAccess } from '../../../utils/permissions'
import { getCurrentBeltRankId } from '../../../utils/gradings'
import { getStudentSyllabusProgress } from '../../../utils/syllabus'

export default defineEventHandler(async (event) => {
  const session = await getUserSession(event)
  if (!session?.user?.organizationId) throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })

  const studentId = Number(getRouterParam(event, 'studentId'))
  const student = await db.query.students.findFirst({
    where: and(eq(tables.students.id, studentId), eq(tables.students.organizationId, session.user.organizationId)),
    with: { dojo: true, program: true, currentBeltRank: true }
  })
  if (!student) throw createError({ statusCode: 404, statusMessage: 'Student not found' })
  const portalStudentId = Number((session.user as unknown as Record<string, unknown>).studentId)
  const isOwnPortalReport = session.user.role === 'student' && portalStudentId === studentId
  if (!isOwnPortalReport && !await hasStudentReportAccess(session.user.id, session.user.organizationId, student.dojoId)) throw createError({ statusCode: 403, statusMessage: 'You do not have permission to view student reports' })

  const [gradings, attendance, achievements, organization, syllabusProgress] = await Promise.all([
    db.query.studentGradings.findMany({ where: eq(tables.studentGradings.studentId, studentId), with: { beltRank: true }, orderBy: (grading, { asc }) => [asc(grading.awardedDate)] }),
    db.query.attendance.findMany({ where: eq(tables.attendance.studentId, studentId), with: { session: true } }),
    db.query.studentAchievements.findMany({ where: eq(tables.studentAchievements.studentId, studentId), orderBy: (achievement, { desc }) => [desc(achievement.startDate)] }),
    db.query.organizations.findFirst({ where: eq(tables.organizations.id, session.user.organizationId) }),
    getStudentSyllabusProgress(studentId, session.user.organizationId)
  ])
  const total = attendance.length
  const present = attendance.filter(record => record.status === 'present' || record.status === 'late').length
  const rate = total ? Math.round((present / total) * 100) : 0
  const currentBeltRankId = await getCurrentBeltRankId(studentId)
  const currentGrading = gradings.find(grading => grading.beltRankId === currentBeltRankId)
  const currentRank = currentGrading?.beltRank?.name || student.currentBeltRank?.name || 'Not assigned'
  const currentLevel = currentGrading?.beltRank?.level || student.currentBeltRank?.level || 'Not assigned'

  const pdf = await createBrandedPdf({ organization, title: 'Student progress report', status: 'REPORT' })
  pdf.section('Student details')
  pdf.details([['Student', `${student.firstName} ${student.lastName}`], ['Dojo', student.dojo?.name || 'Not assigned'], ['Program', student.program?.displayName || 'Not assigned'], ['Member since', student.joinedAt.toLocaleDateString('en-IN')]])
  pdf.stats([{ label: 'Current rank', value: currentRank }, { label: 'Kyu / Dan level', value: currentLevel, background: '#fef3c7' }, { label: 'Attendance rate', value: `${rate}%`, background: '#dcfce7', color: '#15803d' }, { label: 'Sessions recorded', value: total, background: '#e0f2fe' }], 2)
  pdf.section('Attendance summary', pdfColors.teal)
  pdf.note(`Present or late: ${present} of ${total} recorded sessions`, pdfColors.mint)
  pdf.section('Next grading syllabus')
  if (!syllabusProgress?.version) {
    pdf.note(syllabusProgress?.reason || 'No published syllabus is available for this student.')
  } else {
    const percentage = syllabusProgress.total ? Math.round(syllabusProgress.completed / syllabusProgress.total * 100) : 0
    pdf.details([['Preparing for', syllabusProgress.targetRank?.name || 'Next rank'], ['Syllabus version', syllabusProgress.version.version], ['Required items ready', `${syllabusProgress.completed} of ${syllabusProgress.total} (${percentage}%)`], ['Readiness', syllabusProgress.ready ? 'Ready' : 'Working']], pdfColors.lavender)
    pdf.progress(percentage, syllabusProgress.ready)
    if (syllabusProgress.migration?.available) pdf.note(`A newer syllabus version (${syllabusProgress.migration.toVersion}) is available.`, '#fef3c7')
    for (const section of syllabusProgress.sections) {
      pdf.section(section.name, pdfColors.teal)
      if (section.description) pdf.note(section.description, pdfColors.mint)
      pdf.table([{ label: 'Syllabus item', width: 4 }, { label: 'Status', width: 1 }], (section.items as Array<(typeof section.items)[number] & { inherited?: boolean }>).map(item => {
        const qualifiers = [item.required ? null : 'Optional', item.inherited ? 'Earlier belt' : null].filter(Boolean).join(' / ')
        return [`${item.name}${qualifiers ? ` (${qualifiers})` : ''}${item.description ? `\n${item.description}` : ''}`, item.assessment?.status === 'ready' ? 'READY' : 'WORKING']
      }))
    }
  }
  pdf.section('Grading journey', pdfColors.teal)
  pdf.table([{ label: 'Awarded', width: 1 }, { label: 'Belt / level', width: 2 }, { label: 'Examiner', width: 1.5 }, { label: 'Certificate no.', width: 2 }], gradings.map(grading => [grading.awardedDate.toLocaleDateString('en-IN'), `${grading.beltRank?.name || 'Rank'}${grading.beltRank?.level ? ` (${grading.beltRank.level})` : ''}`, grading.examiner || '-', grading.certificateNumber || '-']), 'No gradings have been recorded yet.')
  pdf.section('Tournament participation & achievements')
  pdf.table([{ label: 'Tournament / date', width: 2 }, { label: 'Details', width: 3 }, { label: 'Result', width: 2 }], achievements.map(achievement => {
    const eventDetails = [achievement.eventType, achievement.ageCategory, achievement.weightCategory].filter(Boolean).join(' / ')
    const result = achievement.result || achievement.medalType
      ? [achievement.result, achievement.medalType ? `${achievement.medalType}${achievement.medalsWon ? ` (${achievement.medalsWon} medal${achievement.medalsWon === 1 ? '' : 's'})` : ''}` : ''].filter(Boolean).join(' / ')
      : 'Participation'
    return [`${achievement.tournamentName}\n${new Date(achievement.startDate).toLocaleDateString('en-IN')}`, [achievement.tournamentLevel, achievement.venue, eventDetails].filter(Boolean).join(' / '), result]
  }), 'No tournament participation has been recorded yet.')
  pdf.note('This report is shareable with the student or guardian.', pdfColors.mint)
  const buffer = await pdf.finish()
  setHeader(event, 'Content-Type', 'application/pdf')
  setHeader(event, 'Content-Disposition', `attachment; filename="progress_${student.firstName}_${student.lastName}.pdf"`)
  setHeader(event, 'Content-Length', buffer.length)
  return buffer
})
