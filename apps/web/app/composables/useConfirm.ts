import ConfirmModal from '~/components/ConfirmModal.vue'

/** Asks before something that is awkward to undo. */
export function useConfirm() {
  const overlay = useOverlay()
  return async (title: string, body: string, action: string): Promise<boolean> =>
    await overlay.create(ConfirmModal, { destroyOnClose: true }).open({ title, body, action }).result === true
}
