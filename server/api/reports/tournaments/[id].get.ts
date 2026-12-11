import { createBrandedPdf, pdfColors } from '../../../utils/branded-pdf'
import { buildTournamentReport, tournamentReportFilterSchema } from '../../../utils/tournament-report'

export default defineEventHandler(async (event) => {
  const session = await getUserSession(event)
  if (!session?.user?.organizationId) throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  const tournamentId = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(tournamentId)) throw createError({ statusCode: 400, statusMessage: 'Invalid tournament' })

  const filters = tournamentReportFilterSchema.parse(getQuery(event))
  const report = await buildTournamentReport(session.user.id, session.user.organizationId, tournamentId, filters)
  const { organization, tournament, summary, categories, dojos, winners, appliedFilterLabels } = report
  const start = new Date(tournament.startDate).toLocaleDateString('en-IN', { dateStyle: 'medium' })
  const end = tournament.endDate ? ` - ${new Date(tournament.endDate).toLocaleDateString('en-IN', { dateStyle: 'medium' })}` : ''
  const pdf = await createBrandedPdf({ organization, title: 'Tournament performance report', landscape: true, date: `${start}${end}`, status: 'REPORT' })
  pdf.section('Tournament details')
  pdf.details([['Tournament', tournament.name], ['Level', tournament.level], ['Venue', tournament.venue || 'Venue not recorded'], ['Dates', `${start}${end}`]])
  if (appliedFilterLabels.length) pdf.note(`Filtered report: ${appliedFilterLabels.join(' / ')}`)
  pdf.section('Executive summary', pdfColors.teal)
  pdf.note('A consolidated view of participation, completed results, and medals in your permitted territory.', pdfColors.mint)
  pdf.stats([
    { label: 'Competitors', value: summary.competitors }, { label: 'Event entries', value: summary.entries, background: '#eff6ff', color: '#1d4ed8' },
    { label: 'Medalists', value: summary.medalists, background: '#fefce8', color: '#a16207' }, { label: 'Total medals', value: summary.totalMedals, background: '#fff7ed', color: '#c2410c' },
    { label: 'Gold', value: summary.gold, background: '#fef3c7', color: '#92400e' }, { label: 'Silver', value: summary.silver, background: '#f1f5f9', color: '#475569' },
    { label: 'Bronze', value: summary.bronze, background: '#ffedd5', color: '#9a3412' }, { label: 'Pending', value: summary.pending, background: '#f8fafc' },
  ], 4)
  pdf.section('Dojo performance', pdfColors.teal)
  pdf.note('Ranking: Gold × 3, Silver × 2, Bronze × 1. Medal rate is winning event entries divided by total event entries.', pdfColors.mint)
  pdf.table(
    [{ label: 'Rank / dojo', width: 260 }, { label: 'Competitors', width: 80, align: 'center' }, { label: 'Entries', width: 70, align: 'center' }, { label: 'Gold', width: 65, align: 'center' }, { label: 'Silver', width: 65, align: 'center' }, { label: 'Bronze', width: 65, align: 'center' }, { label: 'Rate', width: 75, align: 'center' }, { label: 'Points', width: 89, align: 'center' }],
    dojos.map((dojo, index) => [`${index + 1}. ${dojo.dojoName}`, String(dojo.competitors), String(dojo.entries), String(dojo.gold), String(dojo.silver), String(dojo.bronze), `${dojo.medalRate}%`, String(dojo.points)]),
    'No dojo performance data is available.',
  )

  pdf.section('Category performance', pdfColors.teal)
  pdf.note('Results grouped by belt division, competition age category, and event.', pdfColors.mint)
  pdf.table(
    [{ label: 'Belt division', width: 145 }, { label: 'Age category', width: 145 }, { label: 'Event', width: 105 }, { label: 'Competitors', width: 90, align: 'center' }, { label: 'Entries', width: 75, align: 'center' }, { label: 'Gold', width: 63, align: 'center' }, { label: 'Silver', width: 63, align: 'center' }, { label: 'Bronze', width: 83, align: 'center' }],
    categories.map(category => [category.beltDivisionLabel, category.ageCategory, category.eventType, String(category.competitors), String(category.entries), String(category.gold), String(category.silver), String(category.bronze)]),
    'No category data is available.',
  )

  pdf.section('Tournament winners', pdfColors.teal)
  pdf.note('All medal-winning event entries ordered by belt division, competition category, event, and place.', pdfColors.mint)
  pdf.table(
    [{ label: 'Student', width: 145 }, { label: 'Age', width: 40, align: 'center' }, { label: 'Dojo', width: 125 }, { label: 'Belt division', width: 100 }, { label: 'Category', width: 105 }, { label: 'Event', width: 70 }, { label: 'Result', width: 80 }, { label: 'Medal', width: 83, align: 'center' }],
    winners.map(winner => [winner.studentName, winner.age === null ? '—' : String(winner.age), winner.dojoName, winner.beltDivisionLabel, `${winner.ageCategory}${winner.weightCategory ? ` / ${winner.weightCategory}` : ''}`, winner.eventType, winner.result, winner.medal ? `${winner.medal.charAt(0).toUpperCase()}${winner.medal.slice(1)}` : '—']),
    'No medal winners have been recorded.',
  )

  const buffer = await pdf.finish()
  setHeader(event, 'Content-Type', 'application/pdf')
  setHeader(event, 'Content-Disposition', `attachment; filename="tournament_${tournament.name.replace(/[^a-z0-9]+/gi, '_').toLowerCase()}_performance.pdf"`)
  return buffer
})
