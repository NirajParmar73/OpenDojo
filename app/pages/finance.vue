<template>
  <NuxtPage v-if="$route.path !== '/finance'" />
  <div v-else class="mx-auto max-w-7xl">
    <section class="mb-7 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
      <div><p class="text-sm font-semibold text-primary">FINANCE</p><h2 class="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">Regular fee finance</h2><p class="mt-2 text-sm text-slate-500 dark:text-slate-400">See who needs a follow-up before their fee balance falls behind.</p></div>
      <div class="flex flex-wrap gap-2"><USelect v-model="selectedDojoId" :items="dojoOptions" placeholder="All accessible dojos" class="w-52" /><UButton to="/fees" icon="i-lucide-circle-dollar-sign">Record payment</UButton></div>
    </section>

    <nav class="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <NuxtLink v-for="action in financeActions" :key="action.to" :to="action.to" class="group rounded-2xl border border-slate-200 bg-white p-4 transition hover:border-primary/40 hover:shadow-sm dark:border-slate-800 dark:bg-slate-900"><div class="flex items-center gap-3"><span class="rounded-xl bg-primary/10 p-2 text-primary"><UIcon :name="action.icon" class="h-5 w-5" /></span><div><p class="font-medium group-hover:text-primary">{{ action.label }}</p><p class="mt-0.5 text-xs text-slate-500">{{ action.description }}</p></div></div></NuxtLink>
    </nav>

    <p class="mb-6 text-sm text-slate-500">Regular student fees and operating expenses. <NuxtLink to="/event-finance" class="font-medium text-primary underline">Open event &amp; camp finance</NuxtLink> for participant payments and event costs.</p>

    <div v-if="pending" class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"><USkeleton v-for="index in 4" :key="index" class="h-28 rounded-2xl" /></div>
    <UAlert v-else-if="error" color="error" title="Unable to load collections" :description="error.message" />
    <template v-else-if="overview">
      <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Net revenue" :value="formatCurrency(overview.summary.netRevenue)" :description="`Collections ${formatCurrency(overview.summary.allTimeRevenue)} after ${formatCurrency(overview.summary.refundedAmount)} refunded · Expenses ${formatCurrency(overview.summary.paidExpenses)}`" icon="i-lucide-chart-no-axes-combined" tone="success" />
        <MetricCard label="Collected this month" :value="formatCurrency(overview.summary.collectedThisMonth)" :description="`Last month: ${formatCurrency(overview.summary.collectedPreviousMonth)}`" icon="i-lucide-circle-check-big" tone="primary" />
        <MetricCard label="Overdue amount" :value="formatCurrency(overview.summary.overdueAmount)" icon="i-lucide-triangle-alert" tone="error" />
        <MetricCard label="Students pending" :value="String(overview.summary.pendingStudents)" :description="`${overview.summary.overdueStudents} overdue`" icon="i-lucide-users-round" tone="warning" />
      </div>

      <UCard v-if="overview.additionalFeeRecords?.length" class="mt-6"><template #header><div class="flex justify-between gap-3"><h3 class="font-semibold">Additional fees outstanding</h3><p class="font-semibold">{{ formatCurrency(overview.summary.additionalOutstanding) }}</p></div></template><div v-for="charge in overview.additionalFeeRecords" :key="charge.chargeId" class="flex flex-wrap justify-between gap-2 border-b border-slate-100 py-3 last:border-0 dark:border-slate-800"><NuxtLink :to="`/fees?id=${charge.studentId}`" class="text-primary">{{ charge.studentName }} · {{ charge.label }}</NuxtLink><span>{{ formatCurrency(charge.outstanding) }}</span></div></UCard>
      <section class="mt-6 grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <UCard>
          <template #header><div><h3 class="font-semibold">Revenue trend</h3><p class="mt-1 text-sm text-slate-500 dark:text-slate-400">Payments recorded over the last six months.</p></div></template>
          <div class="grid grid-cols-6 items-end gap-3 pt-4" style="height: 220px">
            <div v-for="month in overview.revenueTrend" :key="month.label" class="flex h-full min-w-0 flex-col justify-end gap-2 text-center">
              <p class="truncate text-xs font-medium" :title="formatCurrency(month.amount)">{{ formatCompactCurrency(month.amount) }}</p>
              <div class="rounded-t-lg transition" :class="month.amount < 0 ? 'bg-red-500/85' : 'bg-primary/85'" :style="{ height: `${trendHeight(month.amount)}%` }" />
              <p class="truncate text-[11px] text-slate-500 dark:text-slate-400">{{ month.label.split(' ')[0] }}</p>
            </div>
          </div>
        </UCard>
        <UCard>
          <template #header><div><h3 class="font-semibold">Net collections by method</h3><p class="mt-1 text-sm text-slate-500 dark:text-slate-400">Payments less refunds, grouped by the method used for each transaction.</p></div></template>
          <div v-if="overview.paymentMethods.length" class="divide-y divide-slate-100 dark:divide-slate-800"><div v-for="method in overview.paymentMethods" :key="method.method" class="flex items-center justify-between gap-4 py-4"><p class="capitalize font-medium">{{ method.method.replaceAll('_', ' ') }}</p><p class="font-semibold">{{ formatCurrency(method.amount) }}</p></div></div>
          <p v-else class="py-8 text-center text-sm text-slate-500 dark:text-slate-400">No payments recorded yet.</p>
        </UCard>
      </section>

      <UCard class="mt-6">
        <template #header><div class="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between"><div><h3 class="font-semibold">Fee collection records</h3><p class="mt-1 text-sm text-slate-500 dark:text-slate-400">All fee assignments, with overdue balances first.</p></div><div class="flex flex-col gap-3 sm:flex-row"><UInput v-model="search" icon="i-lucide-search" placeholder="Search student or dojo" class="sm:w-64" /><USelect v-model="filter" :items="filterOptions" class="sm:w-36" /></div></div></template>
        <div v-if="filteredRecords.length" class="overflow-x-auto"><table class="min-w-full text-sm"><thead class="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400 dark:border-slate-800"><tr><th class="px-3 py-3">Student</th><th class="px-3 py-3">Dojo</th><th class="px-3 py-3">Fee plan</th><th class="px-3 py-3">Paid this month</th><th class="px-3 py-3">Fee periods</th><th class="px-3 py-3">Outstanding</th><th class="px-3 py-3">Status</th><th class="px-3 py-3"></th></tr></thead><tbody><tr v-for="record in filteredRecords" :key="record.assignmentId" class="border-b border-slate-100 last:border-0 dark:border-slate-800"><td class="px-3 py-4 font-medium">{{ record.studentName }}</td><td class="px-3 py-4 text-slate-600 dark:text-slate-300">{{ record.dojoName }}</td><td class="px-3 py-4"><p class="font-medium">{{ record.feePlanName }}</p><p class="mt-1 text-xs capitalize text-slate-400">{{ record.frequency }}</p></td><td class="px-3 py-4 font-medium text-green-600 dark:text-green-400">{{ formatCurrency(record.paidThisMonth) }}</td><td class="px-3 py-4"><p class="font-medium">{{ record.paidPeriods }} of {{ record.periodsDue }} paid</p><p class="mt-1 text-xs" :class="record.pendingPeriods ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400'">{{ pendingPeriodLabel(record) }}</p></td><td class="px-3 py-4 font-semibold" :class="record.collectionStatus === 'overdue' ? 'text-red-600 dark:text-red-400' : record.collectionStatus === 'pending' ? 'text-amber-600 dark:text-amber-400' : 'text-green-600 dark:text-green-400'">{{ formatCurrency(record.outstandingAmount) }}</td><td class="px-3 py-4"><UBadge :color="record.collectionStatus === 'overdue' ? 'error' : record.collectionStatus === 'pending' ? 'warning' : 'success'" variant="subtle" class="capitalize">{{ record.collectionStatus }}</UBadge></td><td class="px-3 py-4 text-right"><UButton :to="`/students/${record.studentId}`" size="xs" color="primary" variant="soft">Open student</UButton></td></tr></tbody></table></div>
        <div v-else class="py-12 text-center"><UIcon name="i-lucide-circle-check-big" class="mx-auto h-8 w-8 text-green-500" /><p class="mt-3 font-medium">No {{ filter === 'all' ? '' : filter }} records found.</p><p class="mt-1 text-sm text-slate-500 dark:text-slate-400">Fee assignments will appear here once they are created.</p></div>
      </UCard>
    </template>
  </div>
