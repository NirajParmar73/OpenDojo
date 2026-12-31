<template>
  <details v-if="eligibleBookings.length" class="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
    <summary class="cursor-pointer font-semibold">Add or correct a participant charge</summary>
    <p class="mt-3 text-sm text-slate-500">Equipment, accommodation and other extras stay on this event booking, including for outside participants. Saving a charge changes the balance; collect the payment separately above.</p>
    <form class="mt-4 grid gap-3 sm:grid-cols-2" @submit.prevent="save">
      <UFormField label="Booking" required><USelect v-model="bookingId" :items="eligibleBookings.map(booking => ({ label: `${booking.reference} - ${booking.attendees[0]?.name}`, value: booking.id }))" class="w-full" @update:model-value="reset" /></UFormField>
      <UFormField label="Charge"><USelect v-model="feeId" :items="[{ label: 'Add a new charge', value: 'new' }, ...(booking?.additionalFees || []).map((fee: any) => ({ label: `${fee.label} - revision ${fee.version}`, value: fee.id }))]" class="w-full" @update:model-value="chooseFee" /></UFormField>
      <UFormField label="Category" required><USelect v-model="form.type" :items="categories" class="w-full" /></UFormField>
      <UFormField label="Description" required><UInput v-model="form.label" required maxlength="200" class="w-full" /></UFormField>
      <UFormField :label="`Amount before tax (${currency})`" required><UInput v-model.number="form.amount" type="number" min="0" step="0.01" required class="w-full" /></UFormField>
      <UFormField label="Reason" required><UInput v-model="form.reason" minlength="3" maxlength="500" required class="w-full" /></UFormField>
      <p v-if="booking" class="text-xs text-slate-500 sm:col-span-2">Uses the booking's agreed tax rate of {{ booking.prices.taxBps / 100 }}%.</p>
      <UAlert v-if="error" color="error" :title="error" class="sm:col-span-2" />
      <div><UButton type="submit" :loading="saving" :disabled="!booking">Save event charge</UButton></div>
    </form>
  </details>
</template>
<script setup lang="ts">
import { feeCategoryOptions } from '#shared/types/finance'
import type { AdditionalFeeType } from '#shared/types/finance'
const props = defineProps<{ bookings: any[], endpoint: string, currency: string }>()
const emit = defineEmits<{ changed: [] }>()
const eligibleBookings = computed(() => props.bookings.filter(booking => !['cancelled', 'waitlisted'].includes(booking.status)))
const bookingId = ref<number | undefined>(undefined)
const booking = computed(() => eligibleBookings.value.find(item => item.id === bookingId.value))
const feeId = ref('new')
const form = reactive<{ type: AdditionalFeeType, label: string, amount: number | undefined, reason: string }>({ type: 'miscellaneous', label: '', amount: undefined, reason: '' })
const categories = feeCategoryOptions.filter(item => !['tuition', 'camp'].includes(item.value))
const saving = ref(false); const error = ref('')
function reset() { feeId.value = 'new'; Object.assign(form, { type: 'miscellaneous', label: '', amount: undefined, reason: '' }); error.value = '' }
function chooseFee() { const fee = booking.value?.additionalFees.find((item: any) => item.id === feeId.value); if (fee) Object.assign(form, { type: fee.type, label: fee.label, amount: fee.amount / 100, reason: '' }); else reset() }
async function save() {
  if (!booking.value) return
  saving.value = true; error.value = ''
  try { await $fetch(`${props.endpoint}/bookings/${booking.value.id}/fees`, { method: 'POST', body: { ...form, amount: Math.round(Number(form.amount) * 100), version: booking.value.version, feeId: feeId.value === 'new' ? undefined : feeId.value } }); reset(); emit('changed') }
  catch (cause) { error.value = apiErrorMessage(cause) } finally { saving.value = false }
}
</script>
