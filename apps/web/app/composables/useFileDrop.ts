import type { Ref } from 'vue'

const hasFiles = (event: DragEvent): boolean => !!event.dataTransfer?.types.includes('Files')

/**
 * Takes files dropped anywhere on the page. True while files are dragged over it, and never for dragged text or links.
 * A drop inside `own` is left to that element, which takes its own drops.
 */
export function useFileDrop(take: (files: File[]) => void, own: () => HTMLElement | null): Ref<boolean> {
  /** Entering a child fires before leaving its parent, so one flag would flicker. This counts both. */
  const depth = ref(0)
  const enter = (event: DragEvent): void => { if (hasFiles(event)) depth.value++ }
  const leave = (event: DragEvent): void => { if (hasFiles(event)) depth.value = Math.max(0, depth.value - 1) }
  /** Without this the browser refuses the drop, or opens the file in place of the page. */
  const over = (event: DragEvent): void => {
    if (!hasFiles(event)) return
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
  }
  const drop = (event: DragEvent): void => {
    depth.value = 0
    if (!hasFiles(event)) return
    const inside = event.target instanceof Node && !!own()?.contains(event.target)
    event.preventDefault()
    if (!inside) take([...event.dataTransfer?.files ?? []])
  }
  const end = (): void => { depth.value = 0 }
  const events = { dragenter: enter, dragleave: leave, dragover: over, drop, dragend: end } as const
  onMounted(() => {
    for (const [name, on] of Object.entries(events)) window.addEventListener(name, on as EventListener)
    window.addEventListener('blur', end)
  })
  onBeforeUnmount(() => {
    for (const [name, on] of Object.entries(events)) window.removeEventListener(name, on as EventListener)
    window.removeEventListener('blur', end)
  })
  return computed(() => depth.value > 0)
}
