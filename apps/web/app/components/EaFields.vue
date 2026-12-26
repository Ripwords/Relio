<script setup lang="ts">
/** The EA form's boxes, folded away until there is a form to copy from. */
const { year, open = false } = defineProps<{ year: number, open?: boolean }>()
const figures = defineModel<EaFigures>({ required: true })
const fields = [
  { key: 'totalSen', label: 'Total pay for the year', help: 'Section B total, including bonuses and benefits. It replaces the estimate.' },
  { key: 'pcbSen', label: 'Monthly tax deductions (PCB)' },
  { key: 'epfSen', label: 'EPF you paid' },
  { key: 'socsoSen', label: 'SOCSO and EIS you paid' },
] as const
const startOpen = open || Object.values(figures.value).some(sen => sen !== null)
</script>

<template>
  <UCollapsible :default-open="startOpen" class="border-y border-default">
    <button type="button" class="group flex min-h-12 w-full items-center justify-between gap-4 py-2 text-left">
      <span class="min-w-0"><span class="block text-highlighted">EA form figures</span><span class="block text-sm text-muted">Your employer gives you the form by the end of February {{ year + 1 }}</span></span>
      <UIcon name="i-lucide-chevron-down" class="size-5 shrink-0 text-dimmed group-data-[state=open]:rotate-180" />
    </button>
    <template #content>
      <div class="space-y-4 px-1 pb-4">
        <p class="text-sm text-muted">Leave a box empty until you have it.</p>
        <UFormField v-for="field in fields" :key="field.key" :label="field.label" :help="'help' in field ? field.help : undefined">
          <MoneyInput :model-value="figures[field.key]" @update:model-value="(sen: number | null) => { figures = { ...figures, [field.key]: sen } }" />
        </UFormField>
      </div>
    </template>
  </UCollapsible>
</template>
