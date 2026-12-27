<script setup lang="ts">
/** Home before anything is recorded: what Relio does, and the three ways to begin. */
defineProps<{ year: number }>()
const steps = [
  { to: '/income?change=add', icon: 'i-lucide-wallet', label: 'Add your income', detail: 'A job, side work, or anything else you were paid for' },
  { to: '/settings#email', icon: 'i-lucide-mail', label: 'Connect your email', detail: 'Relio finds receipts and payslips in your mailbox' },
  { to: '/add', icon: 'i-lucide-camera', label: 'Add a receipt', detail: 'A photo from your phone, or a PDF' },
]
</script>

<template>
  <section class="rounded-xl border border-default p-5" aria-labelledby="home-start">
    <h2 id="home-start" class="font-medium text-highlighted">Start your {{ year }} tax year</h2>
    <p class="mt-1 text-sm text-muted">Relio keeps your income and receipts together, and works out your tax and what you can still claim.</p>
    <ol class="mt-2 divide-y divide-default">
      <li v-for="(step, i) in steps" :key="step.to">
        <NuxtLink :to="step.to" class="flex min-h-14 items-center gap-3 py-2">
          <UIcon :name="step.icon" class="size-5 shrink-0" :class="i === 0 ? 'text-primary' : 'text-muted'" />
          <span class="min-w-0 grow"><span class="block text-highlighted">{{ step.label }}</span><span class="block text-sm text-muted">{{ step.detail }}</span></span>
          <UIcon name="i-lucide-chevron-right" class="size-5 shrink-0 text-dimmed" />
        </NuxtLink>
      </li>
    </ol>
  </section>
</template>
