// util.js — pure, dep-free leaf helpers (Verified-Client Phase 1). The DOM lookup ($) and formatters,
// imported by space.js and (going forward) every extracted TCB module, so they need no rewiring.

import { env, isIOS, nativePlatform } from './env.js' // leaf: is this frame the vault's (saveTextFile)
import { holdOpener, release as releaseOpener } from './pressHold.js' // what you press greys, and stays grey under the card it opened
import { attachSheetChrome, BACK_SVG, X_SVG } from './sheetChrome.js' // the one chrome every sheet gets: handle, ✕, pull-down, scrim tap, Escape

export const $ = (id) => document.getElementById(id)
// ★ WHERE A SHEET CAME FROM (the owner, 2026-10-10: "Pressing on x — make it return to the settings … This is true for all
//   x. It should return to the sheet it came from … So maybe the x should be changed to <"). A sheet opened while another
//   is open, or right after its opener closed one (Settings → Back up & recovery closes Settings, then opens), remembers
//   that sheet; its corner button is then ‹ and goes back. Pickers use their own close handlers and the same parent stack.
let lastClosed = null, returning = false, dismissing = false // dismissing: the person closed it (✕, scrim, pull, Escape) — never a hand-off
const FROM_WINDOW_MS = 1500
// People, Calendar, etc. are workspace screens. Only the modal pickers take another card's place.
const PICKER = '.cp:not(.workspace)'
const OPEN_CARDS = '.sheet:not(.hidden), ' + PICKER + ':not(.hidden)'
const isPicker = (n) => !!n?.matches?.(PICKER)
// ★ THE CARD A NEW ONE OPENS FROM STAYS STILL UNTIL IT IS COVERED (the owner, 2026-12-30, a recording of Settings → Back up & recovery:
//   "What do you think about this transition?" → "Let's try it"). Since 12-26 the old card slid DOWN as the new one rose: the two
//   crossed, and for ~10 frames the Spaces list behind showed through down to 40 % of the screen — going one step deeper read as Settings
//   closing. Now the old card stands where it is while the new one rises over it and goes, unseen, once it is covered (sheet-under);
//   when the new one closes, the old card is back in its place first (sheet-peek) and the top card slides down off it — it never rises
//   again (sheet-back). At rest nothing changed: one card on the screen, nothing dimmed. The classes only mean something where cards
//   move (space.html, html.sheet-motion): elsewhere a hidden card is simply hidden, as before.
const UNDER = 'sheet-under', PEEK = 'sheet-peek', BACK = 'sheet-back', STAY = 'sheet-stay'
// ★ THREE WAYS OF IT WERE TRIED, THE OWNER CHOSE 'stay' (2026-12-30: "I want to try one last thing. Then I'll choose" → on TestFlight
//   523288: "Yes. That is it"); the other two are kept by this one word:
//   'fade'  — the old card goes once it is covered; what a shorter new card leaves of it at the top fades (TestFlight 523259);
//   'cover' — the same, and the new card is as tall as the old one, so it covers it in full ("It would need padding");
//   'stay'  — the old card STAYS underneath for as long as the new one is open: "just a notch dimmer", its buttons greyed "so it will be
//             clear that they are not active". It takes no touch; a tap on what shows of it is a tap beside the new card (back).
export const CARD_STACK = 'stay'
const fresh = new Set() // cards hidden since the last frame was drawn: nothing of their own slide has been seen yet
function noteFresh (id) {
  fresh.add(id)
  const done = () => fresh.delete(id)
  try { if (typeof requestAnimationFrame === 'function') requestAnimationFrame(done) } catch { /* */ }
  setTimeout(done, 120) // a page not being drawn gets no frame
}
const isSheet = (n) => !!n?.classList?.contains('sheet')
/** It stays where it is, under the card rising over it, and is gone once that one has covered it. */
function under (n) {
  if (!isSheet(n)) return
  n.classList.remove(PEEK, BACK); n.classList.add(UNDER)
  if (CARD_STACK !== 'stay') return
  n.classList.add(STAY)
  if (n.__revive) return
  // Left standing with nothing over it (the card over it was another page's — the vault's — and went without a word): a tap brings it back.
  n.__revive = (e) => {
    if (!n.classList.contains(STAY) || !n.classList.contains('hidden')) return
    try { e.stopImmediatePropagation(); e.preventDefault() } catch { /* */ } // this tap is not also a tap beside the card it brings back (the chrome's scrim tap)
    peek(n)
    returning = true
    try { goBackTo(n.id) } finally { returning = false }
  }
  try { n.addEventListener('click', n.__revive, true) } catch { /* */ }
}
/** It is back in its place at once, under the card that is leaving; opened from here it does not rise. */
function peek (n) { if (!isSheet(n)) return; n.classList.remove(UNDER, STAY); n.classList.add(PEEK) }
// ★ THE NEW CARD COVERS THE OLD ONE IN FULL (the owner, the same day, on the first build of this: "what will work well is that the second
//   card will slide up and cover the first card in full. It would need padding"): a card opened from another is at least as TALL as
//   that one — its own contents at the top, the rest its own empty ground — so nothing of the old card is left showing over it, and
//   the old one can go the moment the rise ends with nothing to fade. `--cover` on the card (space.html: min-height); not where cards
//   are windows in the middle of the screen (a computer), and never against a keyboard (space.html lets the keys win).
const heights = new Map() // a card → how tall it stood when it was last put away
const WINDOWED = '(min-width: 900px) and (min-height: 500px)' // space.html § A CENTRED CARD…
const windowed = () => { try { return typeof matchMedia === 'function' && matchMedia(WINDOWED).matches } catch { return false } }
const cardOf = (n) => { try { return n.querySelector(':scope > .sheet-card') } catch { return null } }
function noteHeight (id, n) { try { const h = cardOf(n)?.getBoundingClientRect?.().height; if (h > 0) heights.set(id, h) } catch { /* */ } }
function cover (root, h) {
  const c = isSheet(root) && cardOf(root); if (!c || !c.style) return
  if (h > 0 && CARD_STACK === 'cover' && !windowed()) c.style.setProperty('--cover', Math.round(h) + 'px'); else c.style.removeProperty('--cover')
}
function hideCard (id) {
  const n = $(id)
  if (!n.classList.contains('hidden')) { noteFresh(id); noteHeight(id, n) }
  n.classList.add('hidden')
  n.classList.remove(PEEK)
  releaseOpener(id)
}
/** Closed because a card of ANOTHER page rises over it (the hosted app's vault draws Back up & recovery and the lock card over the app). */
/** …it answers how tall that card must be to cover this one in full (0: no such need — a computer's windows). */
export function closeSheetUnder (id) { try { under($(id)) } catch { /* */ } closeSheet(id); return CARD_STACK !== 'cover' || windowed() ? 0 : Math.round(heights.get(id) || 0) }
/** About to be opened again by the card that covered it closing — in another page (the vault's card: `openSettings`). */
export function backInPlace (id) { try { const n = $(id); if (n && n.classList.contains('hidden')) peek(n) } catch { /* */ } }
// ★ …AND UNDER WHAT IS NOT A CARD OF openSheet (the owner, 2026-12-30, on TestFlight 523396: "your name, your usage, plan & credist slide
//   are not good", "also verify this device slide is not good"): the TEXT BOX (textSheet.js — Your name, Verify this device, Rename this
//   Space) is shown by its own code and parks nothing, so its callers closed Settings first: Settings slid away, the list showed, the box
//   rose; a cancel raised Settings from the bottom again. `holdUnder` stands the card under the box as under any card; `returnTo` puts it
//   back in its place when the box goes, whatever was answered.
//   The box comes with the KEYS, and in the hosted / iPhone app the app's frame gets shorter with them: a card sits on the frame's bottom
//   edge and is no taller than the frame, so it would ride up and shrink. It is held by its own numbers (`pin`) until it is the card
//   again and the frame is whole ("the card underneath should not move", 2026-10-16).
const PINS = ['inset', 'top', 'left', 'right', 'bottom', 'height'], CARD_PINS = ['height', 'min-height', 'max-height']
const pinned = new Map() // a card held by its numbers → { h: the page's height then, timer, was: what its style held before }
function unpin (id) {
  const p = pinned.get(id); if (!p) return
  pinned.delete(id); clearInterval(p.timer)
  for (const [el, k, v, pr] of p.was) try { if (v) el.style.setProperty(k, v, pr); else el.style.removeProperty(k) } catch { /* */ } // what the card set on itself (a height of its own) is put back
}
function pin (id, n) {
  unpin(id)
  if (windowed()) return
  try {
    const c = cardOf(n), r = n.getBoundingClientRect(), ch = c && c.getBoundingClientRect().height
    if (!(r.height > 0) || !(ch > 0)) return
    const was = [...PINS.map((k) => [n, k]), ...CARD_PINS.map((k) => [c, k])].map(([el, k]) => [el, k, el.style.getPropertyValue(k), el.style.getPropertyPriority(k)])
    const set = (el, k, v) => el.style.setProperty(k, v, 'important')
    set(n, 'inset', 'auto'); set(n, 'top', Math.round(r.top) + 'px'); set(n, 'left', '0'); set(n, 'right', '0'); set(n, 'bottom', 'auto'); set(n, 'height', Math.round(r.height) + 'px')
    for (const k of CARD_PINS) set(c, k, Math.round(ch) + 'px')
    pinned.set(id, { h: innerHeight, timer: 0, was })
  } catch { /* */ }
}
/** The open card `id` stands under something that is not a card of openSheet (the text box). False: it was not open — nothing held. */
export function holdUnder (id) {
  let n = null
  try { n = $(id) } catch { /* */ }
  if (!n || !isSheet(n) || n.classList.contains('hidden')) return false
  pin(id, n)
  closeSheetUnder(id)
  return true
}
/** What stood over the card `id` is gone: it is the card again, in its place (never rising), drawn afresh as its own opener draws it. */
export function returnTo (id) {
  let n = null
  try { n = $(id) } catch { /* */ }
  if (!n) return
  const p = pinned.get(id)
  if (p) { // let go once the page is as tall as it was (the keys are down), or after a moment
    const t0 = Date.now()
    p.timer = setInterval(() => { let whole = true; try { whole = innerHeight >= p.h - 2 } catch { /* */ } if (whole || Date.now() - t0 > 1500) unpin(id) }, 50)
  }
  if (!n.classList.contains('hidden')) return
  backInPlace(id)
  returning = true
  try { goBackTo(id) } finally { returning = false }
}
export function closeSheet (id) {
  const n = $(id), was = n.classList.contains('hidden')
  if (!was) lastClosed = dismissing || isPicker(n) || isConfirm(n) ? null : { id, at: Date.now() }
  hideCard(id)
  if (was) n.classList.remove(UNDER, STAY) // closed for good while it stood under another card: it goes, as any closed card
  unpark(id)
}
/** Leaving for a different screen or finishing the whole flow: no parent should slide back over it. */
export function closeSheetStack (id) {
  while (id) {
    const parent = parked.get(id)
    parked.delete(id)
    closeSheet(id)
    id = parent
  }
  lastClosed = null
}
/** The sheet `id` was opened from — '' when none (opened from the chat, the menu, a link). */
export const sheetFrom = (id) => { try { return $(id).dataset.from || '' } catch { return '' } }
function noteFrom (root, id) {
  if (returning) { root.dataset.from = root.dataset.from || ''; return } // going BACK keeps the parent's own parent
  let from = ''
  try { const other = [...document.querySelectorAll(OPEN_CARDS)].find((n) => n.id && n.id !== id && !isConfirm(n)); if (other) from = other.id } catch { /* */ }
  if (!from && !isPicker(root) && lastClosed && lastClosed.id !== id && Date.now() - lastClosed.at < FROM_WINDOW_MS) {
    // ★ A CHILD HANDING BACK IS A RETURN, NOT A NEW STEP (the owner, 2026-10-20: Contact info → Edit → ✓ "comes back with <
    //   instead of x. I think I have it also somewhere else"): the sheet just closed was opened FROM this one, so this one
    //   keeps the parent it had — the card is where it was, not one step deeper into the one it opened.
    const child = $(lastClosed.id)
    if (child && child.dataset.opener === id) { root.dataset.from = root.dataset.from || ''; return }
    from = lastClosed.id
  }
  root.dataset.opener = from // where it was opened from, even on a card whose corner is always ✕ (the return check above reads it)
  root.dataset.from = root.dataset.noBack === '1' ? '' : from // a card whose corner is always ✕ (an edit card: ✕ = discard or exit, its own handler asks)
}
/** Dress the corner button for where this sheet stands: ‹ back to its parent, or ✕. Its click goes back when there is one. */
function setCorner (x, back) {
  x.innerHTML = back ? BACK_SVG : X_SVG
  x.setAttribute('aria-label', back ? 'Back' : 'Close'); x.title = back ? 'Back' : 'Close'
}
function dressBack (root, card, close) {
  const x = card && card.querySelector(':scope > .sc-head .sc-x, .sc-x')
  if (!x) return
  setCorner(x, !!root.dataset.from)
  if (x.dataset.backWired) return
  x.dataset.backWired = '1'
  x.addEventListener('click', (e) => { // ahead of the chrome's own close (capture): back = close this one, reopen the parent
    const from = root.dataset.from
    if (!from || !document.getElementById(from)) return
    e.stopImmediatePropagation(); e.preventDefault()
    close()
    if (isPicker($(from))) return // unpark already restored the picker, including its selection and scroll
    returning = true
    try { goBackTo(from) } finally { returning = false }
  }, true)
}
// A parent reopened the way its own opener would — through its row's click when it has one (it renders its contents), else
// the plain open.
const byButton = (id) => () => { const b = document.getElementById(id); if (b) { b.click(); return true } return false }
const BACK_OPENERS = { settingsSheet: byButton('dwSettings'), moreSheet: byButton('moreBtn') } // both draw their rows as they open
/** A sheet that renders its contents when opened registers how to reopen it, so ‹ back from a child redraws it. */
export const setBackOpener = (id, fn) => { BACK_OPENERS[id] = () => { fn(); return true } }
function goBackTo (id) { if (!(BACK_OPENERS[id] && BACK_OPENERS[id]())) openSheet(id) }
// ★ A NEW CARD TAKES THE OLD ONE'S PLACE (the owner, 2026-12-26: "when a card is open and a new card rises then the old card closes …
//   this is especially true for settings"; before, since 2026-12-09, Settings stayed dimmed UNDER its cards). A card opened from an
//   open card PARKS it (since 2026-12-30 the old card stands still under the new one until it is covered, § UNDER above — it slid down
//   as the new one rose, and the two crossed). When the new card closes — ✕, ‹, a pull, a tap outside, Escape,
//   or its own Done — the parked card comes back, as it was there before; a card the new one hands off to (closed, and another
//   opened at once) leaves it parked under that one instead. Closing a parked card for good (closeSheet on it) ends that.
//   Settings closes itself before most of its cards open (a hand-off): it is parked all the same. A confirm (a centred question)
//   stays OVER its card, never parks it.
const SETTINGS = 'settingsSheet', RETURN_AFTER_MS = 80
// THE MENUS CLOSE THEMSELVES BEFORE THE CARD THEY OPEN (a hand-off): they are the card it opened from all the same. Settings since 12-26;
// a Space's ⋯ menu since 2026-12-30 (the owner, having chosen the card that stays underneath: "And in the space menu when pressing ..."),
// and People's cards the same hour ("And in people the menus should also slide the same way" — a recording: Contact info → Edit, the
// Contact info card went and the list showed): a person's Contact info (→ Edit contact) and a Space's member list (→ a member's card);
// and the connectors ("Sliding should also work in connectors" — a recording: the catalogue → Your connectors): the catalogue and the
// page of your own connectors. Not a connector's own card: its buttons start flows that end somewhere else (a setup, a sign-in).
// ⚑ A card belongs here when it is a PLACE one comes back to; a step of a flow that ends (a form → its result) does not.
const MENUS = new Set([SETTINGS, 'moreSheet', 'personSheet', 'whoSheet', 'connSheet', 'connMineSheet'])
const parked = new Map() // the card on screen → the card it parked
const coming = new Map() // a parked card on its way back → its timer
function park (root, id) {
  if (parked.has(id)) return // reopened (back from its own child): what it parked stays parked
  const from = root.dataset.opener || ''
  if (!from || from === id || isConfirm(root)) return
  const p = $(from); if (!p || isConfirm(p)) return
  const open = !p.classList.contains('hidden')
  if (!open && !MENUS.has(from)) return // a hand-off from another card: as before, nothing comes back
  // It stands still under this one while this one rises (see UNDER) — also when it closed itself a moment ago (Settings does, before
  // most of its cards open) and nothing of its slide has been drawn yet. Once its slide has been seen it goes on sliding, as before.
  const stays = !isPicker(p) && (open || fresh.has(from))
  if (stays) under(p)
  if (open) hideCard(from)
  if (stays) cover(root, heights.get(from))
  // over it, whatever layer that card is on (most are on one; a few are raised by name) and wherever the two stand in the page
  if (stays && isSheet(root)) try { const z = Number(getComputedStyle(p).zIndex); if (z > 0) { root.style.zIndex = String(z + 1); root.dataset.raised = '1' } } catch { /* */ }
  parked.set(id, from)
}
function unpark (id) {
  if (coming.has(id)) { clearTimeout(coming.get(id)); coming.delete(id) } // closed for good just before it came back (the room map: its card, then Settings)
  for (const [k, v] of [...parked]) if (v === id) parked.delete(k) // closed for good: no card brings it back
  const p = parked.get(id); if (!p) return
  parked.delete(id)
  // A picker temporarily borrows the screen. Resume the actual DOM in the same frame, without
  // rebuilding the list, resetting form fields or waiting for the legacy close-then-open window.
  if (isPicker($(id)) || isPicker($(p))) {
    lastClosed = null
    $(p)?.classList.remove('hidden')
    return
  }
  try { const n = $(p); if (n && n.classList.contains('hidden')) peek(n) } catch { /* */ } // in its place at once, under the card that is leaving
  coming.set(p, setTimeout(() => {
    coming.delete(p)
    const n = $(p)
    const covered = () => { try { if (n && n.classList.contains(PEEK)) under(n) } catch { /* */ } } // another card rises over it instead
    if ([...parked.values()].includes(p)) return covered() // parked again meanwhile, under the card this one handed off to
    // Another card took its place (the one that closed handed off to it): it stands under THAT one and comes back when it closes —
    // a card left standing with nothing to bring it back would stay there, dimmed, for good. Where it cannot (a confirm, a full-screen
    // page, a card that already has one under it), it is put away as before.
    let top = null
    try { top = [...document.querySelectorAll(OPEN_CARDS)].find((c) => c.id && c.id !== p) || null } catch { return }
    if (top) {
      if (n && n.classList.contains(PEEK)) { if (isSheet(top) && !isConfirm(top) && !parked.has(top.id)) { parked.set(top.id, p); under(n) } else n.classList.remove(PEEK) }
      return
    }
    if (!n || !n.classList.contains('hidden')) return
    returning = true
    try { goBackTo(p) } finally { returning = false }
  }, RETURN_AFTER_MS))
}
const isConfirm = (root) => { try { return !!root.querySelector(':scope .csheet-card') } catch { return false } }

