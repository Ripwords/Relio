<script setup lang="ts">
useHead({ title: 'Update from text · Relio' })
const route = useRoute()
const scope = await useScope()
if (!scope.person.value) await navigateTo('/')
const [{ data: settings }, { data: rules }] = await Promise.all([
  useFetch('/api/settings', { key: 'settings' }),
  useFetch('/api/rules', { key: 'rules' }),
])
const { reading, read } = useRuleReading()

const year = ref(Number(route.query.year) || scope.year.value)
const by = ref<'text' | 'pdf'>('text')
const text = ref('')
const title = ref('')
const file = ref<File | null>(null)
const problem = ref<string | null>(null)

async function start(): Promise<void> {
  problem.value = null
  if (by.value === 'text') {
    const name = title.value.trim()
    problem.value = await read(name || 'your text', { year: year.value, text: text.value.trim(), ...(name && { title: name }) })
  }
  else if (file.value) {
    const body = new FormData()
    body.append('file', file.value)
    problem.value = await read(file.value.name, body, `?year=${year.value}`)
  }
}
</script>

<template>
  <div class="mx-auto max-w-xl space-y-6">
    <div>
      <BackToRules :year="year" />
      <h1 class="text-xl font-semibold text-highlighted">Update from text</h1>
    </div>

    <div v-if="settings && !settings.reader" class="space-y-3 rounded-xl bg-elevated p-4">
      <p>AI can read an announcement or an official PDF and find what it changes. Turn on AI reading to use this.</p>
      <UButton label="Turn on AI reading" to="/settings#ai-reading" />
    </div>
    <RuleReading v-else-if="reading !== null" />
    <form v-else-if="settings?.reader && rules" class="space-y-6" @submit.prevent="start">
      <p class="text-muted">Paste an announcement, or choose an official PDF. The text and the rules for the year are sent to {{ settings.reader.name }} to find what changes. Nothing changes until you have checked it.</p>
      <UFormField label="Tax year"><USelect v-model="year" :items="rules.years.toReversed()" class="w-24" /></UFormField>
      <URadioGroup v-model="by" :items="[{ label: 'Paste text', value: 'text' }, { label: 'Choose a PDF', value: 'pdf' }]" aria-label="Where the text is" />
      <template v-if="by === 'text'">
        <UFormField label="Text"><UTextarea v-model="text" class="w-full" :rows="8" autoresize :maxrows="16" required /></UFormField>
        <UFormField label="Where it is from" hint="Optional" help="Such as Budget 2027 speech."><UInput v-model="title" class="w-full" maxlength="120" /></UFormField>
      </template>
      <UFormField v-else label="Official PDF">
        <UFileUpload v-model="file" accept="application/pdf" icon="i-lucide-file-up" label="Choose a PDF" layout="list" class="w-full" />
      </UFormField>
      <p v-if="problem" class="text-error" role="alert">{{ problem }}</p>
      <UButton type="submit" size="lg" block label="Find changes" :disabled="by === 'text' ? !text.trim() : !file" />
    </form>
  </div>
</template>
