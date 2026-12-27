<script setup lang="ts">
const places = [
  { label: 'Home', to: '/', icon: 'i-lucide-house' },
  { label: 'Records', to: '/records', icon: 'i-lucide-files' },
  { label: 'Income', to: '/income', icon: 'i-lucide-wallet' },
  { label: 'Year', to: '/year', icon: 'i-lucide-calendar-check' },
]
const shortcuts = [
  { label: 'Chat', to: '/chat', icon: 'i-lucide-message-circle' },
  { label: 'Emails', to: '/emails', icon: 'i-lucide-mail' },
]
const add = { label: 'Add', to: '/add', icon: 'i-lucide-plus' }
const mobile = [...places.slice(0, 2), add, ...places.slice(2)]
const route = useRoute()
const { person } = await useScope()
const updated = useNewVersion()
const reload = (): void => { window.location.reload() }
useJobsWatch(() => !!person.value)
</script>

<template>
  <div class="app-shell">
    <header v-if="person" class="border-b border-default bg-default">
      <div class="page-width flex items-center gap-1">
        <NuxtLink to="/" class="mr-auto flex min-h-11 shrink-0 items-center gap-2 text-lg font-semibold tracking-tight text-highlighted">
          <img src="/favicon.svg" width="28" height="28" alt="">Relio
        </NuxtLink>
        <nav class="flex items-center gap-1" aria-label="Pages">
          <NuxtLink
            v-for="place in [...places, ...shortcuts]" :key="place.to" :to="place.to"
            class="nav-link" :class="places.includes(place) ? 'hidden sm:flex' : 'flex'"
          >
            <UIcon :name="place.icon" class="hidden size-4 min-[54rem]:block" />{{ place.label }}
          </NuxtLink>
          <NuxtLink to="/add" class="nav-link hidden text-primary sm:flex">
            <UIcon :name="add.icon" class="size-5" />Add
          </NuxtLink>
        </nav>
        <NuxtLink to="/settings" class="nav-link flex" aria-label="Settings" :class="{ 'nav-current': route.path.startsWith('/rules') }">
          <UIcon name="i-lucide-settings" class="size-5" />
        </NuxtLink>
      </div>
      <JobsBar place="top" />
    </header>
    <div v-if="updated" class="border-b border-default bg-elevated" role="status">
      <div class="page-width flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
        <p class="min-w-0 text-sm text-default">Relio was updated. Reload to use the new version.</p>
        <UButton label="Reload" color="neutral" variant="outline" class="shrink-0" @click="reload" />
      </div>
    </div>
    <main class="page-width">
      <slot />
    </main>
    <JobsBar v-if="person" place="bottom" />
    <nav v-if="person" class="fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 border-t border-default bg-default pb-[env(safe-area-inset-bottom)] sm:hidden" aria-label="Main">
      <NuxtLink v-for="place in mobile" :key="place.to" :to="place.to" class="nav-link flex min-h-14 flex-col gap-0.5 px-0">
        <UIcon :name="place.icon" class="size-5" :class="{ 'text-primary': place === add }" />{{ place.label }}
      </NuxtLink>
    </nav>
  </div>
</template>
