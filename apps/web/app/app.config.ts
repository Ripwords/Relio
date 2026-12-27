export default defineAppConfig({
  ui: {
    colors: { primary: 'teal', neutral: 'slate' },
    // Every size readable text uses is at least 14 px.
    button: { slots: { base: 'min-h-11 min-w-11 justify-center rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2' } },
    input: { slots: { base: 'min-h-11 rounded-lg' } },
    textarea: { slots: { base: 'min-h-11 rounded-lg' } },
    select: { slots: { base: 'min-h-11 rounded-lg', item: 'min-h-11' } },
    selectMenu: { slots: { base: 'min-h-11 rounded-lg', item: 'min-h-11' } },
    inputMenu: { slots: { base: 'min-h-11 rounded-lg', item: 'min-h-11' } },
    alert: { slots: { root: 'notice', description: 'text-sm text-muted' } },
    badge: { defaultVariants: { size: 'lg' } },
    formField: { slots: { error: 'text-sm', help: 'text-sm', hint: 'text-sm' } },
    // Long titles stay clear of the close button.
    modal: { slots: { wrapper: 'min-w-0 pe-10' } },
    slideover: { slots: { wrapper: 'min-w-0 pe-10' } },
    radioGroup: { slots: { fieldset: 'gap-x-5 gap-y-1', item: 'min-h-11 py-2', label: 'cursor-pointer' } },
    checkboxGroup: { slots: { fieldset: 'gap-y-1', item: 'min-h-11 py-2' } },
    toast: { slots: { description: 'text-sm' } },
  },
})
