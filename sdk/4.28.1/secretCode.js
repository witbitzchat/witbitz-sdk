// secretCode.js — THE RECOVERY CODE IS SHOWN MASKED, WITH AN EYE TO SHOW IT (the owner, 2026-12-19: "I also want the restore code to be
// shown like **** with a show glyph (and where it is needed a copy) - everywhere"). Every box that shows the code and every field that
// takes it: dots until the eye is tapped. The code is still in the page (Copy, Test this code, a password manager's fill read it): the
// mask keeps it from a glance at the screen, a screenshot or a screen recording — nothing more. Every box that shows it already has
// its Copy button beside it (copyCode, acctCopy, recCopy, acctV2CopyCode).
//
// Masked with the browser's own password dots (-webkit-text-security, as a password field draws them) where it has them — the text stays
// the code, so a copy of the whole box, a find, a test reading it see the code — and with the dots as text where it does not.

const NS = 'http://www.w3.org/2000/svg'
const EYE = 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z|circle:12,12,3'
const EYE_OFF = 'M9.9 4.24A9.1 9.1 0 0 1 12 4c6.5 0 10 7 10 7a13.2 13.2 0 0 1-1.67 2.68|M6.61 6.61A13.5 13.5 0 0 0 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.39-1.61|M14.12 14.12a3 3 0 1 1-4.24-4.24|M2 2l20 20'

// THE DOTS APART (the owner's iPhone, 2026-12-19: "the circles touch each other"): a password field's dots, at a code field's size, run
// into each other — while hidden, the field and the box space them; shown, the code's own spacing comes back
const DOT_SPACING = '0.12em' // a clear gap; more would push a 32-character code well past an iPhone's field
const canDot = () => { try { return !!(globalThis.CSS && CSS.supports && CSS.supports('-webkit-text-security', 'disc')) } catch { return false } }
export const maskCode = (code) => String(code || '').replace(/[^-\s]/g, '•')

function glyph (doc, paths) {
  const s = doc.createElementNS(NS, 'svg')
  for (const [k, v] of [['viewBox', '0 0 24 24'], ['width', '20'], ['height', '20'], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '2'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['aria-hidden', 'true']]) s.setAttribute(k, v)
  for (const p of paths.split('|')) {
    if (p.startsWith('circle:')) { const [cx, cy, r] = p.slice(7).split(','); const c = doc.createElementNS(NS, 'circle'); c.setAttribute('cx', cx); c.setAttribute('cy', cy); c.setAttribute('r', r); s.append(c) } else { const e = doc.createElementNS(NS, 'path'); e.setAttribute('d', p); s.append(e) }
  }
  return s
}
function eyeButton (doc) {
  const b = doc.createElement('button')
  b.type = 'button'; b.className = 'wb-code-eye'
  b.style.cssText = 'flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;padding:0;margin:0;border:0;border-radius:50%;background:transparent;color:inherit;opacity:.7;cursor:pointer;-webkit-tap-highlight-color:transparent'
  b.addEventListener('pointerdown', (e) => e.preventDefault()) // a field keeps its focus (and the keyboard) while its eye is tapped
  const set = (shown) => { b.replaceChildren(glyph(doc, shown ? EYE_OFF : EYE)); b.setAttribute('aria-label', shown ? 'Hide recovery code' : 'Show recovery code'); b.setAttribute('aria-pressed', String(shown)) }
  return { b, set }
}

// THE CODE ITSELF, NEVER ITS DOTS (the 12-21 sync sweep, open since 12-20): where the browser has no password dots the box's text IS the
// dots, and Copy read `box.textContent` — the clipboard got "••••-…" and the button said "Copied ✓". The code each box shows is kept
// on the text it drew (a registered symbol: one module loaded under two addresses still agrees): a box cleared or drawn again answers
// '' or its new code.
const CODE = Symbol.for('witbitz.secretCode.code'), HIDE = Symbol.for('witbitz.secretCode.hide') // HIDE: a field's own "mask again" (resetCodeInput)
/** The code `maskedCode` put in `box` (what Copy and "Test this code" use), or '' when the box no longer shows one. */
export function codeOf (box) {
  try { const t = box && box.querySelector && box.querySelector('.wb-code-text'); return (t && t.parentNode === box && t[CODE]) || '' } catch { return '' }
}

