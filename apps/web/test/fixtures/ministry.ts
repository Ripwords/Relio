/** Ministry page structure from the saved December 2026 pages, with generic links. */
export function ministryPage(content: string, home: boolean) {
  const title = home ? 'Ministry of Finance Official Portal' : 'Policy Updates'
  const links = Array.from({ length: home ? 40 : 12 }, (_, i) => `<a href="/item/${i}">Other item</a>`).join('')
  return `<title>${title}</title><nav><a href="/">Home</a></nav><section id="sp-main-body"><div id="sp-page-builder">${links}${content}</div></section><footer id="sp-footer"></footer>`
}
