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
// A ⋯ GREYS AS ANY BUTTON DOES (the owner, 2026-12-30, a recording of a room's ⋯ menu: "When pressing the three dots they are not greyed out
// the same as the drawer. They should … I meant that there is no feedback"). On 2026-12-27 a ⋯ was left out ("the expansion is enough. no need
// to make it grey. same with the ...") — its menu then dropped down beside it; now its menu is a card that rises from the bottom of the screen
// (util.js MENUS), far from the finger, and the button showed nothing of the press. It greys at the touch and stays grey under its menu.
const NO_GREY = IN_PLACE
// A GLASS BUTTON HAS ITS OWN PRESS — IT DOES NOT ALSO GREY (the owner, 2026-12-30: "I think the effect of pressing x is slightly different
// in each card. check"). Checked: the round glass buttons — every card's ✕ / ‹ among them — swell and light from inside while the finger is
// on them (sheetChrome.js § PRESSED GLASS, 2026-10-14). On top of that this file greyed them: at the lift of a quick tap the light was
// replaced by a flat grey for 0.14 s (the grey is a box-shadow, and so are the glass's rim and light), and a finger that stayed 0.11 s
// turned the button grey mid-press. The vault's cards (Back up & recovery, the lock, Your devices, Plan & credits) have no rule for the
// grey, so their ✕ only lit; the pickers' ✕ (.cp-x) darkened as well. Three effects for one button. Now a glass button shows its own
// press and nothing else, on every card — nor does it stay grey under a card it opened (holdOpener below).
// The bar's ☰ / ‹ / ⋯ joined the glass the same day ("Let's make ☰ and ⋯ also have the same effect … in a round circle with the glow"),
// so a Space's ⋯ shows the glass's press alone; a ⋯ that is no bar button (a card's, a row's) greys as any button.
// ⚑ The same list as sheetChrome.js's `:active` rule (pressHold.test.mjs holds them equal).
export const OWN_PRESS = '.sc-x, .set-back, .cp-x, #lockBack, #scrollBtn, #kbMenuBtn, .conn-filter, .conn-count, .dw-gear, .dw-newspace, .assist-btn, .gear, .computer-pick, #toApp, #searchBtn, #searchClose, .dw-round, .pe-tool, .wcard.fs .bar-tools, .pv-bar .bar-tools, .tb-ic:not(#callHere, #callHereEnd, #liveTopBtn, #artifactBtn), .bar .icon'
// …and the views button beside ⋯: its press is the capsule's it shares with ⋯ (sheetChrome.js § ONE OVAL FOR TWO)
// …nor a tool inside an oval of tools (.bar-tools: a view's Show in chat and ⋯, the viewers' tools) — the oval lights as one
const greys = (t) => !t.matches(OWN_PRESS) && !t.matches('#artifactBtn') && !t.closest('.bar-tools')
export const TOUCH_GREY_MS = 110
export const MOVE_PX = 8
let pressed = null, pressedAt = 0, down = false, pending = null, startX = 0, startY = 0, liftT = 0
const held = new Map() // child sheet id or covered panel → the row to keep grey

