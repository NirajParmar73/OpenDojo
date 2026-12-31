<template>
  <div>
    <USkeleton v-if="pending && !data" class="h-48" />
    <UAlert v-else-if="error" color="error" title="Could not load event finances" :description="error.message" />
    <UCard v-else>
      <template #header><div class="flex flex-wrap items-center justify-between gap-3"><div><h3 class="font-semibold">Event accounts</h3><p class="mt-1 text-sm text-slate-500">Each event has its own participant balances, receipts, supplier costs and reports. Regular fees are excluded.</p></div><UInput v-model="search" icon="i-lucide-search" placeholder="Search events" aria-label="Search event accounts" /></div></template>
      <div v-if="rows.length" class="overflow-x-auto"><table class="w-full text-left text-sm"><thead><tr><th class="p-3">Event</th><th class="p-3">Net participant payments</th><th class="p-3">Participant balances due</th><th class="p-3">Supplier balances due</th><th class="p-3">Cash surplus</th><th class="p-3">Profit before income tax</th><th class="p-3">Reports</th></tr></thead><tbody><tr v-for="event in rows" :key="event.id" class="border-t border-slate-100 dark:border-slate-800"><td class="p-3"><NuxtLink :to="{ path: `/events/${event.id}`, query: { tab: 'finance' } }" class="font-medium text-primary">{{ event.name }}</NuxtLink><p class="text-xs text-slate-500">{{ event.deletedAt ? 'Deleted - financial history retained' : event.status === 'completed' ? 'Completed' : 'Provisional result' }}</p></td><td v-for="key in ['collected', 'outstanding', 'supplierDue', 'cashSurplus', 'netProfit']" :key="key" class="p-3">{{ money(event.finances[key], event.currency) }}</td><td class="p-3"><div class="flex flex-wrap gap-2"><UButton :to="{ path: `/events/${event.id}`, query: { tab: 'finance' } }" size="xs">Open finance</UButton><UButton :href="`/api/events/${event.id}/financial-report`" external size="xs" icon="i-lucide-file-down">Complete PDF</UButton><UButton :href="`/api/events/${event.id}/export?kind=profit`" external size="xs" variant="outline">Result CSV</UButton><UButton :href="`/api/events/${event.id}/export?kind=finance`" external size="xs" variant="outline">Ledger CSV</UButton></div></td></tr></tbody></table></div>
      <p v-else class="py-8 text-center text-sm text-slate-500">{{ search ? 'No event accounts match this search.' : 'No events within your financial management scope. Open Events & camps to create or view an event.' }}</p>
    </UCard>
  </div>
</template>
<script setup lang="ts">
const { data, pending, error } = await useFetch<any>('/api/events', { key: 'event-finance-overview', query: { includeDeleted: 'true' } })
const search = ref('')
const rows = computed(() => (data.value?.events || []).filter((event: any) => event.canManage && event.finances && event.name.toLowerCase().includes(search.value.trim().toLowerCase())))
function money(amount: number, currency: string) { return new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(amount / 100) }
</script>
