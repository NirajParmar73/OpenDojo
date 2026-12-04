<template>
  <UCard>
    <template #header><div><h3 class="font-semibold">Charges and collections</h3><p class="mt-1 text-sm text-slate-500">Add fees, collect a deposit or balance, and download a combined receipt.</p><p v-if="sourcePaymentId || sourceCollectionId" class="mt-2 text-sm text-primary">New charges will be linked to the selected original receipt.</p></div></template>
    <USkeleton v-if="pending" class="h-32" />
    <UAlert v-else-if="loadError" color="error" title="Could not load student fees" :description="loadError.data?.statusMessage || loadError.message" />
    <template v-else-if="data">
      <UAlert v-if="error" class="mb-4" color="error" title="Could not save" :description="error" />
      <template v-if="data.canManage">
        <form class="mb-6 grid gap-3 rounded-xl border border-slate-200 p-4 sm:grid-cols-2 dark:border-slate-800" @submit.prevent="saveCharge">
          <UFormField label="Apply this fee to" class="sm:col-span-2"><USelect v-model="targetBookingId" :items="bookingFeeOptions" class="w-full" @update:model-value="resetEventFee" /></UFormField>
          <UFormField v-if="targetBookingId" label="Camp fee to add or correct" class="sm:col-span-2"><USelect v-model="eventFeeId" :items="eventFeeOptions" class="w-full" @update:model-value="chooseEventFee" /><template #help>Additional camp fees use the booking's agreed tax rate and update its event finances.</template></UFormField>
          <UFormField label="Fee" required class="sm:col-span-2"><USelectMenu v-model="feeChoice" value-key="value" :items="feeOptions" placeholder="Search all applicable fees and events" class="w-full" @update:model-value="chooseFee" /></UFormField>
          <UFormField label="Description" required><UInput v-model="chargeForm.label" :disabled="feeChoice.startsWith('booking:')" maxlength="200" required class="w-full" /></UFormField>
          <UFormField :label="targetBookingId ? 'Additional charge before tax' : 'Charge amount'" required><UInput v-model.number="chargeForm.amount" type="number" min="0" step="0.01" :disabled="feeChoice.startsWith('booking:')" required class="w-full" /></UFormField>
          <UFormField label="Reason" required class="sm:col-span-2"><UInput v-model="chargeForm.reason" minlength="3" maxlength="500" required placeholder="Reason for this addition or correction" class="w-full" /></UFormField>
          <div class="flex gap-2 sm:col-span-2"><UButton type="submit" :loading="saving" :disabled="feeChoice.startsWith('event:')">{{ editingCharge || eventFeeId !== 'new' ? 'Save correction' : 'Add charge' }}</UButton><UButton v-if="editingCharge || eventFeeId !== 'new'" type="button" color="neutral" variant="ghost" @click="resetCharge">Cancel</UButton></div>
          <p class="text-xs text-slate-500 sm:col-span-2">Adding a charge updates the balance. Record a collection below when money is received.</p>
        </form>
        <div class="mb-5 flex flex-wrap items-end gap-3"><UFormField label="Register for a camp or event"><USelect v-model="registerEventId" :items="eventOptions" placeholder="Choose an event" /></UFormField><UButton color="neutral" variant="outline" :disabled="!registerEventId" :loading="loadingBooking" @click="openRegistration">Register this student</UButton></div>
        <form class="mb-5 flex flex-wrap items-end gap-3" @submit.prevent="linkBooking"><UFormField label="Already registered publicly? Booking reference"><UInput v-model="existingBookingReference" required placeholder="EV-..." /></UFormField><UButton type="submit" color="neutral" variant="outline" :loading="linkingBooking">Link existing booking</UButton><p class="w-full text-xs text-slate-500">The single registered student's name and birth date must match this profile. Group bookings remain managed in the event workspace.</p></form>
        <div v-if="bookingDetail" class="mb-6"><EventBookingForm :key="bookingDetail.event.id" :event="{ ...bookingDetail.event, registrationForms: bookingDetail.registrationPackages }" :students="bookingDetail.students.filter((student: any) => student.id === studentId)" :preselected-student-id="studentId" :portal="false" :can-manage="bookingDetail.canManage" :endpoint="`/api/events/${bookingDetail.event.id}`" @saved="bookingSaved" @cancel="bookingDetail = null" /></div>
      </template>
      <div class="overflow-x-auto"><table class="w-full text-left text-sm"><thead><tr class="border-b border-slate-200 dark:border-slate-800"><th class="p-2">Collect</th><th class="p-2">Fee</th><th class="p-2">Charge</th><th class="p-2">Paid</th><th class="p-2">Due</th><th class="p-2">Received now</th><th class="p-2">Actions</th></tr></thead><tbody>
        <tr v-for="row in chargeRows" :key="row.key" class="border-b border-slate-100 dark:border-slate-800"><td class="p-2"><UCheckbox v-if="data.canManage && row.outstanding > 0" :model-value="chosen.includes(row.key)" :aria-label="`Collect ${row.label}`" @update:model-value="toggleCharge(row)" /></td><td class="p-2"><p>{{ row.label }}</p><p v-if="row.version" class="text-xs text-slate-500">Revision {{ row.version }}</p></td><td class="p-2">{{ format(row.amount) }}</td><td class="p-2">{{ format(row.paid) }}</td><td class="p-2">{{ format(row.outstanding) }}</td><td class="p-2"><UInput v-if="chosen.includes(row.key)" v-model.number="received[row.key]" type="number" min="0.01" :max="row.outstanding / 100" step="0.01" aria-label="Amount received" class="w-28" /></td><td class="p-2"><UButton v-if="data.canManage && row.id && !row.eventBookingId" size="xs" color="neutral" variant="ghost" @click="editCharge(row)">Edit</UButton><UButton v-if="data.canManage && row.eventId" size="xs" color="neutral" variant="ghost" @click="editCampFees(row)">Camp fees</UButton><UButton v-if="row.eventId" :to="`/events/${row.eventId}`" size="xs" color="neutral" variant="ghost">Booking</UButton></td></tr>
        <tr v-if="!chargeRows.length"><td colspan="7" class="p-5 text-center text-slate-500">No additional fees or event bookings.</td></tr>
      </tbody></table></div>
      <form v-if="data.canManage" class="mt-5 grid gap-4 sm:grid-cols-2" @submit.prevent="collect">
        <UFormField label="Include tuition"><USelect v-model="tuition.assignmentId" :items="assignmentOptions" class="w-full" @update:model-value="chooseAssignment" /></UFormField>
        <UFormField v-if="tuition.assignmentId" label="Tuition received"><UInput v-model.number="tuition.amount" type="number" min="0" step="0.01" class="w-full" /></UFormField>
        <UFormField v-if="tuition.assignmentId" label="Fee period begins" required><UInput v-model="tuition.billingPeriod" type="month" required class="w-full" /></UFormField>
        <UFormField label="Received on" required><UInput v-model="collection.receivedOn" type="date" :max="today" required class="w-full" /></UFormField>
        <UFormField label="Payment method" required><USelect v-model="collection.method" :items="methods" required class="w-full" /></UFormField>
        <UFormField label="Reference"><UInput v-model="collection.reference" maxlength="200" class="w-full" /></UFormField>
        <UFormField label="Notes"><UInput v-model="collection.notes" maxlength="2000" class="w-full" /></UFormField>
        <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-primary/5 p-4 sm:col-span-2"><p class="font-semibold">Total received now: {{ format(collectionTotal) }}</p><UButton type="submit" :loading="collecting" :disabled="!collectionTotal">Record collection</UButton></div>
      </form>
      <section v-if="data.collections.length" class="mt-7 space-y-4"><h4 class="font-semibold">Collection receipts</h4><div v-for="receipt in data.collections" :key="receipt.id" class="rounded-xl border border-slate-200 p-4 dark:border-slate-800"><div class="flex flex-wrap justify-between gap-3"><div><p class="font-medium">{{ receipt.receiptNumber }} · {{ format(receipt.amount) }}</p><p class="text-sm text-slate-500">{{ receipt.receivedOn }} · {{ receipt.method }}</p></div><UButton :href="`/api/fee-collections/${receipt.id}/receipt`" external size="sm" variant="soft">PDF</UButton></div><div v-for="(allocation, index) in receipt.allocations" :key="index" class="mt-3 flex flex-wrap justify-between gap-2 text-sm"><p>{{ allocation.label }}: {{ format(allocation.amount) }}<span v-if="allocation.refunded" class="text-red-600"> · refunded {{ format(allocation.refunded) }}</span></p><UButton v-if="data.canManage && allocation.refundable" size="xs" color="neutral" variant="ghost" @click="beginRefund(receipt.id, Number(index), allocation.refundable)">Refund</UButton></div></div></section>
      <form v-if="refund.receiptId" class="mt-4 grid gap-3 rounded-xl border border-amber-300 p-4 sm:grid-cols-2" @submit.prevent="saveRefund"><UFormField label="Refund amount" required><UInput v-model.number="refund.amount" type="number" min="0.01" step="0.01" required /></UFormField><UFormField label="Refund date" required><UInput v-model="refund.refundedOn" type="date" :max="today" required /></UFormField><UFormField label="Refund method"><USelect v-model="refund.method" :items="methods" /></UFormField><UFormField label="Reason" required><UInput v-model="refund.reason" minlength="3" maxlength="500" required /></UFormField><div class="flex gap-2"><UButton type="submit" color="warning" :loading="refunding">Record refund</UButton><UButton type="button" color="neutral" variant="ghost" @click="refund.receiptId = 0; void 0">Cancel</UButton></div></form>
      <details v-if="data.revisions.length" class="mt-5 text-sm"><summary class="cursor-pointer font-medium">Fee correction history</summary><ul class="mt-3 space-y-2"><li v-for="revision in data.revisions" :key="revision.id">{{ revision.label }} · revision {{ revision.version }} · {{ format(revision.amount) }} · {{ revision.reason }}</li></ul></details>
    </template>
  </UCard>
