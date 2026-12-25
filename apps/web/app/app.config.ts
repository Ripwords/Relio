export default defineAppConfig({
  ui: {
    colors: { primary: 'teal', neutral: 'stone' },
    // Every size readable text uses is at least 14 px.
    badge: { defaultVariants: { size: 'lg' } },
    formField: { slots: { error: 'text-sm', help: 'text-sm', hint: 'text-sm' } },
    // Long titles stay clear of the close button.
    modal: { slots: { wrapper: 'min-w-0 pe-10' } },
    slideover: { slots: { wrapper: 'min-w-0 pe-10' } },
    radioGroup: { slots: { fieldset: 'gap-x-5' } },
    toast: { slots: { description: 'text-sm' } },
  },
})
