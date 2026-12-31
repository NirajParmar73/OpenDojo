<template>
  <div class="space-y-5">
    <UCard>
      <template #header><div><h3 class="font-semibold">{{ editing ? `Edit receipt ${originalReceipt?.receiptNumber || ''}` : 'Create receipt' }}</h3><p class="mt-1 text-sm text-slate-500">{{ editing ? 'Save changes and added fees on this receipt. Its receipt number stays the same.' : 'Receive monthly, grading, camp or other fees separately, or combine selected fees on one receipt.' }}</p></div></template>
      <USkeleton v-if="(pending && !data) || (editing && receiptPending)" class="h-40" />
      <UAlert v-else-if="loadError || receiptLoadError" color="error" title="Could not load receipt or student fees" :description="apiErrorMessage(loadError || receiptLoadError)" />
      <template v-else-if="data">
        <p class="mb-4 text-sm text-slate-500">Each fee updates its own balance. Only the camp portion appears in <NuxtLink to="/event-finance" class="font-medium text-primary underline">event &amp; camp finance</NuxtLink>. Untick Monthly fees to create a receipt for other fees only.</p>
        <UAlert v-if="lastReceipt" class="mb-5" color="success" title="Receipt saved" :description="`${lastReceipt.receiptNumber} · ${format(lastReceipt.amount)}`"><template #actions><UButton :href="lastReceipt.pdfUrl || `/api/fee-collections/${lastReceipt.id}/receipt`" external color="success" variant="soft">Download receipt</UButton></template></UAlert>
        <form v-if="data.canManage" class="space-y-5" @submit.prevent="saveReceipt">
          <UAlert v-if="error" color="error" title="Could not save receipt" :description="error" />
          <fieldset :disabled="saving" class="space-y-5">
            <section v-if="editing && originalReceipt" class="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800" data-existing-receipt>
              <p class="text-sm font-semibold">Existing fees</p>
              <div v-for="line in existingLines" :key="line.key" class="space-y-2">
                <UFormField v-for="(part, index) in line.parts" :key="index" :label="part.label" required><UInput v-model.number="part.amount" type="number" min="0" step="0.01" required class="w-full" /></UFormField>
                <p v-if="line.refunded" class="text-xs text-slate-500">Already refunded: {{ format(line.refunded) }}. Recorded refunds are preserved.</p>
              </div>
            </section>
            <section class="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
              <UCheckbox v-model="includeMonthly" label="Monthly fees" />
              <div v-if="includeMonthly && data.assignments.length" class="mt-4 grid gap-3 sm:grid-cols-3">
                <UFormField label="Fee plan" required><USelect v-model="tuition.assignmentId" :items="assignmentOptions" required class="w-full" @update:model-value="chooseAssignment" /></UFormField>
                <UFormField label="Fee month" required><UInput v-model="tuition.billingPeriod" type="month" required class="w-full" @update:model-value="chooseMonthlyAmount" /></UFormField>
                <UFormField label="Amount received" required><UInput v-model.number="tuition.amount" type="number" min="0" step="0.01" required class="w-full" /></UFormField>
                <p v-if="tuition.amount === 0" class="text-sm text-slate-500 sm:col-span-3">No monthly payment is due for this period. You can choose another month or add other fees.</p>
              </div>
              <p v-else-if="includeMonthly" class="mt-3 text-sm text-slate-500">No fee plan is assigned. Assign one under Manage fee plans, or untick Monthly fees to collect other fees.</p>
            </section>
            <section v-if="rows.length" class="space-y-3">
              <div v-for="(row, index) in rows" :key="row.key" class="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                <div class="mb-3 flex items-center justify-between gap-3"><h4 class="text-sm font-semibold">Additional fee {{ index + 1 }}</h4><UButton type="button" color="neutral" variant="ghost" icon="i-lucide-x" :aria-label="`Remove additional fee ${index + 1}`" @click="() => { rows = rows.filter(item => item.key !== row.key) }" /></div>
                <div class="grid gap-3 sm:grid-cols-2">
                  <UFormField label="Fee" required :class="isGrading(row) || isCamp(row) ? '' : 'sm:col-span-2'"><USelectMenu v-model="row.choice" :items="feeOptions" value-key="value" placeholder="Search fees" required class="w-full" @update:model-value="chooseFee(row)" /></UFormField>
                  <UFormField v-if="isGrading(row)" label="Grading exam"><USelect v-model="row.gradingAttemptId" :items="gradingOptions" class="w-full" @update:model-value="chooseGrading(row)" /></UFormField>
                  <UFormField v-if="isCamp(row)" label="Camp booking" required><USelect v-model="row.bookingId" :items="bookingOptions" placeholder="Choose a registered booking" required class="w-full" @update:model-value="chooseBooking(row)" /></UFormField>
                  <p v-if="isCamp(row) && !bookingOptions.length" class="text-sm text-slate-500 sm:col-span-2">No camp balance is available. Register or link the student's booking below, then select it here.</p>
                  <UFormField label="Description" required><UInput v-model="row.label" :disabled="!!existingSource(row)" maxlength="200" required class="w-full" /></UFormField>
                  <UFormField label="Amount received" required><UInput v-model.number="row.amount" type="number" min="0.01" :max="existingSource(row)?.outstanding / 100 || undefined" step="0.01" required class="w-full" /></UFormField>
                  <p v-if="existingSource(row)" class="text-xs text-slate-500 sm:col-span-2">Outstanding: {{ format(existingSource(row).outstanding) }}</p>
                </div>
              </div>
            </section>
            <UButton type="button" color="neutral" variant="outline" icon="i-lucide-plus" :disabled="rows.length >= 29" @click="addFee">Add fees</UButton>
            <div class="grid gap-3 sm:grid-cols-2">
              <UFormField label="Payment date" required><UInput v-model="collection.receivedOn" type="date" :max="today" required class="w-full" /></UFormField>
              <UFormField label="Payment method" required><USelect v-model="collection.method" :items="methods" required class="w-full" /></UFormField>
            </div>
            <details class="text-sm"><summary class="cursor-pointer text-slate-500">Reference and notes (optional)</summary><div class="mt-3 grid gap-3 sm:grid-cols-2"><UFormField label="Reference"><UInput v-model="collection.reference" maxlength="200" class="w-full" /></UFormField><UFormField label="Notes"><UInput v-model="collection.notes" maxlength="2000" class="w-full" /></UFormField></div></details>
            <UFormField v-if="editing" label="Reason for change" required><UInput v-model="correctionReason" minlength="3" maxlength="500" required placeholder="Describe the correction or added fees" class="w-full" /></UFormField>
          </fieldset>
          <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-primary/5 p-4"><p class="font-semibold">Total: {{ format(total) }}</p><UButton type="submit" icon="i-lucide-receipt-text" :loading="saving" :disabled="!total || (includeMonthly && !tuition.assignmentId)">Save receipt</UButton></div>
        </form>
        <details v-if="data.canManage" class="mt-5 rounded-xl border border-slate-200 p-4 dark:border-slate-800"><summary class="cursor-pointer text-sm font-medium">Register or link a camp booking</summary><StudentCampRegistration class="mt-4" :student-id="studentId" :events="data.events" @saved="bookingSaved" /></details>
        <p v-if="!data.canManage" class="text-sm text-slate-500">You can view this student's fees. Creating receipts requires an administrator for their territory.</p>
      </template>
    </UCard>
    <details v-if="data" :open="showManagement" class="rounded-xl border border-slate-200 p-4 dark:border-slate-800"><summary class="cursor-pointer text-sm font-medium">Manage fees and refunds</summary><StudentFeeManagement :key="managementVersion" class="mt-4" :student-id="studentId" :source-payment-id="sourcePaymentId" :source-collection-id="sourceCollectionId" @saved="refresh(); emit('saved')" /></details>
  </div>
