import { nextTick } from 'vue'

const selector = [
  'button:not([disabled])',
  'input:not([disabled]):not([type=hidden])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[tabindex="0"]',
].join(',')

function firstIn(section: Element) {
  return Array.from(section.querySelectorAll<HTMLElement>(selector)).find(
    (el) => el.tabIndex >= 0 && el.getClientRects().length,
  )
}

/** Cycle through the application's functional areas, also in software mode.
 * Only inspect the current, visible page. Dialogs handle their own tab order. */
export function focusArea(backwards: boolean) {
  const zones = ['.work-nav', '.stage', '.inspector', '.device-rail', '.appbar']
    .map((key) => document.querySelector(key))
    .filter((el): el is Element => !!el && !!el.getClientRects().length)
  const current = zones.findIndex((zone) => zone.contains(document.activeElement))
  for (let n = 1; n <= zones.length; n++) {
    const zone = zones[(current + (backwards ? -n : n) + zones.length * 2) % zones.length]
    const el =
      zone.querySelector<HTMLElement>('[role=tab][aria-selected=true], [data-device][aria-current=page]') ??
      firstIn(zone)
    if (el) {
      el.focus()
      return
    }
  }
}
export function focusSidebar(open: boolean) {
  void nextTick(() => {
    const inspector = document.querySelector('.inspector')
    const target =
      open && inspector ? firstIn(inspector) : document.querySelector<HTMLElement>('.sidebar-toggle')
    target?.focus()
  })
}
