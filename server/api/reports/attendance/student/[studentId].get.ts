import { and, eq } from 'drizzle-orm'
import { createBrandedPdf, pdfColors } from '../../../../utils/branded-pdf'
import { z } from 'zod'
import { db, tables } from '../../../../utils/database'
import { hasStudentReportAccess } from '../../../../utils/permissions'

const querySchema = z.object({ from: z.string().optional(), to: z.string().optional() })

export default defineEventHandler(async (event) => {
  const session = await getUserSession(event)
  if (!session?.user) throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  const studentId = Number(getRouterParam(event, 'studentId'))
  const organizationId = session.user.organizationId
  if (!studentId || !organizationId) throw createError({ statusCode: 400, statusMessage: 'Invalid report request' })

  const student = await db.query.students.findFirst({
    where: and(eq(tables.students.id, studentId), eq(tables.students.organizationId, organizationId)),
    with: { dojo: true, program: true },
  }) as any
  if (!student) throw createError({ statusCode: 404, statusMessage: 'Student not found' })
  if (!await hasStudentReportAccess(session.user.id, organizationId, student.dojoId)) throw createError({ statusCode: 403, statusMessage: 'You do not have permission to view student reports' })

  const organization = await db.query.organizations.findFirst({ where: eq(tables.organizations.id, organizationId) })
  const { from, to } = querySchema.parse(getQuery(event))
  const fromDate = from ? new Date(`${from}T00:00:00`) : undefined
  const toDate = to ? new Date(`${to}T23:59:59.999`) : undefined
  if ((fromDate && Number.isNaN(fromDate.getTime())) || (toDate && Number.isNaN(toDate.getTime())) || (fromDate && toDate && fromDate > toDate)) throw createError({ statusCode: 400, statusMessage: 'Invalid report date range' })

  const attendance = await db.query.attendance.findMany({
    where: eq(tables.attendance.studentId, studentId),
    with: { session: { with: { dojo: true, instructor: true } } },
  }) as any[]
  const records = attendance
    .filter(record => (!fromDate || new Date(record.session?.date) >= fromDate) && (!toDate || new Date(record.session?.date) <= toDate))
    .sort((a, b) => Number(b.session?.date || 0) - Number(a.session?.date || 0))

  const total = records.length
  const present = records.filter(record => record.status === 'present').length
  const absent = records.filter(record => record.status === 'absent').length
  const late = records.filter(record => record.status === 'late').length
  const excused = records.filter(record => record.status === 'excused').length
  const attendancePercent = total ? Math.round(((present + late) / total) * 100) : 0

  const period = from || to ? `${from ? new Date(`${from}T00:00:00`).toLocaleDateString('en-IN') : 'Beginning'} - ${to ? new Date(`${to}T00:00:00`).toLocaleDateString('en-IN') : 'Today'}` : 'All attendance records'
  const pdf = await createBrandedPdf({ organization, title: 'Attendance report', date: period, status: 'REPORT' })
  pdf.section('Student details')
  pdf.details([['Student', `${student.firstName} ${student.lastName}`], ['Dojo', student.dojo?.name || 'Not assigned'], ['Program', student.program?.displayName || 'Not assigned'], ['Report period', period]])
  pdf.stats([
    { label: 'Classes', value: total }, { label: 'Present', value: present, background: '#dcfce7', color: '#15803d' },
    { label: 'Late', value: late, background: '#fef3c7', color: '#92400e' }, { label: 'Absent', value: absent, background: '#fee2e2', color: '#b91c1c' },
    { label: 'Excused', value: excused, background: '#e2e8f0' }, { label: 'Attendance', value: `${attendancePercent}%` },
  ], 3)
  pdf.section('Attendance history', pdfColors.teal)
  pdf.table([{ label: 'Date', width: 65 }, { label: 'Start', width: 45 }, { label: 'Class', width: 70 }, { label: 'Dojo', width: 65 }, { label: 'Instructor', width: 70 }, { label: 'Status', width: 65 }, { label: 'Notes', width: 115 }], records.map(record => [new Date(record.session?.date).toLocaleDateString('en-IN'), record.session?.startTime || '-', record.session?.name || 'Class', record.session?.dojo?.name || '-', record.session?.instructor?.name || '-', String(record.status || 'present').toUpperCase(), record.notes || '-']), 'No attendance records found for this period.')
  pdf.section('Grading eligibility')
  pdf.note('Students are expected to maintain at least 80% attendance to be considered for their next grading. Final eligibility remains subject to instructor assessment and dojo policy.', pdfColors.mint)
  const buffer = await pdf.finish()
  setHeader(event, 'Content-Type', 'application/pdf')
  setHeader(event, 'Content-Disposition', `attachment; filename="attendance_${student.firstName}_${student.lastName}.pdf"`)
  setHeader(event, 'Content-Length', buffer.length)
  return buffer
})
