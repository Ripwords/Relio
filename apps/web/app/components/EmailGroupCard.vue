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
const ticked = computed(() => group.finds.filter(f => !unticked.value.has(f.id)).length)
const headBox = computed(() => ticked.value === group.finds.length ? true : ticked.value ? 'indeterminate' : false)
function tick(finds: EmailItem[], on: boolean): void {
  const next = new Set(unticked.value)
  for (const { id } of finds) {
    if (on) next.delete(id)
    else next.add(id)
  }
  unticked.value = next
}
</script>

<template>
  <section class="rounded-xl border border-default py-2" :aria-label="name">
    <header class="flex items-start gap-1 pr-4 pb-1 pl-1">
      <label class="flex size-11 shrink-0 cursor-pointer items-center justify-center"><UCheckbox :model-value="headBox" :disabled="busy" :aria-label="`Tick all in ${name}`" @update:model-value="on => tick(group.finds, on === true)" /></label>
      <div class="min-w-0 grow pt-2.5 pl-2">
        <div class="flex items-baseline justify-between gap-3">
          <h2 class="min-w-0 font-semibold text-highlighted">{{ group.title }} <span class="font-normal text-muted">{{ group.finds.length }}</span></h2>
          <span v-if="group.totalSen !== null && group.finds.length > 1" class="shrink-0 font-semibold whitespace-nowrap text-highlighted tabular-nums">{{ rm(group.totalSen) }}</span>
        </div>
        <p class="text-sm text-muted">{{ group.hint }}</p>
      </div>
    </header>
    <ul>
      <li v-for="find in shown" :key="find.id" class="flex items-center gap-1 pr-2 pl-1">
        <label class="flex size-11 shrink-0 cursor-pointer items-center justify-center"><UCheckbox :model-value="!unticked.has(find.id)" :disabled="busy" :aria-label="`Keep ${emailLines(find, thisYear).lead}, ${find.subject || 'no subject'}`" @update:model-value="on => tick([find], on === true)" /></label>
        <EmailRow :find="find" :this-year="thisYear" :faded="unticked.has(find.id)" @open="emit('open', find)" />
      </li>
    </ul>
    <UButton
      v-if="folds" class="ml-11" :label="all ? 'Show fewer' : more" color="neutral" variant="ghost"
      :trailing-icon="all ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'" @click="all = !all"
    />
  </section>
</template>
