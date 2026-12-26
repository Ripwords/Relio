<script setup lang="ts">
/** Monthly tax deductions, which payslips show too, and the EA form's other boxes, folded away until there is a form to copy from. */
const { year, open = false } = defineProps<{ year: number, open?: boolean }>()
const figures = defineModel<EaFigures>({ required: true })
const fields = [
  { key: 'totalSen', label: 'Total pay for the year', help: 'Section B total, including bonuses and benefits. It replaces the estimate.' },
  { key: 'epfSen', label: 'EPF you paid' },
  { key: 'socsoSen', label: 'SOCSO and EIS you paid' },
] as const
const startOpen = open || fields.some(f => figures.value[f.key] !== null)
const set = (key: keyof EaFigures, sen: number | null): void => { figures.value = { ...figures.value, [key]: sen } }
</script>

<template>
  <div class="space-y-4">
    <UFormField :label="`Monthly tax deductions (PCB) for ${year}`" hint="Optional" help="Add up the PCB on your payslips for the whole year, or copy it from the EA form. Enter 0 if none was taken.">
      <MoneyInput :model-value="figures.pcbSen" @update:model-value="(sen: number | null) => set('pcbSen', sen)" />
    </UFormField>
    <UCollapsible :default-open="startOpen" class="border-y border-default">
      <button type="button" class="group flex min-h-12 w-full items-center justify-between gap-4 py-2 text-left">
        <span class="min-w-0"><span class="block text-highlighted">EA form figures</span><span class="block text-sm text-muted">Your employer gives you the form by the end of February {{ year + 1 }}</span></span>
        <UIcon name="i-lucide-chevron-down" class="size-5 shrink-0 text-dimmed group-data-[state=open]:rotate-180" />
      </button>
      <template #content>
        <div class="space-y-4 px-1 pb-4">
          <p class="text-sm text-muted">Leave a box empty until you have it.</p>
          <UFormField v-for="field in fields" :key="field.key" :label="field.label" :help="'help' in field ? field.help : undefined">
            <MoneyInput :model-value="figures[field.key]" @update:model-value="(sen: number | null) => set(field.key, sen)" />
          </UFormField>
        </div>
      </template>
    </UCollapsible>
  </div>
</template>
