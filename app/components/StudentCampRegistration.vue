<template>
  <section ref="panel" class="space-y-4 rounded-xl border border-primary/25 p-4" tabindex="-1">
    <h4 class="font-semibold">{{ existingOnly ? 'Link existing camp booking' : 'Register or link a camp booking' }}</h4>
    <p class="text-sm text-slate-500">{{ existingOnly ? 'Existing participation was found. Select the correct booking to connect its payments to this student.' : 'Camp payments need a booking so the participant list, camp balance and receipt stay connected. Register this student, or link their existing public booking.' }}</p>
    <UAlert v-if="error" :color="identityReview ? 'warning' : 'error'" :title="identityReview ? 'Student details need review' : 'Could not prepare camp booking'" :description="error" />
    <div v-if="!existingOnly" class="flex flex-wrap items-end gap-3">
      <UFormField label="Camp or event"><USelect v-model="registerEventId" :items="eventOptions" placeholder="Choose an event" /></UFormField>
      <UButton type="button" color="neutral" variant="outline" :disabled="!registerEventId" :loading="loadingBooking" @click="openRegistration">Register this student</UButton>
    </div>
    <p v-if="!existingOnly && !eventOptions.length" class="text-sm text-slate-500">{{ eventId ? 'Registration is closed for this camp. You can link an existing booking below.' : 'No events are open for this student\'s territory. An event administrator can open registration, or you can link an existing booking below.' }}</p>
    <form class="flex flex-wrap items-end gap-3" @submit.prevent="linkBooking">
      <UFormField label="Already registered? Booking reference"><USelect v-if="existingOnly && existingBookings?.length" v-model="existingBookingReference" :items="existingBookings.map(booking => ({ label: `${booking.reference} - ${booking.status}`, value: booking.reference }))" required placeholder="Choose the existing booking" /><UInput v-else v-model="existingBookingReference" required placeholder="EV-..." /></UFormField>
      <UButton type="submit" color="neutral" variant="outline" :loading="linkingBooking" :disabled="!!identityReview && (!identityReview.canConfirm || !identityConfirmed || identityReason.trim().length < 3)">{{ identityReview ? 'Confirm and link booking' : 'Link existing booking' }}</UButton>
      <p class="w-full text-xs text-slate-500">Enter the camp booking reference beginning EV-. If student details differ, an event administrator can review them before linking. Group bookings are managed in the event workspace.</p>
      <div v-if="identityReview" class="w-full space-y-3 rounded-lg border border-amber-300 p-3" data-booking-identity-review>
        <h5 class="font-semibold">Review student details</h5>
        <div class="overflow-x-auto"><table class="w-full text-left text-sm"><thead><tr><th class="p-2">Detail</th><th class="p-2">Student profile</th><th class="p-2">Camp registration</th></tr></thead><tbody><tr v-for="field in identityFields" :key="field.key"><th class="p-2">{{ field.label }}</th><td class="p-2">{{ identityReview.profile[field.key] || 'Not supplied' }}</td><td class="p-2">{{ identityReview.registration[field.key] || 'Not supplied' }}</td></tr></tbody></table></div>
        <template v-if="identityReview.canConfirm">
          <UCheckbox v-model="identityConfirmed" label="I have verified that this registration belongs to this student." />
          <UFormField label="Reason for linking despite these differences" required><UInput v-model="identityReason" minlength="3" maxlength="500" required class="w-full" /></UFormField>
          <p class="text-xs text-slate-500">This links the existing booking and its payments. Your confirmation and reason will be recorded in the audit history.</p>
        </template>
        <p v-else class="text-sm">Ask the event administrator to review these differences, or correct the student profile and registration before linking.</p>
      </div>
    </form>
    <EventBookingForm v-if="!existingOnly && bookingDetail" :key="bookingDetail.event.id" :event="{ ...bookingDetail.event, registrationForms: bookingDetail.registrationPackages }" :students="bookingDetail.students.filter((student: any) => student.id === studentId)" :preselected-student-id="studentId" :portal="false" :can-manage="bookingDetail.canManage" :endpoint="`/api/events/${bookingDetail.event.id}`" @saved="bookingSaved" @cancel="bookingDetail = null" />
  </section>
</template>

<script setup lang="ts">
import type { EventBookingIdentityReview } from '#shared/types/events'

const props = defineProps<{ studentId: number, events: any[], eventId?: number, existingOnly?: boolean, existingBookings?: Array<{ reference: string, status: string }> }>()
const emit = defineEmits<{ saved: [booking: any] }>()
const panel = ref<HTMLElement>()
const error = ref('')
const registerEventId = ref<number>()
const bookingDetail = ref<any>(null)
const loadingBooking = ref(false)
const existingBookingReference = ref('')
const linkingBooking = ref(false)
const identityReview = ref<EventBookingIdentityReview | null>(null)
const identityConfirmed = ref(false)
const identityReason = ref('')
const identityFields = [{ key: 'name', label: 'Name' }, { key: 'dateOfBirth', label: 'Date of birth' }, { key: 'membershipNumber', label: 'Membership number' }] as const
watch([existingBookingReference, () => props.studentId, () => props.eventId], () => { identityReview.value = null; identityConfirmed.value = false; identityReason.value = ''; error.value = '' })
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
const eventOptions = computed(() => props.events.filter(event => (!props.eventId || event.id === props.eventId) && event.status === 'open' && event.registrationDeadline >= today).map(event => ({ label: event.name, value: event.id })))
async function openRegistration() {
  if (!registerEventId.value) return
  loadingBooking.value = true; error.value = ''
  try { bookingDetail.value = await $fetch(`/api/events/${registerEventId.value}`) } catch (cause) { error.value = apiErrorMessage(cause) } finally { loadingBooking.value = false }
}
function bookingSaved(booking: any) { bookingDetail.value = null; emit('saved', booking) }
async function linkBooking() {
  if (linkingBooking.value || (identityReview.value && (!identityReview.value.canConfirm || !identityConfirmed.value || identityReason.value.trim().length < 3))) return
  linkingBooking.value = true; error.value = ''
  try {
    const booking = await $fetch(`/api/students/${props.studentId}/event-bookings/link`, { method: 'POST', body: { reference: existingBookingReference.value.trim(), eventId: props.eventId, reason: identityReview.value ? identityReason.value.trim() : 'Administrator linked the existing registration from this student profile', identityReviewToken: identityReview.value?.token } })
    existingBookingReference.value = ''; bookingSaved(booking)
  } catch (cause) {
    error.value = apiErrorMessage(cause)
    const review = (cause as { data?: { data?: { identityReview?: EventBookingIdentityReview } } }).data?.data?.identityReview
    if (review) { identityReview.value = review; identityConfirmed.value = false; identityReason.value = '' }
  } finally { linkingBooking.value = false }
}
async function open(eventId?: number) {
  panel.value?.scrollIntoView({ behavior: 'smooth', block: 'center' }); panel.value?.focus({ preventScroll: true })
  if (!props.existingOnly && eventId && eventOptions.value.some(option => option.value === eventId)) { registerEventId.value = eventId; await openRegistration() }
}
defineExpose({ open })
</script>
