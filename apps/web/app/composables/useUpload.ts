export interface Uploaded { id: string, duplicate: boolean }

/** Sends files one after another, so a slow connection never has to carry several at once. */
export function useUpload() {
  const toast = useToast()
  const uploading = ref<string | null>(null)
  async function upload(files: File[], personId: string, year: number): Promise<Uploaded[]> {
    const sent: Uploaded[] = []
    for (const file of files) {
      uploading.value = file.name
      const body = new FormData()
      body.append('file', file)
      try {
        const result = await send<Uploaded>(`/api/documents?person=${personId}&year=${year}`, 'POST', body)
        sent.push(result)
        if (result.duplicate) toast.add({ title: `${file.name} is already in your records.`, color: 'info', icon: 'i-lucide-copy' })
      }
      catch (error) { toast.add({ title: `${file.name}: ${problemOf(error)}`, color: 'error', icon: 'i-lucide-circle-alert', duration: 10_000 }) }
    }
    uploading.value = null
    if (sent.length) await refreshNuxtData()
    return sent
  }
  return { upload, uploading }
}
