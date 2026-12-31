<template>
  <UCard>
    <template #header><div><h3 class="font-semibold">Manage fees and refunds</h3><p class="mt-1 text-sm text-slate-500">Correct regular student charges and record regular fee refunds.</p><p v-if="sourcePaymentId || sourceCollectionId" class="mt-2 text-sm text-primary">New charges will be linked to the selected original receipt.</p></div></template>
    <USkeleton v-if="pending" class="h-32" />
    <UAlert v-else-if="loadError" color="error" title="Could not load student fees" :description="loadError.data?.statusMessage || loadError.message" />
    <template v-else-if="data">
      <UAlert v-if="error" class="mb-4" color="error" title="Could not save" :description="error" />
      <template v-if="data.canManage">
        <form class="mb-6 grid gap-3 rounded-xl border border-slate-200 p-4 sm:grid-cols-2 dark:border-slate-800" @submit.prevent="saveCharge">
          <UFormField label="Fee" required class="sm:col-span-2"><USelectMenu v-model="feeChoice" value-key="value" :items="feeOptions" placeholder="Search regular student fees" class="w-full" @update:model-value="chooseFee" /></UFormField>
          <UFormField label="Description" required><UInput v-model="chargeForm.label" maxlength="200" required class="w-full" /></UFormField>
          <UFormField label="Charge amount" required><UInput v-model.number="chargeForm.amount" type="number" min="0" step="0.01" required class="w-full" /></UFormField>
          <UFormField label="Reason" required class="sm:col-span-2"><UInput v-model="chargeForm.reason" minlength="3" maxlength="500" required placeholder="Reason for this addition or correction" class="w-full" /></UFormField>
          <div class="flex gap-2 sm:col-span-2"><UButton type="submit" :loading="saving">{{ editingCharge ? 'Save correction' : 'Add charge' }}</UButton><UButton v-if="editingCharge" type="button" color="neutral" variant="ghost" @click="resetCharge">Cancel</UButton></div>
          <p class="text-xs text-slate-500 sm:col-span-2">Adding a charge updates the balance. Use Create receipt above to receive payment for this balance.</p>
        </form>
      </template>
      <div class="overflow-x-auto"><table class="w-full text-left text-sm"><thead><tr class="border-b border-slate-200 dark:border-slate-800"><th class="p-2">Fee</th><th class="p-2">Charge</th><th class="p-2">Paid</th><th class="p-2">Due</th><th class="p-2">Actions</th></tr></thead><tbody>
        <tr v-for="row in chargeRows" :key="row.key" class="border-b border-slate-100 dark:border-slate-800"><td class="p-2"><p>{{ row.label }}</p><p v-if="row.version" class="text-xs text-slate-500">Revision {{ row.version }}</p></td><td class="p-2">{{ format(row.amount) }}</td><td class="p-2">{{ format(row.paid) }}</td><td class="p-2">{{ format(row.outstanding) }}</td><td class="p-2"><UButton v-if="data.canManage && row.id && !row.eventBookingId" size="xs" color="neutral" variant="ghost" @click="editCharge(row)">Edit</UButton></td></tr>
        <tr v-if="!chargeRows.length"><td colspan="5" class="p-5 text-center text-slate-500">No regular additional fees.</td></tr>
      </tbody></table></div>
      <section v-if="regularCollections.length" class="mt-7 space-y-4"><h4 class="font-semibold">Receipt history</h4><div v-for="receipt in regularCollections" :key="receipt.id" class="rounded-xl border border-slate-200 p-4 dark:border-slate-800"><div class="flex flex-wrap justify-between gap-3"><div><p class="font-medium">{{ receipt.receiptNumber }} · {{ format(receipt.amount) }}</p><p class="text-sm text-slate-500">{{ receipt.receivedOn }} · {{ receipt.method }}</p></div><UButton :href="`/api/fee-collections/${receipt.id}/receipt`" external size="sm" variant="soft">PDF</UButton></div><div v-for="(allocation, index) in receipt.allocations" :key="index" class="mt-3 flex flex-wrap justify-between gap-2 text-sm"><p>{{ allocation.eventId ? 'Historical event portion - ' : '' }}{{ allocation.label }}: {{ format(allocation.amount) }}<span v-if="allocation.refunded" class="text-red-600"> · refunded {{ format(allocation.refunded) }}</span></p><UButton v-if="allocation.eventId" :to="{ path: `/events/${allocation.eventId}`, query: { tab: 'finance' } }" size="xs" variant="ghost">Event finance</UButton><UButton v-if="data.canManage && allocation.refundable && !allocation.eventId" size="xs" color="neutral" variant="ghost" @click="beginRefund(receipt.id, Number(index), allocation.refundable)">Refund</UButton></div></div></section>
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
const saving = ref(false); const refunding = ref(false)
const feeChoice = ref('category:miscellaneous')
const chargeForm = reactive({ label: '', amount: undefined as number | undefined, reason: '' })
const editingCharge = ref<any>(null)
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
const methods = [{ label: 'Cash', value: 'cash' }, { label: 'Bank transfer / UPI', value: 'bank_transfer' }, { label: 'Card', value: 'card' }, { label: 'Other', value: 'other' }]
const refund = reactive({ receiptId: 0, allocationIndex: 0, amount: 0, refundedOn: today, method: 'cash', reason: '', requestKey: '' })
const feeOptions = computed(() => [
  ...(data.value?.categories || []).filter((item: any) => !['tuition', 'camp'].includes(item.value)).map((item: any) => ({ label: item.label, value: `category:${item.value}` })),
  ...(data.value?.plans || []).filter((plan: any) => plan.category !== 'camp').map((plan: any) => ({ label: `${plan.name} - ${format(plan.amount)}${plan.category === 'tuition' && plan.frequency !== 'one-time' ? ' - assign as a tuition plan' : ''}`, value: `plan:${plan.id}`, disabled: plan.category === 'tuition' && plan.frequency !== 'one-time' })),
  ...(editingCharge.value?.feePlanId && !data.value?.plans.some((plan: any) => plan.id === editingCharge.value.feePlanId) ? [{ label: `${editingCharge.value.label} (previously charged)`, value: `plan:${editingCharge.value.feePlanId}` }] : []),
])
const chargeRows = computed(() => (data.value?.charges || []).filter((charge: any) => !charge.eventBookingId).map((charge: any) => ({ ...charge, key: `charge:${charge.id}` })))
const regularCollections = computed(() => (data.value?.collections || []).filter((receipt: any) => receipt.allocations.some((allocation: any) => allocation.paymentId)))
function minor(value?: number) { return Math.round((Number(value) || 0) * 100) }
function format(amount: number) { return new Intl.NumberFormat('en-IN', { style: 'currency', currency: data.value?.currency || 'INR' }).format((amount || 0) / 100) }
function message(cause: any) { return cause.data?.statusMessage || cause.message || 'Please try again.' }
async function updated() { await refresh(); emit('saved') }
function resetCharge() { editingCharge.value = null; feeChoice.value = 'category:miscellaneous'; Object.assign(chargeForm, { label: '', amount: undefined, reason: '' }) }
function chooseFee() {
  const plan = (data.value?.plans || []).find((plan: any) => `plan:${plan.id}` === feeChoice.value)
  chargeForm.label = plan?.name || data.value?.categories.find((item: any) => `category:${item.value}` === feeChoice.value)?.label || ''
  chargeForm.amount = plan ? plan.amount / 100 : undefined
}
function editCharge(charge: any) { editingCharge.value = charge; feeChoice.value = charge.feePlanId ? `plan:${charge.feePlanId}` : `category:${charge.type}`; Object.assign(chargeForm, { label: charge.label, amount: charge.amount / 100, reason: '' }) }
async function saveCharge() {
  saving.value = true; error.value = ''
  try {
    const plan = data.value?.plans.find((plan: any) => `plan:${plan.id}` === feeChoice.value)
    const body = { type: editingCharge.value?.type || plan?.category || feeChoice.value.slice(9), label: chargeForm.label, amount: minor(chargeForm.amount), reason: chargeForm.reason, feePlanId: plan?.id || editingCharge.value?.feePlanId || undefined, version: editingCharge.value?.version, sourcePaymentId: props.sourcePaymentId, sourceCollectionId: props.sourceCollectionId }
    const id = editingCharge.value?.id
    if (id) await $fetch(`/api/students/${props.studentId}/charges/${id}`, { method: 'PATCH', body })
    else await $fetch(`/api/students/${props.studentId}/charges`, { method: 'POST', body })
    resetCharge(); await updated()
  } catch (cause) { error.value = message(cause) } finally { saving.value = false }
}
function beginRefund(receiptId: number, index: number, remaining: number) { Object.assign(refund, { receiptId, allocationIndex: index, amount: remaining / 100, refundedOn: today, method: 'cash', reason: '', requestKey: crypto.randomUUID() }) }
async function saveRefund() {
  refunding.value = true; error.value = ''
  try { await $fetch(`/api/fee-collections/${refund.receiptId}/refunds`, { method: 'POST', body: { ...refund, amount: minor(refund.amount) } }); refund.receiptId = 0; await updated() } catch (cause) { error.value = message(cause) } finally { refunding.value = false }
}
</script>
