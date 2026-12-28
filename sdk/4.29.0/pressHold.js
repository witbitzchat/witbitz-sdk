// pressHold.js — WHAT YOU PRESS GREYS, AND STAYS GREY UNDER THE CARD IT OPENED (the owner, 2026-12-26, on the cards sliding up: "It doesn't look
// that it comes from the bottom" → "When I press it should grey the press and after that the card comes up and it stays grey"). An iPhone gives a
// plain <button> no :active without a touch listener, so most rows showed nothing on a press, and the card seemed to appear from nowhere.
//   · on a press the row, button or link under the finger greys (.wb-pressing) — a drag or a scroll clears it, a lift without a click too
//   · a card opened right after a press (util.js openSheet) keeps that row grey (.wb-held) while the card is open; its close (closeSheet) clears it
// The grey is an inset shade, so it reads on any background (a dark button, a card row) and follows the row's rounded corners.
const PRESSABLE = 'button, a[href], [role="button"], .sheet-opt, .dw-item:not([role="switch"]), .dw-row, .cp-row, .ws-row, label' // .dw-item: a row of the Spaces list; .dw-row: one of Code's menu; .cp-row / .ws-row: People's and the lists' rows (divs)
export const HOLD_WINDOW_MS = 900 // a card opened this long after a press was opened by it
// A FINGER THAT DRAGS IS NOT A PRESS (the owner, 2026-12-27: "When I drag a menu it nevertheless greys the item I touch"): as iOS does, a touch
// greys only after TOUCH_GREY_MS still on the row — or at once when it lifts sooner (a quick tap still shows); moving MOVE_PX, a scroll or the
// browser taking the touch clears it and the row opens no hold. A mouse greys at once (it does not drag a list).
// A ROW THAT OPENS IN PLACE DOES NOT GREY (the owner, 2026-12-27: "In the expand layout when I press it grays out for a short time. It feels
// like jitter"): a Settings / ⋯ group, a chip in About you — anything with aria-expanded. Its rows opening and its chevron turning are the answer.
export const IN_PLACE = '[aria-expanded]'
// …AND NEITHER DOES A ⋯ (the owner, 2026-12-27: "the expansion is enough. no need to make it grey. same with the ..."): its menu coming up is
// the answer, as a group's opening is — no grey under the finger, none held while the menu is open. Every ⋯ says "More" / "Options".
export const MENU_DOTS = '.wcard-more, [aria-label="More"], [aria-label="Options"], [aria-label="App options"], [aria-label="Session options"]'
const NO_GREY = IN_PLACE + ', ' + MENU_DOTS
export const TOUCH_GREY_MS = 110
export const MOVE_PX = 8
let pressed = null, pressedAt = 0, pending = null, startX = 0, startY = 0, liftT = 0
const held = new Map() // sheet id → the row that opened it

const clearPressing = () => { try { for (const n of document.querySelectorAll('.wb-pressing')) n.classList.remove('wb-pressing') } catch { /* */ } }
const grey = () => { if (pending) { clearTimeout(pending.timer); const t = pending.t; pending = null; if (t.isConnected && !t.disabled) t.classList.add('wb-pressing') } }
const dragged = () => { if (pending) { clearTimeout(pending.timer); pending = null } pressed = null; clearPressing() }
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('pointerdown', (e) => {
    const t = e.target && typeof e.target.closest === 'function' ? e.target.closest(PRESSABLE) : null
    if (pending) { clearTimeout(pending.timer); pending = null }
    clearTimeout(liftT); clearPressing() // the last lift's clear must not wipe this press (a quick second touch lost its grey)
    pressed = t; pressedAt = Date.now(); startX = e.clientX; startY = e.clientY
    if (!t || t.disabled || t.matches(NO_GREY)) return
    if (e.pointerType === 'mouse') { t.classList.add('wb-pressing'); return }
    pending = { t, timer: setTimeout(grey, TOUCH_GREY_MS) }
  }, { capture: true, passive: true })
  document.addEventListener('pointermove', (e) => {
    if (!pressed || e.pointerType === 'mouse') return
    if (Math.abs(e.clientX - startX) > MOVE_PX || Math.abs(e.clientY - startY) > MOVE_PX) dragged()
  }, { capture: true, passive: true })
  document.addEventListener('scroll', () => { if (pressed) dragged() }, { capture: true, passive: true })
  // lifted: a touch too quick for its grey shows it now; the grey stays a moment so a quick tap still shows it
  document.addEventListener('pointerup', () => { grey(); clearTimeout(liftT); liftT = setTimeout(clearPressing, 140) }, { capture: true, passive: true })
  document.addEventListener('pointercancel', dragged, { capture: true, passive: true })
  // NEW SPACE'S PAGES HOLD THEIR ROW TOO (the owner, 2026-12-27: "when picking the model it greys and stays while the other taps are
  // temporary"). The Model card opens through openSheet and kept its row grey; the assistant, Add people, Advanced and People pages are
  // `.cp` cards shown by their own code (classList), so their rows let go at the lift. Every `.cp` that is not a workspace page opens and
  // closes here as a card: the row pressed just before keeps its grey while it is up.
  if (typeof MutationObserver === 'function' && document.documentElement) {
    new MutationObserver((ms) => {
      for (const m of ms) {
        const el = m.target
        if (!el.classList || !el.id || !el.classList.contains('cp') || el.classList.contains('workspace')) continue
        const was = /(^|\s)hidden(\s|$)/.test(m.oldValue || ''), now = el.classList.contains('hidden')
        if (was && !now) holdOpener(el.id, el); else if (!was && now) release(el.id)
      }
    }).observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['class'], attributeOldValue: true })
  }
}

/** util.js openSheet: the card `id` (its root `root`) opens — the row pressed just before keeps its grey until it closes. */
export function holdOpener (id, root) {
  const t = pressed
  if (!t || Date.now() - pressedAt > HOLD_WINDOW_MS || !t.isConnected || t.matches(NO_GREY) || (root && typeof root.contains === 'function' && root.contains(t))) return
  release(id)
  t.classList.add('wb-held'); held.set(id, t)
}
/** util.js closeSheet: the card `id` closed — its opener lets go of the grey. */
export function release (id) {
  const t = held.get(id); if (!t) return
  held.delete(id)
  if (![...held.values()].includes(t)) t.classList.remove('wb-held')
}