// A bottom sheet is a `.hidden`-toggled element. Its first open dresses it: the 26 sheets of space.html were built by
// many hands with a Cancel row here and a handle there — the chrome is attached at this one chokepoint, so they all
// pull down, close on a scrim tap and on Escape, and carry the same handle and ✕ (attach is idempotent).
export const openSheet = (id, { replace } = {}) => {
  const root = $(id), picker = isPicker(root)
  const card = !picker && typeof root.querySelector === 'function' ? root.querySelector('.sheet-card, .csheet-card') : null // pickers already have their own chrome
  // ✕, pull-down, scrim tap and Escape do exactly what the sheet's own Cancel/Close does — its handler may resolve a
  // promise (the confirm) or stop a camera (the scanner) — and only a sheet with no such button is simply hidden.
  // The sheet's own way out: its `.sheet-cancel` row, or any button that just says Cancel/Close (the views picker's
  // `#vsCancel` is a `.sheet-opt`). "Done" is left alone — on some sheets it finishes a flow rather than dismissing.
  const ownClose = () => card && ([...card.querySelectorAll('button')].find((b) => b.classList.contains('sheet-cancel') || b.classList.contains('csheet-cancel') || /^(cancel|close)$/i.test(b.textContent.trim())) || null)
  const close = () => { dismissing = true; try { const b = ownClose(); if (b) b.click(); else closeSheet(id) } finally { dismissing = false } }
  // The confirm is a centred QUESTION: it gets the ways out (pull, scrim, Escape = "no") but not a handle and ✕ over
  // its two answers.
  const chrome = card && attachSheetChrome(root, { card, close, isOpen: () => !root.classList.contains('hidden'), head: !card.classList.contains('csheet-card') })
  // The Cancel/Close row under a ✕ is the same button twice (the owner: "remove the cancel close"). It stays in the DOM
  // — the chrome's close() clicks it, so a sheet's own close handler still runs — but it is no longer shown. A handle
  // the sheet brought itself (the views picker's `.sheet-grip`) goes the same way: one handle, the chrome's ("sometimes
  // there are two handles" — the owner's screenshot).
  if (chrome && chrome.head) {
    for (const b of card.querySelectorAll('button')) if (b.classList.contains('sheet-cancel') || /^(cancel|close)$/i.test(b.textContent.trim())) b.classList.add('sc-gone')
    for (const g of card.querySelectorAll('.sheet-grip')) g.classList.add('sc-gone')
  }
  if (replace && parked.has(replace)) {
    // A transient action menu hands its parent straight to the editor. Never paint the parent in between.
    const parent = parked.get(replace)
    parked.delete(replace)
    hideCard(replace)
    parked.set(id, parent)
    root.dataset.opener = root.dataset.from = parent
  } else {
    if (replace) closeSheet(replace)
    noteFrom(root, id)
  }
  if (chrome && chrome.head) dressBack(root, card, close)
  if (picker) {
    const x = root.querySelector('.cp-head .cp-x')
    if (x) setCorner(x, !!root.dataset.from)
  }
  if (root.classList.contains('hidden') && !parked.has(id)) { cover(root, 0); if (root.dataset && root.dataset.raised) { root.style.zIndex = ''; delete root.dataset.raised } } // opened anew: its own height and layer, unless it opens from a card (park)
  if (root.dataset && typeof document.querySelectorAll === 'function') park(root, id)
  if (root.classList.contains('hidden')) {
    holdOpener(id, root)
    // Standing in its place already (PEEK): it is simply there again, it does not rise. Decided only as it opens — a card that is open
    // must not gain or lose BACK (its rise would start in the middle of the screen).
    if (root.classList.toggle) root.classList.toggle(BACK, root.classList.contains(PEEK))
    root.classList.remove(UNDER, PEEK, STAY)
  }
  root.classList.remove('hidden')
}
export const fmtAgo = (t) => { const s = Math.max(0, (Date.now() - t) / 1000); return s < 90 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' d ago' }
export const fmtDay = (t) => { try { return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) } catch { return '' } }
export const fmtByteCount = (n) => { n = Number(n) || 0; return n < 1024 ? n + ' B' : n < 1048576 ? Math.round(n / 1024) + ' KB' : (n / 1048576).toFixed(1) + ' MB' }
export const fmtBytes = (b64) => fmtByteCount(Math.round((b64.length * 3) / 4))
export const lsGet = (k) => { try { return localStorage.getItem(k) } catch { return null } }
// ★ DIAGNOSTICS ARE OFF UNTIL SOMEONE ASKS FOR THEM. "Offline readiness" and "Crash trail" are instruments, not
// features: every person who opens Settings reads them as things they are supposed to understand, and neither has an
// action attached for an ordinary user (the owner, 2026-09-25). They still RECORD always — only the rows are hidden.
// ⛑ A URL flag alone cannot be the way in. The installed app opens at its own start_url, and Safari's localStorage is
//    a different store from the installed app's — which is exactly why crashTrail's row exists inside the app at all.
//    So the unlock is also five taps on the build line in Settings (settingsSheet.js), which works with no keyboard,
//    no URL bar, and no second browser.
export const diagOn = () => {
  try {
    const u = new URLSearchParams(location.search).get('diag')
    if (u === '1') { localStorage.setItem('space:diag', '1'); return true }
    if (u === '0') { localStorage.removeItem('space:diag'); return false }
    return localStorage.getItem('space:diag') === '1'
  } catch { return false }
}
export const u8ToB64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]); return btoa(s) }
export const mkFp = (mk) => { const s = String(mk || ''); if (!s) return '—'; let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0; return h.toString(16).slice(0, 6) } // one-way fingerprint; two devices with the SAME room must share this or they can't read each other's state
export const b64ToU8 = (s) => { const b = atob(s); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u }
export const b64url = (u8) => u8ToB64(u8).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

