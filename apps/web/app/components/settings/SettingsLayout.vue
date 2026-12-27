<script setup lang="ts">
async function signOut(): Promise<void> {
  await send('/api/logout', 'POST')
  window.location.assign('/login')
}
</script>

<template>
  <div>
    <div class="mb-5 flex items-center justify-between gap-3">
      <h1 class="text-xl font-semibold text-highlighted">Settings</h1>
      <UButton label="Sign out" icon="i-lucide-log-out" color="neutral" variant="ghost" @click="signOut" />
    </div>
    <div class="space-y-6">
      <section id="documents" class="scroll-mt-6">
        <h2 class="mb-2 text-lg font-semibold text-highlighted">Documents</h2>
        <div class="divide-y divide-default rounded-xl border border-default px-4">
          <EmailAdding />
          <PhoneAdding />
          <FilePasswords />
          <AiReading />
        </div>
      </section>
      <section id="tax-return" class="scroll-mt-6">
        <h2 class="mb-2 text-lg font-semibold text-highlighted">Tax return</h2>
        <div class="divide-y divide-default rounded-xl border border-default px-4">
          <slot />
          <NuxtLink id="rules" to="/rules" class="settings-row group scroll-mt-6">
            <span class="font-medium text-highlighted group-hover:text-primary">Tax rules</span>
            <span class="text-sm text-muted">Reliefs, limits and rates</span>
            <UIcon name="i-lucide-chevron-right" class="size-5 text-muted" />
          </NuxtLink>
        </div>
      </section>
      <section id="safety" class="scroll-mt-6">
        <h2 class="mb-2 text-lg font-semibold text-highlighted">Safety</h2>
        <div class="divide-y divide-default rounded-xl border border-default px-4">
          <OffsiteBackup />
          <SignInSettings />
          <DocumentRetention />
        </div>
      </section>
    </div>
  </div>
</template>
