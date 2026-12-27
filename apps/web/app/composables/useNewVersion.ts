/** Whether the server now runs a newer build than this page loaded, so the page still runs the old one. */
export const useNewVersion = () => useState('new-version', () => false)
