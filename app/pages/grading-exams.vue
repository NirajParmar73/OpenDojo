<template>
  <div class="mx-auto max-w-7xl">
    <section class="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div><p class="text-sm font-semibold text-primary">OPERATIONS</p><h2 class="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">Grading exams</h2><p class="mt-2 text-sm text-slate-500">Schedule gradings, assign students, and record their results.</p></div>
      <UButton icon="i-lucide-calendar-plus" @click="toggleExamForm">Schedule grading</UButton>
    </section>

    <UCard v-if="showForm" class="mb-6">
      <form class="grid gap-4 md:grid-cols-2" @submit.prevent="createExam">
        <UFormField label="Dojos" required class="md:col-span-2"><p class="mb-2 text-xs text-slate-500">Select one or several dojos. Each receives its own exam list.</p><div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-3"><UCheckbox v-for="dojo in dojos || []" :key="dojo.id" :model-value="form.dojoIds.includes(dojo.id)" :label="dojo.name" @update:model-value="toggleDojo(dojo.id, $event === true)" /></div></UFormField>
        <UFormField label="Exam name" required><UInput v-model="form.name" /></UFormField>
        <UFormField label="Exam date" required><UInput v-model="form.scheduledAt" type="date" /></UFormField>
        <div class="flex justify-end gap-2 md:col-span-2"><UButton color="neutral" variant="ghost" @click="closeExamForm">Cancel</UButton><UButton type="submit" :loading="saving">Create exams</UButton></div>
      </form>
    </UCard>

    <UCard v-if="editingId" class="mb-6">
      <template #header><div class="flex justify-between"><div><h3 class="font-semibold">Edit grading exam</h3><p class="text-sm text-slate-500">The dojo cannot be changed after creation.</p></div><UButton size="xs" color="neutral" variant="ghost" @click="cancelEdit">Close</UButton></div></template>
      <form class="grid gap-4 md:grid-cols-2" @submit.prevent="saveEdit"><UFormField label="Exam name" required><UInput v-model="editForm.name" /></UFormField><UFormField label="Exam date" required><UInput v-model="editForm.scheduledAt" type="date" /></UFormField><UFormField label="Status"><USelect v-model="editForm.status" :items="statusOptions" /></UFormField><div class="flex justify-end gap-2 md:col-span-2"><UButton color="neutral" variant="ghost" @click="cancelEdit">Cancel</UButton><UButton type="submit" :loading="savingEdit">Save changes</UButton></div></form>
    </UCard>

    <PromotionReadinessPanel ref="readinessPanel" class="mb-6" />

    <div v-if="pending" class="space-y-3"><USkeleton v-for="i in 3" :key="i" class="h-40" /></div>
    <div v-else-if="!exams?.length" class="py-14 text-center text-slate-500">No grading exams scheduled yet.</div>
    <div v-else class="space-y-5">
      <UCard v-for="exam in exams" :id="`grading-exam-${exam.id}`" :key="exam.id">
        <template #header><div class="flex items-start justify-between gap-3"><div><h3 class="font-semibold">{{ exam.name }}</h3><p class="mt-1 text-sm text-slate-500">{{ exam.dojo?.name }} · {{ formatDate(exam.scheduledAt) }}</p></div><div class="flex gap-1"><UBadge color="primary" variant="subtle">{{ exam.status }}</UBadge><UButton size="xs" color="neutral" variant="soft" icon="i-lucide-pencil" @click="startEdit(exam)">Edit</UButton><UButton size="xs" color="error" variant="ghost" icon="i-lucide-trash-2" @click="deleteExam(exam)">Delete</UButton></div></div></template>
        <form v-if="['draft', 'open'].includes(exam.status)" :data-grading-candidate-form="exam.id" class="mb-4 grid gap-2 rounded-xl bg-slate-50 p-3 md:grid-cols-[minmax(220px,1fr)_180px_minmax(190px,1fr)_180px_auto] dark:bg-slate-800" @submit.prevent="addCandidate(exam)">
          <USelect :model-value="candidate[exam.id]" :items="studentOptions(exam)" placeholder="Student" @update:model-value="selectCandidate(exam.id, $event)" />
          <div class="rounded-lg border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"><p class="text-[11px] font-medium uppercase tracking-wide text-slate-400">Current belt</p><p class="mt-0.5 text-sm font-medium">{{ currentBeltLabel(candidate[exam.id]) }}</p></div>
          <USelect v-model="candidateRank[exam.id]" :items="targetRankOptions(candidate[exam.id], exam.canCompleteSyllabus)" :disabled="!candidate[exam.id]" :placeholder="candidate[exam.id] ? 'Target rank' : 'Select student first'" />
          <UInput v-model.number="candidateFee[exam.id]" type="number" min="0" step="0.01" :placeholder="`Grading fee (${currencyCode})`" />
          <UButton type="submit" size="sm" :loading="assigningId === exam.id">{{ exam.canCompleteSyllabus && completeSyllabus[exam.id] !== false ? 'Complete syllabus & assign' : 'Assign student' }}</UButton>
          <div v-if="exam.canCompleteSyllabus" class="space-y-2 md:col-span-5"><UCheckbox :model-value="completeSyllabus[exam.id] !== false" label="Mark the selected target belt syllabus completed" @update:model-value="completeSyllabus[exam.id] = $event === true" /><p class="text-xs text-slate-500">Saving marks every item in the selected published syllabus, including inherited items, ready for grading. The current belt changes when promotion is awarded. Attendance and outstanding grading fee checks still apply.</p></div>
        </form>
        <div v-if="exam.attempts.length" class="overflow-x-auto"><table class="min-w-[1180px] w-full text-sm"><thead class="border-b text-left text-xs uppercase tracking-wide text-slate-400"><tr><th class="p-2">Student</th><th class="p-2">Current belt</th><th class="p-2">Target rank</th><th class="p-2">Appearance</th><th class="p-2">Fee</th><th class="p-2">Payment</th><th class="p-2">Method</th><th class="p-2">Result</th><th class="p-2"></th></tr></thead><tbody><tr v-for="attempt in exam.attempts" :key="attempt.id" class="border-b border-slate-100 dark:border-slate-800"><td class="p-2 font-medium">{{ attempt.student.firstName }} {{ attempt.student.lastName }}</td><td class="p-2">{{ currentBeltLabel(attempt.studentId) }}</td><td class="p-2"><USelect :model-value="attempt.targetBeltRankId" :items="attempt.gradingId ? rankOptions : targetRankOptions(attempt.studentId, exam.canCompleteSyllabus)" :disabled="!!attempt.gradingId || attempt.result !== 'pending' || !['draft', 'open'].includes(exam.status) || ['withdrawn', 'absent'].includes(attempt.attendanceStatus)" size="xs" @update:model-value="updateAttempt(exam.id, attempt.id, { targetBeltRankId: $event, completeSyllabus: !!exam.canCompleteSyllabus })" /></td><td class="p-2"><USelect :model-value="attempt.attendanceStatus" :items="attendanceOptions" size="xs" @update:model-value="updateAttempt(exam.id, attempt.id, { attendanceStatus: $event })" /></td><td class="p-2"><UInput :model-value="fromMinor(attempt.feeAmount)" :disabled="!!attempt.payments?.length" type="number" min="0" step="0.01" size="xs" @update:model-value="updateAttempt(exam.id, attempt.id, { feeAmount: toMinor(Number($event)) })" /></td><td class="p-2"><UButton v-if="attempt.payments?.length" :to="`/fees?id=${attempt.studentId}`" size="xs" variant="link">Receipts / refunds</UButton><USelect :model-value="attempt.paymentStatus" :disabled="!!attempt.payments?.length" :items="paymentStatusOptions" size="xs" @update:model-value="updateAttempt(exam.id, attempt.id, { paymentStatus: $event })" /></td><td class="p-2"><USelect :model-value="attempt.paymentMethod || 'cash'" :disabled="!!attempt.payments?.length" :items="paymentMethodOptions" size="xs" @update:model-value="updateAttempt(exam.id, attempt.id, { paymentMethod: $event })" /></td><td class="p-2"><USelect :model-value="attempt.result" :items="resultOptions" size="xs" @update:model-value="updateAttempt(exam.id, attempt.id, { result: $event })" /></td><td class="p-2 text-right"><div class="flex justify-end gap-1"><UButton v-if="attempt.result === 'passed' && ['paid','waived'].includes(attempt.paymentStatus) && !attempt.gradingId" size="xs" @click="award(exam.id, attempt.id)">Award</UButton><UBadge v-else-if="attempt.gradingId" color="success" variant="subtle">Awarded</UBadge><UButton v-if="!attempt.gradingId" size="xs" color="error" variant="ghost" icon="i-lucide-user-minus" @click="deleteCandidate(exam.id, attempt)">Remove</UButton></div></td></tr></tbody></table></div>
      </UCard>
    </div>
  </div>