</template>

<script setup lang="ts">
type FeeRow = { key: string, choice: string, label: string, amount: number | undefined, gradingAttemptId: number, bookingId: number }
const props = defineProps<{ studentId: number, sourcePaymentId?: number, sourceCollectionId?: number, showManagement?: boolean }>()
const emit = defineEmits<{ saved: [] }>()
const { data, pending, error: loadError, refresh } = await useFetch<any>(() => `/api/students/${props.studentId}/collections`)
const editing = !!(props.sourcePaymentId || props.sourceCollectionId)
type ExistingLine = { key: string, refunded: number, parts: Array<{ label: string, amount: number }> }
type EditableReceipt = { kind: 'payment' | 'collection', id: number, receiptNumber: string, amount: number, receivedOn: string, method: string, reference: string, notes: string, version: string, pdfUrl: string, existingLines: ExistingLine[] }
const originalReceipt = ref<EditableReceipt | null>(null)
const receiptPending = ref(editing)
const receiptLoadError = ref<unknown>(null)
const existingLines = ref<ExistingLine[]>([])
const correctionReason = ref('')
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
const includeMonthly = ref(!props.sourcePaymentId && !props.sourceCollectionId)
const tuition = reactive({ assignmentId: 0, billingPeriod: today.slice(0, 7), amount: undefined as number | undefined })
const collection = reactive({ receivedOn: today, method: 'cash', reference: '', notes: '' })
const rows = ref<FeeRow[]>([])
const saving = ref(false); const error = ref(''); const lastReceipt = ref<any>(null); const managementVersion = ref(0)
const methods = [{ label: 'Cash', value: 'cash' }, { label: 'Bank transfer / UPI', value: 'bank_transfer' }, { label: 'Card', value: 'card' }, { label: 'Other', value: 'other' }]
let requestKey = ''
let initialized = false
watch([includeMonthly, tuition, rows, collection, existingLines, correctionReason], () => { requestKey = '' }, { deep: true, flush: 'sync' })
function loadOriginal(receipt: EditableReceipt) {
  originalReceipt.value = receipt
  existingLines.value = receipt.existingLines.map(line => ({ ...line, parts: line.parts.map(part => ({ ...part, amount: part.amount / 100 })) }))
  Object.assign(collection, { receivedOn: receipt.receivedOn, method: receipt.method, reference: receipt.reference, notes: receipt.notes })
}
if (editing) {
  try { loadOriginal(await $fetch<EditableReceipt>(`/api/receipt-edits/${props.sourceCollectionId ? 'collection' : 'payment'}/${props.sourceCollectionId || props.sourcePaymentId}`)) }
  catch (cause) { receiptLoadError.value = cause }
  finally { receiptPending.value = false }
}
watch(() => data.value, value => {
  if (initialized || !value) return
  const assignment = value.assignments.find((item: any) => item.frequency === 'monthly') || value.assignments[0]
  if (assignment) { tuition.assignmentId = assignment.id; chooseAssignment() }
  initialized = true
}, { immediate: true })
const assignmentOptions = computed(() => (data.value?.assignments || []).map((item: any) => ({ label: item.label, value: item.id })))
const gradingOptions = computed(() => [{ label: 'Other grading fee', value: 0 }, ...(data.value?.gradings || []).filter((item: any) => item.outstanding > 0).map((item: any) => ({ label: item.label, value: item.id }))])
const payableBookings = computed(() => (data.value?.bookings || []).filter((item: any) => item.outstanding > 0 && !['cancelled', 'waitlisted'].includes(item.status)))
const bookingOptions = computed(() => payableBookings.value.map((item: any) => ({ label: `${item.eventName} - ${item.reference} - ${format(item.outstanding)} due`, value: item.id })))
const feeOptions = computed(() => [
  ...(data.value?.categories || []).filter((item: any) => item.value !== 'tuition').map((item: any) => ({ label: item.label, value: `category:${item.value}` })),
  ...(data.value?.plans || []).filter((item: any) => item.category !== 'camp' && (item.category !== 'tuition' || item.frequency === 'one-time')).map((item: any) => ({ label: item.name, value: `plan:${item.id}` })),
  ...(data.value?.charges || []).filter((item: any) => !item.eventBookingId && item.outstanding > 0).map((item: any) => ({ label: `${item.label} ? ${format(item.outstanding)} due`, value: `charge:${item.id}` })),
  ...(data.value?.gradings || []).filter((item: any) => item.outstanding > 0).map((item: any) => ({ label: `${item.label} ? grading ? ${format(item.outstanding)} due`, value: `grading:${item.id}` })),
  ...payableBookings.value.map((item: any) => ({ label: `${item.eventName} - ${item.reference} - ${format(item.outstanding)} due`, value: `booking:${item.id}` })),
])
const total = computed(() => existingLines.value.reduce((sum, line) => sum + line.parts.reduce((partSum, part) => partSum + minor(part.amount), 0), 0) + rows.value.reduce((sum, row) => sum + minor(row.amount), 0) + (includeMonthly.value ? minor(tuition.amount) : 0))
function minor(value?: number) { return Math.round((Number(value) || 0) * 100) }
function format(amount: number) { return new Intl.NumberFormat('en-IN', { style: 'currency', currency: data.value?.currency || 'INR' }).format((amount || 0) / 100) }
function plan(row: FeeRow) { return data.value?.plans.find((item: any) => `plan:${item.id}` === row.choice) }
function category(row: FeeRow) { return plan(row)?.category || row.choice.replace('category:', '') }
function isGrading(row: FeeRow) { return category(row) === 'grading_exam' }
function isCamp(row: FeeRow) { return row.choice.startsWith('booking:') || category(row) === 'camp' }
function existingSource(row: FeeRow): any {
  if (isCamp(row)) { const booking = payableBookings.value.find((item: any) => item.id === row.bookingId); return booking ? { ...booking, label: `${booking.eventName} - ${booking.reference}` } : null }
  if (row.choice.startsWith('charge:')) return data.value?.charges.find((item: any) => item.id === Number(row.choice.slice(7)))
  const gradingId = row.choice.startsWith('grading:') ? Number(row.choice.slice(8)) : isGrading(row) ? row.gradingAttemptId : 0
  if (gradingId) return data.value?.gradings.find((item: any) => item.id === gradingId)
  return null
}
function addFee() { rows.value.push({ key: crypto.randomUUID(), choice: '', label: '', amount: undefined, gradingAttemptId: 0, bookingId: 0 }) }
function chooseMonthlyAmount() {
  const assignment = data.value?.assignments.find((item: any) => item.id === tuition.assignmentId)
  tuition.amount = assignment ? (assignment.periods.find((period: any) => period.key === tuition.billingPeriod)?.outstandingAmount ?? assignment.netAmountPerPeriod) / 100 : undefined
}
function chooseAssignment() {
  const assignment = data.value?.assignments.find((item: any) => item.id === tuition.assignmentId)
  if (!assignment) return
  const monthIndex = (value: string) => Number(value.slice(0, 4)) * 12 + Number(value.slice(5, 7)) - 1
  const start = monthIndex(assignment.startDate)
  const selected = Math.max(start, monthIndex(tuition.billingPeriod))
  const step = ({ quarterly: 3, 'half-annually': 6, annual: 12, 'one-time': 0 } as Record<string, number>)[assignment.frequency] ?? 1
  const aligned = step ? start + Math.floor((selected - start) / step) * step : start
  tuition.billingPeriod = `${Math.floor(aligned / 12)}-${String(aligned % 12 + 1).padStart(2, '0')}`
  chooseMonthlyAmount()
}
function chooseFee(row: FeeRow) {
  row.gradingAttemptId = 0; row.bookingId = 0; row.amount = undefined
  if (isCamp(row)) { row.bookingId = row.choice.startsWith('booking:') ? Number(row.choice.slice(8)) : payableBookings.value.length === 1 ? payableBookings.value[0].id : 0; chooseBooking(row); return }
  if (isGrading(row) && gradingOptions.value.length === 2) row.gradingAttemptId = gradingOptions.value[1]!.value
  const source = existingSource(row)
  row.label = source?.label || plan(row)?.name || data.value?.categories.find((item: any) => `category:${item.value}` === row.choice)?.label || ''
  row.amount = source ? source.outstanding / 100 : plan(row) ? plan(row).amount / 100 : undefined
}
function chooseGrading(row: FeeRow) { const source = existingSource(row); row.label = source?.label || 'Grading exam'; row.amount = source ? source.outstanding / 100 : undefined }
function chooseBooking(row: FeeRow) { const source = existingSource(row); row.label = source?.label || 'Camp / event'; row.amount = source ? source.outstanding / 100 : undefined }
async function bookingSaved() { await refresh(); for (const row of rows.value.filter(isCamp)) { if (!row.bookingId && payableBookings.value.length === 1) { row.bookingId = payableBookings.value[0].id; chooseBooking(row) } }; managementVersion.value++ }
function receiptLine(row: FeeRow) {
  if (!row.choice || !minor(row.amount)) throw new Error('Choose a fee and enter its amount for every additional row.')
  const amount = minor(row.amount)
  if (isCamp(row)) { if (!existingSource(row)) throw new Error('Select a registered camp booking before receiving its payment.'); return { bookingId: row.bookingId, amount } }
  if (row.choice.startsWith('charge:')) return { chargeId: Number(row.choice.slice(7)), amount }
  if (row.choice.startsWith('grading:') || (isGrading(row) && row.gradingAttemptId)) return { gradingAttemptId: row.choice.startsWith('grading:') ? Number(row.choice.slice(8)) : row.gradingAttemptId, amount }
  return { newCharge: { key: row.key, type: category(row), label: row.label, feePlanId: plan(row)?.id }, amount }
}
async function saveReceipt() {
  if (saving.value) return
  saving.value = true; error.value = ''
  try {
    const lines: any[] = rows.value.map(receiptLine)
    if (includeMonthly.value && tuition.assignmentId && minor(tuition.amount)) lines.unshift({ assignmentId: tuition.assignmentId, billingPeriod: tuition.billingPeriod, amount: minor(tuition.amount) })
    if (!lines.length && !editing) throw new Error('Enter an amount to receive.')
    requestKey ||= crypto.randomUUID()
    if (editing) {
      if (!originalReceipt.value) throw new Error('Reload the receipt before saving.')
      const receipt = await $fetch<EditableReceipt>(`/api/receipt-edits/${originalReceipt.value.kind}/${originalReceipt.value.id}`, { method: 'PATCH', body: { ...collection, requestKey, lines, reason: correctionReason.value, version: originalReceipt.value.version, existingLines: existingLines.value.map(line => ({ key: line.key, amounts: line.parts.map(part => minor(part.amount)) })) } })
      lastReceipt.value = receipt
      loadOriginal(receipt)
      correctionReason.value = ''
    } else {
      lastReceipt.value = await $fetch(`/api/students/${props.studentId}/collections`, { method: 'POST', body: { ...collection, requestKey, lines } })
      collection.reference = ''; collection.notes = ''
    }
    rows.value = []; requestKey = ''; includeMonthly.value = !editing
    await refresh().catch(() => {})
    chooseMonthlyAmount(); managementVersion.value++; emit('saved')
  } catch (cause: any) { error.value = apiErrorMessage(cause) } finally { saving.value = false }
}
</script>
