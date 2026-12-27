<script setup lang="ts">
/**
 * The pay figures of one document, typed by the person because a reading could not find them. The file is shown beside the form
 * to copy from. With `missing`, only what the reading did not find is asked for, and the rest stays as it was read.
 */
import type { DocumentItem } from '~~/server/services/documents'
import type { MissingFigure } from '~~/shared/read-problems'

const { item, title, missing } = defineProps<{ item: DocumentItem, title: string, missing: MissingFigure[] }>()
const emit = defineEmits<{ close: [boolean] }>()

const file = `/api/documents/${item.id}/file`
const isImage = item.mime.startsWith('image/')
/**
 * A PDF is shown beside the form from a copy held by this page: no page of Relio may be put in a frame, its files included,
 * and that stays so. Where it cannot be shown, such as on a phone, the button under it opens the file.
 */
const beside = ref<string>()
onMounted(async () => {
  if (isImage || !window.matchMedia('(min-width: 640px)').matches) return
  try { beside.value = URL.createObjectURL(await $fetch<Blob>(file, { responseType: 'blob' })) }
  catch { /* The button still opens it. */ }
})
onBeforeUnmount(() => { if (beside.value) URL.revokeObjectURL(beside.value) })
/** Everything is asked for when nothing was read. */
const all = !item.pay || !missing.length
const asks = (what: MissingFigure): boolean => all || missing.includes(what)
const [readYear, readMonth] = (item.pay?.period ?? '').split('-').map(Number)
const year = ref<number>(readYear || item.year)
const month = ref<number | undefined>(readMonth || undefined)
const figures = reactive({ grossSen: item.pay?.grossSen ?? null, basicSen: item.pay?.basicSen ?? null, pcbSen: item.pay?.pcbSen ?? null, epfSen: item.pay?.epfSen ?? null, socsoSen: item.pay?.socsoSen ?? null })
const months = Array.from({ length: 12 }, (_, i) => ({ label: monthName(i + 1), value: i + 1 }))
const years = [item.year + 1, item.year, item.year - 1].filter(y => y <= new Date().getFullYear() + 1).map(y => ({ label: String(y), value: y }))
const problem = ref<string>()
const busy = ref(false)

async function save(): Promise<void> {
  if (month.value === undefined) { problem.value = 'Choose the month this pay is for.'; return }
  if (figures.grossSen === null) { problem.value = 'Enter the gross pay.'; return }
  busy.value = true
  problem.value = undefined
  try {
    await send(`/api/documents/${item.id}/pay`, 'PUT', { period: `${year.value}-${String(month.value).padStart(2, '0')}`, ...figures })
    emit('close', true)
  }
  catch (error) { problem.value = problemOf(error) }
  finally { busy.value = false }
}
</script>

<template>
  <UModal :title="all ? 'Enter the pay figures' : 'Type what is missing'" :description="`${title}. Copy them from the file. They count like a payslip that was read.`" :ui="{ content: 'sm:max-w-4xl' }" @update:open="(open: boolean) => { if (!open) emit('close', false) }">
    <template #body>
      <div class="grid gap-4 sm:grid-cols-2">
        <div class="min-w-0 space-y-2">
          <img v-if="isImage" :src="file" :alt="`The file of ${title}`" class="max-h-[60vh] w-full rounded-lg bg-elevated object-contain">
          <iframe v-else-if="beside" :src="beside" :title="`The file of ${title}`" class="hidden h-[60vh] w-full rounded-lg border border-default bg-elevated sm:block" />
          <UButton :to="file" target="_blank" external label="Open the file in a new tab" icon="i-lucide-external-link" color="neutral" variant="outline" block />
        </div>
        <form id="pay-figures" class="min-w-0 space-y-3" @submit.prevent="save">
          <div v-if="asks('month')" class="flex gap-2">
            <UFormField label="Month" class="min-w-0 flex-1"><USelect v-model="month" :items="months" placeholder="Choose" class="w-full" /></UFormField>
            <UFormField label="Year"><USelect v-model="year" :items="years" class="w-28" /></UFormField>
          </div>
          <UFormField v-if="asks('gross')" label="Gross pay" hint="Before anything is taken off"><MoneyInput v-model="figures.grossSen" /></UFormField>
          <template v-if="all">
            <UFormField label="Basic salary" hint="If printed"><MoneyInput v-model="figures.basicSen" /></UFormField>
            <UFormField label="Tax deducted (PCB)"><MoneyInput v-model="figures.pcbSen" /></UFormField>
            <UFormField label="EPF" hint="Your own share"><MoneyInput v-model="figures.epfSen" /></UFormField>
            <UFormField label="SOCSO and EIS" hint="Your own share"><MoneyInput v-model="figures.socsoSen" /></UFormField>
            <p class="text-sm text-muted">Leave a box empty when the payslip does not print it. Type 0 only when it prints zero.</p>
          </template>
          <p v-if="problem" role="alert" class="text-sm text-error">{{ problem }}</p>
        </form>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton label="Cancel" color="neutral" variant="ghost" @click="emit('close', false)" />
        <UButton type="submit" form="pay-figures" label="Save figures" :loading="busy" />
      </div>
    </template>
  </UModal>
</template>