// A first message that carries NO subject must not become the room's name. The heuristic titler fires on the first
// message and marks the room `titled`, which is sticky — so "Hi" became a Space's permanent name, replacing the
// agent's own name and blocking the LLM titler that would have described the conversation.
// Deliberately conservative: only obvious greetings/acknowledgements, or a message too short to carry a subject.
// Anything else still titles as before — a wrong-but-descriptive title is better than none, an empty pleasantry is not.
const TRIVIAL_TITLE = new Set([
  'hi', 'hii', 'hey', 'hello', 'yo', 'sup', 'hiya', 'howdy', 'good morning', 'good evening', 'good afternoon',
  'thanks', 'thank you', 'thx', 'ty', 'ok', 'okay', 'k', 'kk', 'yes', 'yep', 'yeah', 'no', 'nope', 'sure',
  'cool', 'nice', 'great', 'excellent', 'perfect', 'awesome', 'lol', 'test', 'testing', 'ping',
  'שלום', 'היי', 'הי', 'אהלן', 'תודה', 'תודה רבה', 'אוקיי', 'אוקי', 'בסדר', 'כן', 'לא', 'מעולה', 'מצוין', 'בדיקה',
])

/** Would `s` make a useless room title? (a greeting/acknowledgement, or too short to carry a subject) */
export function isTrivialTitle(s) {
  const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim().replace(/[?!.,;:…]+$/u, '').toLowerCase()
  if (!t) return true
  if (TRIVIAL_TITLE.has(t)) return true
  // No letters at all (emoji-only, punctuation, digits) says nothing about the subject either.
  if (!/\p{L}/u.test(t)) return true
  // One short word is a greeting in some language we haven't listed; two+ words are allowed to be terse.
  return t.split(' ').length === 1 && t.length <= 4
}