</template>

<script setup lang="ts">
import { isValidGradingTarget } from '#shared/utils/grading-target'
definePageMeta({ middleware: 'auth' })
const toast = useToast(); const showForm = ref(false); const saving = ref(false); const savingEdit = ref(false); const editingId = ref<number | null>(null)
const route = useRoute()
const readinessPanel = ref<{ refresh: () => Promise<void> } | null>(null)
const assigningId = ref<number | null>(null)
const completeSyllabus = reactive<Record<number, boolean>>({})
const candidate = reactive<Record<number, number | undefined>>({}); const candidateRank = reactive<Record<number, number | undefined>>({}); const candidateFee = reactive<Record<number, number | undefined>>({})
const { data: exams, pending, refresh } = await useFetch<any[]>('/api/grading-exams'); const { data: dojos } = await useFetch<any[]>('/api/dojos'); const { data: students, refresh: refreshStudents } = await useFetch<any[]>('/api/students'); const { data: eligibility, refresh: refreshEligibility } = await useFetch<any>('/api/grading-exams/eligibility'); const { data: ranks } = await useFetch<any[]>('/api/belt-ranks', { query: { all: 'true' } }); const { data: organization } = await useFetch<{ currency?: string }>('/api/organization/settings')
const { currencyCode, toMinor, fromMinor } = useMoney(() => organization.value?.currency)
const form = reactive({ dojoIds: [] as number[], name: '', scheduledAt: '' }); const editForm = reactive({ name: '', scheduledAt: '', status: 'open' })
const rankOptions = computed(() => (ranks.value || []).map(rank => ({ label: rank.name, value: rank.id }))); const statusOptions = ['draft', 'open', 'completed', 'cancelled'].map(value => ({ label: value, value })); const attendanceOptions = ['registered', 'confirmed', 'appeared', 'absent', 'withdrawn'].map(value => ({ label: value, value })); const paymentStatusOptions = ['pending', 'paid', 'waived', 'refunded'].map(value => ({ label: value, value })); const paymentMethodOptions = ['cash', 'bank_transfer', 'card', 'other'].map(value => ({ label: value.replace('_', ' '), value })); const resultOptions = ['pending', 'passed', 'failed'].map(value => ({ label: value, value })); const dateValue = (value: string) => new Date(value).toISOString().slice(0, 10); const formatDate = (value: string) => new Date(value).toLocaleDateString('en-IN', { dateStyle: 'medium' })
function toggleDojo(id: number, checked: boolean) { form.dojoIds = checked ? [...new Set([...form.dojoIds, id])] : form.dojoIds.filter(dojoId => dojoId !== id) }
function toggleExamForm() { showForm.value = !showForm.value }
function closeExamForm() { showForm.value = false }
const studentOptions = (exam: any) => (students.value || []).filter(student => student.status === 'active' && student.dojoId === exam.dojoId && !exam.attempts.some((attempt: any) => attempt.studentId === student.id) && (exam.canCompleteSyllabus || (eligibility.value?.candidates || []).some((item: any) => item.studentId === student.id && item.eligible))).map(student => ({ label: `${student.firstName} ${student.lastName} - ${student.currentBeltRank?.name || 'No belt assigned'}`, value: student.id }))
const selectedStudent = (studentId?: number) => (students.value || []).find(student => student.id === studentId)
function currentBeltLabel(studentId?: number) {
  const student = selectedStudent(studentId)
  return student ? (student.currentBeltRank?.name || 'No belt assigned') : 'Select a student'
}
function targetRankOptions(studentId?: number, canChoose = false) {
  const student = selectedStudent(studentId)
  if (canChoose && student) return (ranks.value || []).filter(rank => isValidGradingTarget(student, rank)).map(rank => ({ label: `${rank.name}${rank.system?.name ? ` - ${rank.system.name}` : ''}`, value: rank.id }))
  const item = (eligibility.value?.candidates || []).find((candidate: any) => candidate.studentId === studentId)
  return item?.nextRankId ? [{ label: item.nextRank, value: item.nextRankId }] : []
}
function selectCandidate(examId: number, studentId?: number) {
  candidate[examId] = studentId
  const exam = exams.value?.find(item => item.id === examId)
  const options = targetRankOptions(studentId, exam?.canCompleteSyllabus)
  const recommended = (eligibility.value?.candidates || []).find((item: any) => item.studentId === studentId)?.nextRankId
  candidateRank[examId] = options.find(item => item.value === recommended)?.value || options[0]?.value
  completeSyllabus[examId] = true
}
onMounted(() => {
  const requestedStudentId = Number(route.query.studentId)
  if (!requestedStudentId) return
  const student = selectedStudent(requestedStudentId)
  const studentIsEligible = (eligibility.value?.candidates || []).some((item: any) => item.studentId === requestedStudentId && item.eligible)
  if (!studentIsEligible && !(exams.value || []).some(exam => exam.dojoId === student?.dojoId && exam.canCompleteSyllabus)) { toast.add({ title: 'Student is not grading eligible', description: 'Review their syllabus and other readiness requirements first.', color: 'warning' }); return }
  const exam = (exams.value || []).find(item => item.dojoId === student?.dojoId && !item.attempts.some((attempt: any) => attempt.studentId === requestedStudentId) && ['draft', 'open'].includes(item.status))
  if (exam) {
    selectCandidate(exam.id, requestedStudentId)
    document.getElementById(`grading-exam-${exam.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  } else {
    toast.add({ title: 'No available grading exam', description: 'Schedule an open exam for this student’s dojo first.', color: 'warning' })
  }
})
async function createExam() { if (!form.dojoIds.length || !form.name || !form.scheduledAt) { toast.add({ title: 'Select at least one dojo and an exam date', color: 'warning' }); return }; saving.value = true; try { await $fetch('/api/grading-exams', { method: 'POST', body: form }); showForm.value = false; Object.assign(form, { dojoIds: [], name: '', scheduledAt: '' }); await refresh(); toast.add({ title: 'Grading exams scheduled', color: 'success' }) } catch (error: any) { toast.add({ title: 'Could not schedule exam', description: apiErrorMessage(error), color: 'error' }) } finally { saving.value = false } }
function startEdit(exam: any) { editingId.value = exam.id; Object.assign(editForm, { name: exam.name, scheduledAt: dateValue(exam.scheduledAt), status: exam.status }); window.scrollTo({ top: 0, behavior: 'smooth' }) }; function cancelEdit() { editingId.value = null }
async function saveEdit() { if (!editingId.value) return; savingEdit.value = true; try { await $fetch(`/api/grading-exams/${editingId.value}`, { method: 'PATCH', body: editForm }); cancelEdit(); await refresh(); toast.add({ title: 'Grading exam updated', color: 'success' }) } catch (error: any) { toast.add({ title: 'Could not update exam', description: apiErrorMessage(error), color: 'error' }) } finally { savingEdit.value = false } }
async function deleteExam(exam: any) { if (!confirm(`Delete ${exam.name} for ${exam.dojo?.name}? Its unawarded candidates will also be removed.`)) return; try { await $fetch(`/api/grading-exams/${exam.id}`, { method: 'DELETE' }); await refresh(); toast.add({ title: 'Grading exam deleted', color: 'success' }) } catch (error: any) { toast.add({ title: 'Could not delete exam', description: apiErrorMessage(error), color: 'error' }) } }
async function refreshCandidates() { await Promise.all([refresh(), refreshEligibility(), readinessPanel.value?.refresh()]) }
async function addCandidate(exam: any) {
  if (assigningId.value) return
  if (!candidate[exam.id] || !candidateRank[exam.id] || candidateFee[exam.id] === undefined) { toast.add({ title: 'Select a student, a higher target rank, and enter their fee', color: 'warning' }); return }
  assigningId.value = exam.id
  try {
    const completed = !!exam.canCompleteSyllabus && completeSyllabus[exam.id] !== false
    await $fetch(`/api/grading-exams/${exam.id}/attempts`, { method: 'POST', body: { studentId: candidate[exam.id], targetBeltRankId: candidateRank[exam.id], feeAmount: toMinor(candidateFee[exam.id]), completeSyllabus: completed } })
    candidate[exam.id] = undefined; candidateRank[exam.id] = undefined; candidateFee[exam.id] = undefined
    await refreshCandidates()
    toast.add({ title: completed ? 'Syllabus completed and student assigned' : 'Student assigned', color: 'success' })
  } catch (error: any) { toast.add({ title: 'Could not assign student', description: apiErrorMessage(error, 'Please review the candidate details'), color: 'error' }) }
  finally { assigningId.value = null }
}
async function updateAttempt(examId: number, attemptId: number, body: any) { try { await $fetch(`/api/grading-exams/${examId}/attempts/${attemptId}`, { method: 'PATCH', body }); await refreshCandidates(); if (body.targetBeltRankId) toast.add({ title: body.completeSyllabus ? 'Target belt updated and syllabus completed' : 'Target belt updated', color: 'success' }) } catch (error) { toast.add({ title: 'Could not update candidate', description: apiErrorMessage(error), color: 'error' }) } }
async function deleteCandidate(examId: number, attempt: any) { if (!confirm(`Remove ${attempt.student.firstName} ${attempt.student.lastName} from this grading?`)) return; try { await $fetch(`/api/grading-exams/${examId}/attempts/${attempt.id}`, { method: 'DELETE' }); await refreshCandidates(); toast.add({ title: 'Student removed from grading', color: 'success' }) } catch (error: any) { toast.add({ title: 'Could not remove student', description: apiErrorMessage(error), color: 'error' }) } }
async function award(examId: number, attemptId: number) { try { await $fetch(`/api/grading-exams/${examId}/attempts/${attemptId}/award`, { method: 'POST' }); await Promise.all([refreshCandidates(), refreshStudents()]); toast.add({ title: 'Promotion awarded', color: 'success' }) } catch (error: any) { toast.add({ title: 'Could not award promotion', description: apiErrorMessage(error), color: 'error' }) } }
</script>
