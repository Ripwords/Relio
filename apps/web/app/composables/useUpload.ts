import type { SavedDocument } from '~~/server/services/documents'
import { filedElsewhere } from '~~/shared/filed'

/** Sends files one after another, so a slow connection never has to carry several at once. */
export function useUpload({ people }: Pick<Scope, 'people'>) {
  const toast = useToast()
  const uploading = ref<string | null>(null)
  const whose = (found: SavedDocument, personId: string): string => {
    const owner = found.personId === personId ? undefined : people.value.find(p => p.id === found.personId)
    return owner ? `${owner.name}’s` : 'your'
  }
  async function upload(files: File[], personId: string, year: number): Promise<SavedDocument[]> {
    const sent: SavedDocument[] = []
    for (const file of files) {
      uploading.value = file.name
      const body = new FormData()
      body.append('file', file)
      try {
        const result = await send<SavedDocument>(`/api/documents?person=${personId}&year=${year}`, 'POST', body)
        sent.push(result)
        if (result.duplicate) toast.add({ title: `${file.name} is already in ${whose(result, personId)} records for ${result.year}.`, color: 'info', icon: 'i-lucide-copy' })
      }
      catch (error) { toast.add({ title: `${file.name}: ${problemOf(error)}`, color: 'error', icon: 'i-lucide-circle-alert', duration: 10_000 }) }
    }
    uploading.value = null
    const moved = filedElsewhere(sent.filter(d => !d.duplicate && d.year !== year).map(d => d.year))
    if (moved) toast.add({ title: moved, color: 'info', icon: 'i-lucide-calendar', duration: 10_000 })
    if (sent.length) await refreshNuxtData()
    return sent
  }
  return { upload, uploading }
}