// ── small shared pieces the personal views (calendar / tasks / people) and their agent tools have in common ──
/** An empty-state block for a workspace view: big glyph, title, optional one-liner. */
export function wsEmpty(icon, title, text) {
  const box = document.createElement('div'); box.className = 'ws-empty'
  const k = document.createElement('div'); k.className = 'ws-empty-k'; k.textContent = icon; box.appendChild(k)
  const t = document.createElement('div'); t.className = 'ws-empty-t'; t.textContent = title; box.appendChild(t)
  if (text) { const p = document.createElement('div'); p.className = 'ws-empty-p'; p.textContent = text; box.appendChild(p) }
  return box
}
export const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many)
/** A fresh local uid for a calendar/task/contact item — random when the platform allows, time-derived otherwise. */
export const newUid = () => { try { return 'u-' + [...crypto.getRandomValues(new Uint8Array(10))].map((x) => x.toString(36)).join('').slice(0, 14) } catch { return 'u-' + Date.now().toString(36) } }
/** Hand the user a text file (an .ics / .vcf / .md export) through a transient object URL. */
// FRAMED? ASK THE VAULT TO SAVE. `<a download>` on a blob is INERT inside a cross-origin iframe on iOS — it throws
// nothing and does nothing, so an export "succeeds", says so, and no save sheet ever appears. The vault is the
// top-level document and can actually perform the save, so hand it the bytes. Content only; no key material.
// Unframed (the standalone app) is unchanged — the link path below still runs.
export function saveTextFile(name, text, mime) {
  const type = mime || 'text/plain;charset=utf-8'
  try {
    if (typeof window !== 'undefined' && window.top && window.top !== window) {
      // TARGET THE FRAMER EXPLICITLY. This payload is the user's DECRYPTED conversation, so '*' would be careless even
      // though the app's own CSP frame-ancestors admits only the vault. ancestorOrigins names the real top origin;
      // where the browser does not provide it, fall through to the link rather than broadcast.
      const top = (() => { try { return (location.ancestorOrigins && location.ancestorOrigins[location.ancestorOrigins.length - 1]) || '' } catch { return '' } })()
      // ONLY THE VAULT answers saveFile: in the regular app's assistant panel (same origin) or an embed (another host that is
      // not our vault) the bytes went to a page that ignores them, and nothing was saved (2026-10-17) — those take the link.
      if (top && top !== location.origin && env.crossOrigin) { window.top.postMessage({ ch: 'vcHandoff', t: 'saveFile', name, text, mime: type }, top); return }
    }
  } catch (e) { /* cross-origin probe threw → fall through to the link */ }
  const url = URL.createObjectURL(new Blob([text], { type })); const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000)
}

