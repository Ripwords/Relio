<script setup lang="ts">
const places = [
  { label: 'Home', to: '/', icon: 'i-lucide-house' },
  { label: 'Chat', to: '/chat', icon: 'i-lucide-message-circle' },
  { label: 'Records', to: '/records', icon: 'i-lucide-files' },
  { label: 'Year', to: '/year', icon: 'i-lucide-calendar-check' },
]
const route = useRoute()
const { person } = await useScope()
</script>

<template>
  <div class="min-h-dvh pb-24 sm:pb-12">
    <header v-if="person" class="border-b border-default">
      <div class="mx-auto flex h-14 max-w-3xl items-center gap-1 px-4">
        <NuxtLink to="/" class="mr-auto font-semibold text-highlighted">Relio</NuxtLink>
        <nav class="hidden gap-1 sm:flex" aria-label="Main">
          <UButton
            v-for="place in places" :key="place.to" :to="place.to" :label="place.label" color="neutral"
            :variant="route.path === place.to ? 'soft' : 'ghost'" :aria-current="route.path === place.to ? 'page' : undefined"
          />
        </nav>
        <UButton to="/add" label="Add" icon="i-lucide-plus" class="ml-2 hidden sm:flex" />
        <UButton to="/settings" icon="i-lucide-settings" color="neutral" variant="ghost" aria-label="Settings" />
      </div>
    </header>
    <main class="mx-auto max-w-3xl px-4 py-6">
      <slot />
    </main>
    <nav v-if="person" class="fixed inset-x-0 bottom-0 z-10 border-t border-default bg-default pb-[env(safe-area-inset-bottom)] sm:hidden" aria-label="Main">
      <div class="grid grid-cols-5">
        <NuxtLink
          v-for="place in [...places, { label: 'Add', to: '/add', icon: 'i-lucide-circle-plus' }]" :key="place.to" :to="place.to"
          class="flex min-h-14 flex-col items-center justify-center gap-0.5 text-sm"
          :class="route.path === place.to ? 'font-medium text-primary' : 'text-muted'" :aria-current="route.path === place.to ? 'page' : undefined"
        >
          <UIcon :name="place.icon" class="size-5" />{{ place.label }}
        </NuxtLink>
      </div>
    </nav>
  </div>
</template>
