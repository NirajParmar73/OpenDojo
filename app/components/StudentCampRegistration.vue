<template>
  <section ref="panel" class="space-y-4 rounded-xl border border-primary/25 p-4" tabindex="-1">
    <h4 class="font-semibold">{{ existingOnly ? 'Link existing camp booking' : 'Register or link a camp booking' }}</h4>
    <p class="text-sm text-slate-500">{{ existingOnly ? 'Existing participation was found. Select the correct booking to connect its payments to this student.' : 'Camp payments need a booking so the participant list, camp balance and receipt stay connected. Register this student, or link their existing public booking.' }}</p>
    <UAlert v-if="error" color="error" title="Could not prepare camp booking" :description="error" />
    <div v-if="!existingOnly" class="flex flex-wrap items-end gap-3">
      <UFormField label="Camp or event"><USelect v-model="registerEventId" :items="eventOptions" placeholder="Choose an event" /></UFormField>
      <UButton type="button" color="neutral" variant="outline" :disabled="!registerEventId" :loading="loadingBooking" @click="openRegistration">Register this student</UButton>
    </div>
    <p v-if="!existingOnly && !eventOptions.length" class="text-sm text-slate-500">{{ eventId ? 'Registration is closed for this camp. You can link an existing booking below.' : 'No events are open for this student\'s territory. An event administrator can open registration, or you can link an existing booking below.' }}</p>
    <form class="flex flex-wrap items-end gap-3" @submit.prevent="linkBooking">
      <UFormField label="Already registered? Booking reference"><USelect v-if="existingOnly && existingBookings?.length" v-model="existingBookingReference" :items="existingBookings.map(booking => ({ label: `${booking.reference} - ${booking.status}`, value: booking.reference }))" required placeholder="Choose the existing booking" /><UInput v-else v-model="existingBookingReference" required placeholder="EV-..." /></UFormField>
      <UButton type="submit" color="neutral" variant="outline" :loading="linkingBooking">Link existing booking</UButton>
      <p class="w-full text-xs text-slate-500">The registered student's name and birth date must match this profile. Group bookings are managed in the event workspace.</p>
    </form>
    <EventBookingForm v-if="!existingOnly && bookingDetail" :key="bookingDetail.event.id" :event="{ ...bookingDetail.event, registrationForms: bookingDetail.registrationPackages }" :students="bookingDetail.students.filter((student: any) => student.id === studentId)" :preselected-student-id="studentId" :portal="false" :can-manage="bookingDetail.canManage" :endpoint="`/api/events/${bookingDetail.event.id}`" @saved="bookingSaved" @cancel="bookingDetail = null" />
  </section>
</template>

<script setup lang="ts">
const props = defineProps<{ studentId: number, events: any[], eventId?: number, existingOnly?: boolean, existingBookings?: Array<{ reference: string, status: string }> }>()
const emit = defineEmits<{ saved: [booking: any] }>()
const panel = ref<HTMLElement>()
const error = ref('')
const registerEventId = ref<number>()
const bookingDetail = ref<any>(null)
const loadingBooking = ref(false)
const existingBookingReference = ref('')
const linkingBooking = ref(false)
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
const eventOptions = computed(() => props.events.filter(event => (!props.eventId || event.id === props.eventId) && event.status === 'open' && event.registrationDeadline >= today).map(event => ({ label: event.name, value: event.id })))
async function openRegistration() {
  if (!registerEventId.value) return
  loadingBooking.value = true; error.value = ''
  try { bookingDetail.value = await $fetch(`/api/events/${registerEventId.value}`) } catch (cause) { error.value = apiErrorMessage(cause) } finally { loadingBooking.value = false }
}
function bookingSaved(booking: any) { bookingDetail.value = null; emit('saved', booking) }
async function linkBooking() {
  linkingBooking.value = true; error.value = ''
  try {
    const booking = await $fetch(`/api/students/${props.studentId}/event-bookings/link`, { method: 'POST', body: { reference: existingBookingReference.value.trim(), eventId: props.eventId, reason: 'Administrator linked the existing registration from this student profile' } })
    existingBookingReference.value = ''; bookingSaved(booking)
  } catch (cause) { error.value = apiErrorMessage(cause) } finally { linkingBooking.value = false }
}
async function open(eventId?: number) {
  panel.value?.scrollIntoView({ behavior: 'smooth', block: 'center' }); panel.value?.focus({ preventScroll: true })
  if (!props.existingOnly && eventId && eventOptions.value.some(option => option.value === eventId)) { registerEventId.value = eventId; await openRegistration() }
}
defineExpose({ open })
</script>
