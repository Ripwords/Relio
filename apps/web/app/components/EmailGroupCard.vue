<script setup lang="ts">
const { group, busy, thisYear, namedYear = false } = defineProps<{ group: EmailGroup, busy: boolean, thisYear: number, /** Under a heading with its year, which is then said to those who cannot see the heading. */ namedYear?: boolean }>()
const name = computed(() => namedYear ? `${group.title}, ${group.year}` : group.title)
const unticked = defineModel<Set<string>>('unticked', { required: true })
const emit = defineEmits<{ open: [EmailItem] }>()

const FEW = 3
const all = ref(false)
/** Two more rows are not worth a button. */
const folds = computed(() => group.finds.length > FEW + 2)
const shown = computed(() => folds.value && !all.value ? group.finds.slice(0, FEW) : group.finds)
const more = computed(() => {
  const hidden = group.finds.slice(FEW)
  const locked = hidden.filter(f => f.locked).length
  return `Show ${hidden.length} more${locked ? `, ${locked} locked` : ''}`
})
const headBox = computed(() => ticksOf(group.finds, unticked.value).box)
const tick = (finds: EmailItem[], on: boolean): void => { unticked.value = tickAll(unticked.value, finds, on) }
</script>

<template>
  <section class="panel py-1 pl-1" :aria-label="name">
    <header class="flex items-center gap-1 border-b border-default pb-1">
      <label class="flex size-11 shrink-0 cursor-pointer items-center justify-center"><UCheckbox size="xl" :model-value="headBox" :disabled="busy" :aria-label="`Tick all in ${name}`" @update:model-value="on => tick(group.finds, on === true)" /></label>
      <div class="value-row with-action grow py-2">
        <div class="min-w-0 wrap-anywhere">
          <component :is="namedYear ? 'h3' : 'h2'" class="font-semibold text-highlighted">{{ group.title }}&nbsp;<span class="font-normal text-muted">{{ group.counted ?? group.finds.length }}</span></component>
          <p class="text-sm text-muted">{{ group.hint }}</p>
        </div>
        <span v-if="group.totalSen !== null && group.finds.length > 1" class="money font-semibold text-highlighted">{{ rm(group.totalSen) }}</span>
      </div>
    </header>
    <ul>
      <li v-for="find in shown" :key="find.id" class="flex items-center gap-1 border-b border-default last:border-0">
        <label class="flex size-11 shrink-0 cursor-pointer items-center justify-center"><UCheckbox size="xl" :model-value="!unticked.has(find.id)" :disabled="busy" :aria-label="`Keep ${emailLines(find, thisYear).lead}, ${find.subject || 'no subject'}`" @update:model-value="on => tick([find], on === true)" /></label>
        <EmailRow :find="find" :this-year="thisYear" :faded="unticked.has(find.id)" @open="emit('open', find)" />
      </li>
    </ul>
    <UButton
      v-if="folds" class="ml-11" :label="all ? 'Show fewer' : more" color="neutral" variant="ghost"
      :trailing-icon="all ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'" @click="all = !all"
    />
  </section>
</template>