/** A box that SHOWS the code (`box` — its contents are replaced): the code masked, an eye to show / hide it. → { show(on) } */
export function maskedCode (box, code, { doc = globalThis.document } = {}) {
  if (!box || !doc) return { show () {} }
  const text = String(code || '')
  const t = doc.createElement('span'); t.className = 'wb-code-text'; t.style.cssText = 'flex:1 1 auto;min-width:0'
  t[CODE] = text
  const { b, set } = eyeButton(doc)
  const dots = canDot()
  let shown = false
  const render = () => {
    if (dots) { t.textContent = text; t.style.webkitTextSecurity = shown ? 'none' : 'disc'; t.style.setProperty('-webkit-text-security', shown ? 'none' : 'disc') } else t.textContent = shown ? text : maskCode(text)
    t.style.userSelect = t.style.webkitUserSelect = shown ? 'all' : 'none' // a masked code is never selected as dots
    t.style.letterSpacing = shown ? '' : DOT_SPACING
    set(shown)
  }
  b.onclick = () => { shown = !shown; render() }
  box.replaceChildren(t, b)
  box.style.display = 'flex'; box.style.alignItems = 'center'; box.style.gap = '6px'
  render()
  return { show (on) { shown = !!on; render() } }
}

/** A field that TAKES the code: a password field (dots, and the phone's password manager offers its saved code), with an eye. */
export function maskedCodeInput (input, { doc = globalThis.document } = {}) {
  if (!input || !doc || input.dataset.wbMasked === '1') return
  input.dataset.wbMasked = '1'
  input.type = 'password'
  const ownSpacing = input.style.letterSpacing
  input.style.letterSpacing = DOT_SPACING
  const wrap = doc.createElement('span'); wrap.className = 'wb-code-field'; wrap.style.cssText = 'position:relative;display:block;width:100%'
  // the field's own margins move to the wrapper: the eye is centred on the FIELD, not on field + margin (the owner's iPhone, 2026-12-19:
  // the vault's Restore field has a margin below, and the eye sat on its bottom edge)
  try { const cs = doc.defaultView.getComputedStyle(input); wrap.style.margin = cs.margin; input.style.margin = '0' } catch { /* no styles yet: as is */ }
  if (input.style.width && input.style.width !== '100%') { wrap.style.width = input.style.width; input.style.width = '100%' } // a field of a set width: the wrapper takes it, the eye stays inside
  input.parentNode && input.parentNode.insertBefore(wrap, input)
  wrap.append(input)
  input.style.paddingRight = '46px'
  const { b, set } = eyeButton(doc)
  b.style.position = 'absolute'; b.style.right = '4px'; b.style.top = '50%'; b.style.transform = 'translateY(-50%)'
  b.onclick = () => { const shown = input.type === 'password'; input.type = shown ? 'text' : 'password'; input.style.letterSpacing = shown ? ownSpacing : DOT_SPACING; set(shown) }
  set(false)
  input[HIDE] = () => { input.type = 'password'; input.style.letterSpacing = DOT_SPACING; set(false) }
  wrap.append(b)
}
/** EMPTY AND MASKED AGAIN (the 12-21 sync sweep, open since 12-20): a field a screen keeps when it is put away — the hosted vault's
 *  Restore — came back with the code typed before and the eye left open. Clears the field and hides it, as a fresh one starts. */
export function resetCodeInput (input) {
  if (!input) return
  try { input.value = '' } catch { /* */ }
  if (typeof input[HIDE] === 'function') input[HIDE]()
}

/** NOTHING SECRET LEFT BEHIND A CLOSED SHEET (sync sweep 2026-12-19): the sheets that show or take the code are put away by hiding them
 *  (a class, a style), and a shown code, a typed code or a Save in Passwords form stayed in the page. `forget()` runs each time `sheet`
 *  goes from shown to hidden (`isHidden(sheet)`), whatever closed it — its ✕, a pull-down, a tap beside it, a finished flow. */
export function forgetWhenHidden (sheet, isHidden, forget) {
  if (!sheet || typeof MutationObserver !== 'function') return null
  let was = isHidden(sheet)
  const mo = new MutationObserver(() => { const now = isHidden(sheet); if (now && !was) { try { forget() } catch { /* the sheet is closed either way */ } } was = now })
  mo.observe(sheet, { attributes: true, attributeFilter: ['class', 'style', 'hidden'] })
  return mo
}