// A receding copy of a card owns its own shade. Clear only the live target, never its copies.
function clearPressing () {
  clearTimeout(liftT); liftT = 0
  pressed?.classList.remove('wb-pressing')
}
// Give a quick tap time to show. If its panel is leaving, keep the shade through the
// actual slide or fade. Check after the delay so the click itself never forces layout.
// Only the moving surface matters, never an animation on a child (e.g. a spinner).
function liftAfter (ms, panel) {
  clearTimeout(liftT)
  const timer = liftT = setTimeout(async () => {
    if (panel) {
      // Code moves the list below a fixed header. Spaces moves the drawer itself.
      const surfaces = [panel, ...panel.querySelectorAll(':scope > .sheet-card, :scope > .dw-page')]
      const exits = surfaces.flatMap(el => el.getAnimations?.() || []).filter(a => a.transitionProperty)
      await Promise.allSettled(exits.map(a => a.finished))
    }
    if (timer === liftT) clearPressing() // a new tap or an interrupted slide owns its own timer
  }, ms)
}
function panelChanged (panel, closing) {
  if (!pressed?.classList.contains('wb-pressing') || !panel.contains(pressed)) return
  if (closing) liftAfter(140, panel)
  else clearPressing()
}
// A menu can wait for data before opening its next card (Your usage waits up to 700 ms).
// Keep the shade continuous until the card takes it over, with a limit if nothing opens.
const NAV_ROW = '.dw-tile, .dw-row, .conn-row, button.conn-line, .vs-row, :is(#settingsSheet, #moreSheet) .sheet-opt:not([role="switch"], [data-slide])'
const grey = () => { if (pending) { clearTimeout(pending.timer); const t = pending.t; pending = null; if (t.isConnected && !t.disabled && greys(t)) t.classList.add('wb-pressing') } }
const dragged = () => { if (pending) { clearTimeout(pending.timer); pending = null } down = false; clearPressing(); pressed = null }
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('pointerdown', (e) => {
    const t = e.target && typeof e.target.closest === 'function' ? e.target.closest(PRESSABLE) : null
    if (pending) { clearTimeout(pending.timer); pending = null }
    clearPressing() // the last lift's clear must not wipe this press (a quick second touch lost its grey)
    down = true; pressed = t; pressedAt = Date.now(); startX = e.clientX; startY = e.clientY
    if (!t || t.disabled || t.matches(NO_GREY)) return
    if (e.pointerType === 'mouse') { if (greys(t)) t.classList.add('wb-pressing'); return }
    pending = { t, timer: setTimeout(grey, TOUCH_GREY_MS) }
  }, { capture: true, passive: true })
  document.addEventListener('pointermove', (e) => {
    if (!down || !pressed || e.pointerType === 'mouse') return
    if (Math.abs(e.clientX - startX) > MOVE_PX || Math.abs(e.clientY - startY) > MOVE_PX) dragged()
  }, { capture: true, passive: true })
  // Restoring the destination’s scroll position after a tap is not a drag.
  document.addEventListener('scroll', () => { if (down && pressed) dragged() }, { capture: true, passive: true })
  // lifted: a touch too quick for its grey shows it now; the grey stays a moment so a quick tap still shows it
  document.addEventListener('pointerup', () => {
    if (!down) return
    down = false; pressedAt = Date.now()
    grey(); liftAfter(140)
  }, { capture: true, passive: true })
  document.addEventListener('click', e => {
    if (pressed?.contains(e.target) && pressed.matches(NAV_ROW) && pressed.classList.contains('wb-pressing')) liftAfter(HOLD_WINDOW_MS)
  }, { capture: true, passive: true })
  document.addEventListener('pointercancel', dragged, { capture: true, passive: true })
  // NEW SPACE'S PAGES HOLD THEIR ROW TOO (the owner, 2026-12-27: "when picking the model it greys and stays while the other taps are
  // temporary"). The Model card opens through openSheet and kept its row grey; the assistant, Add people, Advanced and People pages are
  // `.cp` cards shown by their own code (classList), so their rows let go at the lift. Every `.cp` that is not a workspace page opens and
  // closes here as a card: the row pressed just before keeps its grey while it is up.
  if (typeof MutationObserver === 'function' && document.documentElement) {
    const observer = new MutationObserver((ms) => {
      for (const m of ms) {
        const el = m.target
        const old = m.oldValue || ''
        // Views stays visible behind its viewers. They bypass openSheet, and a widget
        // has no id. Its fullscreen class (or a file viewer's visibility) lasts through dismissal.
        const widget = old.includes('wcard') && el.classList.contains('wcard')
        if (widget || el.id === 'imgview' || el.id === 'pdfview') {
          const wasOpen = widget ? /(^|\s)fs(\s|$)/.test(old) : !/(^|\s)hidden(\s|$)/.test(old)
          const open = widget ? el.classList.contains('fs') : !el.classList.contains('hidden')
          if (open === wasOpen) continue
          if (!open) release(el)
          else if (!held.has(el) && pressed?.matches('.vs-row.wb-pressing')) holdOpener(el, el)
          continue
        }
        if (!el.id || !el.classList) continue
        if (m.attributeName === 'hidden') { panelChanged(el, el.hidden); continue }
        if (el.id === 'drawer') {
          const open = el.classList.contains('open')
          if (/(^|\s)open(\s|$)/.test(old) !== open) panelChanged(el, !open)
          continue
        }
        const was = /(^|\s)hidden(\s|$)/.test(old), now = el.classList.contains('hidden')
        if (el.classList.contains('sheet')) {
          // A covered menu owns its selection until it comes back. Its child can itself
          // be covered, or live outside this document (vault and text-entry cards).
          const stay = el.classList.contains('sheet-stay')
          if (stay && !held.has(el) && pressed && el.contains(pressed)) holdOpener(el)
          if (!stay) release(el)
          if (was !== now) panelChanged(el, now)
          continue
        }
        if (!el.classList.contains('cp') || el.classList.contains('workspace')) continue
        if (was && !now) holdOpener(el.id, el); else if (!was && now) release(el.id)
      }
    })
    observer.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['class'], attributeOldValue: true })
    const codeSheet = document.getElementById?.('sheet') // Code uses the hidden attribute on one reusable sheet
    if (codeSheet) observer.observe(codeSheet, { attributes: true, attributeFilter: ['hidden', 'class'], attributeOldValue: true })
  }
}

/** util.js openSheet: the card `id` (its root `root`) opens — the row pressed just before keeps its grey until it closes. */
export function holdOpener (id, root) {
  const t = pressed
  if (!t || (!down && Date.now() - pressedAt > HOLD_WINDOW_MS) || !t.isConnected || t.matches(NO_GREY) || (root && typeof root.contains === 'function' && root.contains(t))) return
  // …AND A GLASS BUTTON DOES NOT STAY GREY EITHER (the owner, 2026-12-30, a recording of a Space's ⋯ with its menu open: "No need to make
  // the three dots grey more than needed"): the page under a card is dimmed now (space.html .sheet::before), and the ⋯ sat on it as a
  // dark circle for as long as its menu was open. Its own press is its answer; what stays grey under a card is a ROW (in a card, a list).
  if (!greys(t)) return
  release(id)
  t.classList.add('wb-held'); held.set(id, t)
  if (!down) clearPressing()
}
/** util.js closeSheet: the card `id` closed — its opener lets go of the grey. */
export function release (id) {
  const t = held.get(id); if (!t) return
  held.delete(id)
  if (![...held.values()].includes(t)) t.classList.remove('wb-held')
}

/** A live list rebuilt the same row. Move both the pending tap and any open card's hold before paint. */
export function transferPress (from, to) {
  if (pressed === from) {
    pressed = to
    if (pending) pending.t = to
    if (from.classList.contains('wb-pressing')) to.classList.add('wb-pressing')
  }
  for (const [key, row] of held) if (row === from) { held.set(key, to); to.classList.add('wb-held') }
}
