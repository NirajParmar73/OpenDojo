<template>
  <div class="mx-auto max-w-7xl">
    <section class="mb-6 flex flex-wrap items-end justify-between gap-4"><div><p class="text-sm font-semibold text-primary">EVENT &amp; CAMP FINANCE</p><h2 class="mt-1 text-3xl font-semibold">Event collections and costs</h2><p class="mt-2 text-sm text-slate-500">Choose an event to manage participant fees, receipts, refunds, supplier bills and its financial result.</p></div><UButton to="/events" variant="outline" icon="i-lucide-tent-tree">Events &amp; camps</UButton></section>
    <EventFinanceSummary />
  </div>
</template>
<script setup lang="ts">
definePageMeta({ middleware: 'auth' })
</script>
