import PhoneLinkModal from '~/components/PhoneLinkModal.vue'

/** Shows a code for a phone to scan, and gives back the documents the phone added, once it is closed. */
export function usePhoneLink() {
  const overlay = useOverlay()
  return async (personId: string, year: number, forName?: string) =>
    await overlay.create(PhoneLinkModal, { destroyOnClose: true }).open({ personId, year, forName }).result
}
