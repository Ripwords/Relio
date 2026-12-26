import PasswordModal from '~/components/PasswordModal.vue'

/** Asks for the password of a locked file until unlock accepts it. False when someone gives up. */
export function usePassword() {
  const overlay = useOverlay()
  return async (unlock: (password: string) => Promise<unknown>): Promise<boolean> =>
    await overlay.create(PasswordModal, { destroyOnClose: true }).open({ unlock }).result === true
}
