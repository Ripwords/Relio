<script setup lang="ts">
/** The line of one year when several are waiting: a box that ticks all of it, how much it holds, and a way to fold it. */
const { year, busy } = defineProps<{ year: EmailYear, busy: boolean }>()
const unticked = defineModel<Set<string>>('unticked', { required: true })
const open = defineModel<boolean>('open', { required: true })
const ticks = computed(() => ticksOf(year.finds, unticked.value))
</script>

<template>
  <div class="flex items-center gap-1 border-x border-transparent pt-2 pr-4 pl-1">
    <label class="flex size-11 shrink-0 cursor-pointer items-center justify-center"><UCheckbox size="xl" :model-value="ticks.box" :disabled="busy" :aria-label="`Tick all from ${year.year}`" @update:model-value="on => unticked = tickAll(unticked, year.finds, on === true)" /></label>
    <h2 class="min-w-0 grow">
      <button type="button" class="value-row with-action min-h-12 w-full rounded-lg py-1 text-left hover:bg-elevated focus-visible:outline-2 focus-visible:outline-primary" :aria-expanded="open" @click="open = !open">
        <span class="col-span-2 min-w-0">
          <span class="block"><span class="text-lg font-semibold text-highlighted">{{ year.year }}</span> <span class="whitespace-nowrap text-muted">{{ ticks.count }}</span></span>
          <span v-if="!open" class="block truncate text-sm text-muted">{{ year.summary }}</span>
        </span>
        <UIcon name="i-lucide-chevron-down" class="row-end" :class="{ 'rotate-180': open }" />
      </button>
    </h2>
  </div>
</template>
