import { useEffect } from 'react'

export function useStylesheet(href: string) {
  useEffect(() => {
    if ([...document.querySelectorAll('link')].some((link) => link.href === href)) return
    const sheet = document.createElement('link')
    sheet.rel = 'stylesheet'
    sheet.href = href
    document.head.appendChild(sheet)
  }, [href])
}
