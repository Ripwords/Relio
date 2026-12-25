export default defineAppConfig({
  ui: {
    colors: { primary: 'teal', neutral: 'stone' },
    // Every size readable text uses is at least 14 px.
    badge: { defaultVariants: { size: 'lg' } },
    formField: { slots: { error: 'text-sm', help: 'text-sm', hint: 'text-sm' } },
    toast: { slots: { description: 'text-sm' } },
  },
})