// HTML-escape third-party text before it is interpolated into markup (moved from space.js, verified-client split step 50).
export function escapeHtml(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c])) }
// A ledger entry id, canonical across the mirror: an entry mirrored from a shared room carried a `sh:<room>:` prefix once;
// pins and captions key on the canonical form (moved from space.js, step 50).
import { canonId, entryKeyOf } from './ledgerView.js' // the one rule, shared with the SDK (docs/sdk-convergence.md 4d)
export { canonId }

// ★ THE MESSAGE KEY — and the SERVER computes the same string (agent/spaceService.mjs `entryKey`). Keep the two in
// step or a reaction lands on nothing: the server recomputes this from its own ledger and 404s a target it cannot
// find, so drift shows up as "the emoji does nothing" rather than as an error. A member's entry `id` is the MEMBER
// id — two of their messages differ only by `ts` — so neither half identifies a message alone; the pair does.
export const entryKey = entryKeyOf // ledgerView.js — the SDK keys reactions and replies the same way

// A FIELD IS FOCUSED BY ITSELF ONLY WHERE THERE IS A MOUSE (the owner, 2026-10-14: "When I press a contact in android it
// automatically opens the composer. On iPhone the composer stays closed. On iPhone it is better" → "Sweep for this auto
// focus"). iOS ignores a focus that runs outside the tap (a timer, after a load); Android raises the keyboard for it. A
// focus made INSIDE a tap (Reply, Rename, the search icon) is the person asking to type and stays as it is.
export const hasMouse = () => { try { return matchMedia('(hover:hover) and (pointer:fine)').matches } catch { return false } }
// Cards follow the desktop shell even when its window is snapped or its only input is touch.
// In a browser, a mouse gets the desktop layout. Other devices retain each sheet's responsive CSS.
export function configureDesktopDialogs () {
  const platform = nativePlatform()
  const desktop = platform ? ['windows', 'macos', 'linux'].includes(platform) : hasMouse() && !isIOS() && !/Android/.test(navigator.userAgent)
  if (!desktop) return
  document.documentElement.classList.add('desktop-dialogs')
  for (const style of document.querySelectorAll('style[data-desktop-dialogs]')) style.media = 'all'
  for (const style of document.querySelectorAll('style[data-phone-dialogs]')) style.media = 'not all'
}
export function focusIfMouse(el) { if (el && hasMouse()) { try { el.focus() } catch { /* a nicety */ } } }