</template>

<script setup lang="ts">
const props = defineProps<{ studentId: number, sourcePaymentId?: number, sourceCollectionId?: number }>()
const emit = defineEmits<{ saved: [] }>()
const { data, pending, error: loadError, refresh } = await useFetch<any>(() => `/api/students/${props.studentId}/collections`)
const error = ref('')
const saving = ref(false); const collecting = ref(false); const refunding = ref(false)
const feeChoice = ref('category:miscellaneous')
const chargeForm = reactive({ label: '', amount: undefined as number | undefined, reason: '' })
const editingCharge = ref<any>(null)
const targetBookingId = ref(0)
const eventFeeId = ref('new')
const chosen = ref<string[]>([])
const received = reactive<Record<string, number | undefined>>({})
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
const tuition = reactive({ assignmentId: 0, amount: undefined as number | undefined, billingPeriod: today.slice(0, 7) })
const collection = reactive({ receivedOn: today, method: 'cash', reference: '', notes: '' })
const methods = [{ label: 'Cash', value: 'cash' }, { label: 'Bank transfer / UPI', value: 'bank_transfer' }, { label: 'Card', value: 'card' }, { label: 'Other', value: 'other' }]
const registerEventId = ref<number | undefined>()
const bookingDetail = ref<any>(null); const loadingBooking = ref(false)
const existingBookingReference = ref(''); const linkingBooking = ref(false)
const refund = reactive({ receiptId: 0, allocationIndex: 0, amount: 0, refundedOn: today, method: 'cash', reason: '', requestKey: '' })
let collectionKey = ''
watch([chosen, received, tuition, collection], () => { collectionKey = '' }, { deep: true })
const feeOptions = computed(() => [
  ...(data.value?.categories || []).filter((item: any) => targetBookingId.value || !['tuition', 'camp'].includes(item.value)).map((item: any) => ({ label: item.label, value: `category:${item.value}` })),
  ...(data.value?.plans || []).map((plan: any) => ({ label: `${plan.name} · ${format(plan.amount)}${plan.category === 'tuition' && plan.frequency !== 'one-time' ? ' · assign as a tuition plan' : ''}`, value: `plan:${plan.id}`, disabled: plan.category === 'tuition' && plan.frequency !== 'one-time' })),
  ...(editingCharge.value?.feePlanId && !data.value?.plans.some((plan: any) => plan.id === editingCharge.value.feePlanId) ? [{ label: `${editingCharge.value.label} (previously charged)`, value: `plan:${editingCharge.value.feePlanId}` }] : []),
  ...(data.value?.events || []).filter((event: any) => event.status === 'open' && event.registrationDeadline >= today).map((event: any) => ({ label: `Register · ${event.name}`, value: `event:${event.id}` })),
  ...(data.value?.bookings || []).filter((booking: any) => !data.value?.charges.some((charge: any) => charge.eventBookingId === booking.id)).map((booking: any) => ({ label: `${booking.eventName} · ${booking.reference}`, value: `booking:${booking.id}` })),
])
const eventOptions = computed(() => (data.value?.events || []).filter((event: any) => event.status === 'open' && event.registrationDeadline >= today).map((event: any) => ({ label: event.name, value: event.id })))
const bookingFeeOptions = computed(() => [{ label: 'General student fee', value: 0 }, ...(data.value?.bookings || []).filter((booking: any) => !['cancelled', 'waitlisted'].includes(booking.status)).map((booking: any) => ({ label: `${booking.eventName} · ${booking.reference}`, value: booking.id }))])
const targetBooking = computed(() => data.value?.bookings.find((booking: any) => booking.id === targetBookingId.value))
const eventFeeOptions = computed(() => [{ label: 'Add a new camp fee', value: 'new' }, ...(targetBooking.value?.additionalFees || []).map((fee: any) => ({ label: `${fee.label} · revision ${fee.version}`, value: fee.id }))])
const assignmentOptions = computed(() => [{ label: 'No tuition in this collection', value: 0 }, ...(data.value?.assignments || []).map((assignment: any) => ({ label: `${assignment.label} · ${format(assignment.outstandingAmount)} due`, value: assignment.id }))])
const chargeRows = computed(() => [...(data.value?.charges || []).map((charge: any) => ({ ...charge, key: `charge:${charge.id}` })), ...(data.value?.bookings || []).filter((booking: any) => !data.value?.charges.some((charge: any) => charge.eventBookingId === booking.id)).map((booking: any) => ({ key: `booking:${booking.id}`, bookingId: booking.id, eventId: booking.eventId, label: `${booking.eventName} · ${booking.reference}`, amount: booking.total, paid: booking.paid, outstanding: booking.outstanding }))])
const collectionTotal = computed(() => chosen.value.reduce((sum, key) => sum + minor(received[key]), 0) + (tuition.assignmentId ? minor(tuition.amount) : 0))
function minor(value?: number) { return Math.round((Number(value) || 0) * 100) }
function format(amount: number) { return new Intl.NumberFormat('en-IN', { style: 'currency', currency: data.value?.currency || 'INR' }).format((amount || 0) / 100) }
function message(cause: any) { return cause.data?.statusMessage || cause.message || 'Please try again.' }
async function updated() { await refresh(); emit('saved') }
function resetCharge() { editingCharge.value = null; targetBookingId.value = 0; eventFeeId.value = 'new'; feeChoice.value = 'category:miscellaneous'; Object.assign(chargeForm, { label: '', amount: undefined, reason: '' }) }
function resetEventFee() { editingCharge.value = null; eventFeeId.value = 'new'; if (targetBookingId.value && (feeChoice.value.startsWith('booking:') || feeChoice.value.startsWith('event:'))) feeChoice.value = 'category:miscellaneous' }
function chooseEventFee() { const fee = targetBooking.value?.additionalFees.find((fee: any) => fee.id === eventFeeId.value); if (fee) { feeChoice.value = `category:${fee.type}`; Object.assign(chargeForm, { label: fee.label, amount: fee.amount / 100, reason: '' }) } }
function chooseFee() {
  if (feeChoice.value.startsWith('event:')) { targetBookingId.value = 0; registerEventId.value = Number(feeChoice.value.slice(6)); openRegistration(); return }
  if (feeChoice.value.startsWith('booking:')) { targetBookingId.value = 0; eventFeeId.value = 'new'; editingCharge.value = null }
  const plan = (data.value?.plans || []).find((plan: any) => `plan:${plan.id}` === feeChoice.value)
  const booking = (data.value?.bookings || []).find((booking: any) => `booking:${booking.id}` === feeChoice.value)
  if (plan) { chargeForm.label = plan.name; chargeForm.amount = plan.amount / 100 }
  else if (booking) { chargeForm.label = `${booking.eventName} - ${booking.reference}`; chargeForm.amount = booking.total / 100 }
  else chargeForm.label = data.value?.categories.find((item: any) => `category:${item.value}` === feeChoice.value)?.label || ''
}
function editCharge(charge: any) { targetBookingId.value = 0; eventFeeId.value = 'new'; editingCharge.value = charge; feeChoice.value = charge.feePlanId ? `plan:${charge.feePlanId}` : `category:${charge.type}`; Object.assign(chargeForm, { label: charge.label, amount: charge.amount / 100, reason: '' }) }
function editCampFees(row: any) { targetBookingId.value = row.eventBookingId || row.bookingId; resetEventFee(); feeChoice.value = 'category:miscellaneous'; Object.assign(chargeForm, { label: '', amount: undefined, reason: '' }) }
async function saveCharge() {
  saving.value = true; error.value = ''
  try {
    const plan = data.value?.plans.find((plan: any) => `plan:${plan.id}` === feeChoice.value)
    const bookingId = feeChoice.value.startsWith('booking:') ? Number(feeChoice.value.slice(8)) : undefined
    const body = { type: bookingId ? 'camp' : editingCharge.value?.type || plan?.category || feeChoice.value.slice(9), label: chargeForm.label, amount: minor(chargeForm.amount), reason: chargeForm.reason, feePlanId: plan?.id || editingCharge.value?.feePlanId || undefined, eventBookingId: bookingId, version: editingCharge.value?.version, sourcePaymentId: props.sourcePaymentId, sourceCollectionId: props.sourceCollectionId }
    if (targetBookingId.value) {
      await $fetch(`/api/students/${props.studentId}/event-bookings/${targetBookingId.value}/fees`, { method: 'POST', body: { ...body, version: targetBooking.value.version, feeId: eventFeeId.value === 'new' ? undefined : eventFeeId.value } })
      resetCharge(); await updated(); return
    }
    const id = editingCharge.value?.id
    if (id) await $fetch(`/api/students/${props.studentId}/charges/${id}`, { method: 'PATCH', body })
    else await $fetch(`/api/students/${props.studentId}/charges`, { method: 'POST', body })
    resetCharge(); await updated()
  } catch (cause) { error.value = message(cause) } finally { saving.value = false }
}
function toggleCharge(row: any) { if (chosen.value.includes(row.key)) chosen.value = chosen.value.filter(key => key !== row.key); else { chosen.value.push(row.key); received[row.key] = row.outstanding / 100 } collectionKey = '' }
function chooseAssignment() { const assignment = data.value?.assignments.find((assignment: any) => assignment.id === tuition.assignmentId); tuition.amount = assignment?.outstandingAmount ? assignment.outstandingAmount / 100 : undefined; if (assignment) tuition.billingPeriod = (assignment.lastDueDate || assignment.startDate).slice(0, 7) }
async function collect() {
  collecting.value = true; error.value = ''
  try {
    const lines = chosen.value.map(key => ({ [key.startsWith('booking:') ? 'bookingId' : 'chargeId']: Number(key.split(':')[1]), amount: minor(received[key]) }))
    if (tuition.assignmentId && minor(tuition.amount)) lines.push({ assignmentId: tuition.assignmentId, billingPeriod: tuition.billingPeriod, amount: minor(tuition.amount) } as any)
    collectionKey ||= crypto.randomUUID()
    await $fetch(`/api/students/${props.studentId}/collections`, { method: 'POST', body: { ...collection, requestKey: collectionKey, lines } })
    chosen.value = []; tuition.assignmentId = 0; tuition.amount = undefined; collectionKey = ''; await updated()
  } catch (cause) { error.value = message(cause) } finally { collecting.value = false }
}
async function openRegistration() {
  if (!registerEventId.value) return
  loadingBooking.value = true; error.value = ''
  try { bookingDetail.value = await $fetch(`/api/events/${registerEventId.value}`) } catch (cause) { error.value = message(cause) } finally { loadingBooking.value = false }
}
async function bookingSaved(booking: any) { bookingDetail.value = null; await updated(); feeChoice.value = `booking:${booking.id}`; chooseFee(); chargeForm.reason = 'Event registration added to student fees' }
async function linkBooking() {
  linkingBooking.value = true; error.value = ''
  try { const booking = await $fetch(`/api/students/${props.studentId}/event-bookings/link`, { method: 'POST', body: { reference: existingBookingReference.value.trim(), reason: 'Administrator linked the existing registration from this student profile' } }); existingBookingReference.value = ''; await bookingSaved(booking) } catch (cause) { error.value = message(cause) } finally { linkingBooking.value = false }
}
function beginRefund(receiptId: number, index: number, remaining: number) { Object.assign(refund, { receiptId, allocationIndex: index, amount: remaining / 100, refundedOn: today, method: 'cash', reason: '', requestKey: crypto.randomUUID() }) }
async function saveRefund() {
  refunding.value = true; error.value = ''
  try { await $fetch(`/api/fee-collections/${refund.receiptId}/refunds`, { method: 'POST', body: { ...refund, amount: minor(refund.amount) } }); refund.receiptId = 0; await updated() } catch (cause) { error.value = message(cause) } finally { refunding.value = false }
}
</script>
