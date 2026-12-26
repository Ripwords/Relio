<script setup lang="ts">
useHead({ title: 'From your email · Relio' })
const scope = await useScope()
if (!scope.person.value) await navigateTo('/')
const { data: finds } = await useEmails(scope.person)
const { data: mailboxes } = await useFetch('/api/mailboxes', { key: 'mailboxes' })
</script>

<template>
  <div class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h1 class="text-xl font-semibold text-highlighted">From your email</h1>
      <USelect
        v-if="scope.people.value.length > 1" :model-value="scope.person.value?.id" aria-label="Person"
        :items="scope.people.value.map(p => ({ label: p.name, value: p.id }))" @update:model-value="scope.choosePerson"
      />
    </div>
    <template v-if="finds?.length">
      <p class="text-sm text-muted">Keep saves a copy in Records and looks for a relief it fits. Nothing counts until you confirm it.</p>
      <ul class="divide-y divide-default"><EmailFind v-for="find in finds" :key="find.id" :find="find" /></ul>
    </template>
    <div v-else class="space-y-4 rounded-xl border border-default p-5">
      <p class="text-muted">{{ mailboxes?.length ? 'Nothing is waiting. New emails that may matter for tax show up here.' : 'Connect a mailbox and Relio looks for payslips, receipts and insurance statements for you.' }}</p>
      <UButton v-if="!mailboxes?.length" to="/settings#email" label="Connect a mailbox" />
    </div>
  </div>
</template>