</template>

<script setup lang="ts">
definePageMeta({ middleware: 'auth' })

const route = useRoute()
const router = useRouter()
const search = ref(typeof route.query.search === 'string' ? route.query.search : '')
const filter = ref(typeof route.query.status === 'string' ? route.query.status : 'all')
const filterOptions = [{ label: 'All records', value: 'all' }, { label: 'Paid', value: 'paid' }, { label: 'Pending', value: 'pending' }, { label: 'Overdue', value: 'overdue' }]
const financeActions = [
  { label: 'Payments', description: 'Record student payments', to: '/fees', icon: 'i-lucide-circle-dollar-sign' },
  { label: 'Pending fees', description: 'Follow up outstanding balances', to: '/finance/pending-fees', icon: 'i-lucide-clock-alert' },
  { label: 'Receipts', description: 'Find and download receipts', to: '/receipts', icon: 'i-lucide-receipt-text' },
  { label: 'Finance report', description: 'Revenue and expense analysis', to: '/reports/finance', icon: 'i-lucide-chart-line' },
]
const selectedDojoId = ref<number | null>(Number(route.query.dojoId) || null)
const { data: reportScope } = await useFetch<any>('/api/reports/scope')
const { data: organization } = await useFetch<{ currency?: string }>('/api/organization/settings')
const dojoOptions = computed(() => [{ label: 'All accessible dojos', value: null }, ...((reportScope.value?.dojos || []).map((dojo: any) => ({ label: dojo.name, value: dojo.id })))] )
const { data: overview, pending, error } = await useFetch<any>(() => `/api/finance/overview${selectedDojoId.value ? `?dojoId=${selectedDojoId.value}` : ''}`)
const filteredRecords = computed(() => (overview.value?.records || []).filter((record: any) => {
  const query = search.value.toLowerCase().trim()
  const matchesSearch = !query || `${record.studentName} ${record.dojoName} ${record.feePlanName}`.toLowerCase().includes(query)
  const matchesFilter = filter.value === 'all' || record.collectionStatus === filter.value
  return matchesSearch && matchesFilter
}))
watch([search, filter, selectedDojoId], () => {
  router.replace({
    query: {
      ...(search.value ? { search: search.value } : {}),
      ...(filter.value !== 'all' ? { status: filter.value } : {}),
      ...(selectedDojoId.value ? { dojoId: String(selectedDojoId.value) } : {}),
    },
  })
})
function formatCurrency(amount: number) { return new Intl.NumberFormat(undefined, { style: 'currency', currency: organization.value?.currency || 'USD' }).format(amount / 100) }
function formatCompactCurrency(amount: number) { return new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(amount / 100) }
function trendHeight(amount: number) {
  const maximum = Math.max(...(overview.value?.revenueTrend || []).map((month: any) => Math.abs(month.amount)), 1)
  return amount === 0 ? 3 : Math.max(8, Math.round((Math.abs(amount) / maximum) * 100))
}
function pendingPeriodLabel(record: any) {
  if (!record.pendingPeriods) return 'Up to date'
  const unit = record.frequency === 'monthly' ? 'month' : record.frequency === 'quarterly' ? 'quarter' : record.frequency === 'annual' ? 'year' : 'payment'
  return `${record.pendingPeriods} ${unit}${record.pendingPeriods === 1 ? '' : 's'} pending`
}

</script>
