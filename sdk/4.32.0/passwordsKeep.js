// passwordsKeep.js — THE RECOVERY CODE IN THE PHONE'S PASSWORDS (the owner, 2026-12-16: "Can I use iPhone capabilities to store the
// restore code" → "Yes"). iOS's Passwords (iCloud Keychain: end-to-end encrypted, synced to the person's Apple devices, filled
// with Face ID) keeps a password for a site when a FORM with a username field and a password field is submitted — WebKit reads it
// as the form is sent (before any handler), so the page may cancel the submission itself. The iPhone app is registered for
// webcredentials:spaces.witbitz.chat (Spaces.entitlements), the vault's address, where these cards are drawn, so the app gets the
// same offer as Safari. Browsers with their own password managers (Chrome, Edge) read the same markup.
//
// ⚑ iOS decides on its own whether to offer "Save Password" — nothing here can force it, and nothing here can see whether it was
//   saved. So the card's own words never say "saved": the button only hands the code over, and the Copy button stays beside it.
// ⚑ The code is handed over only on the person's tap — never by itself.
// ⚑ The other half: a restore field marked `current-password` (with a username field before it) is where iOS offers the saved
//   code back — `fillFromPasswords`. A field stays a TEXT field: the code is long, and a person typing it must see it.

// The two fields iOS reads: present and laid out (a display:none field is no field to WebKit's AutoFill), but not seen. The user name
// is a TEXT field: `autocomplete="username"` is what names it, and a hidden type=email field would be the page's first email field
// to anything that looks for one (the vault's own tests did).
export const UNSEEN = 'position:absolute;width:1px;height:1px;margin:0;padding:0;border:0;opacity:0.01;overflow:hidden;pointer-events:none'
export const SAVE_LABEL = 'Save in Passwords'
export const SAVE_DONE = 'If your phone asked, choose Save Password'
export const SAVED_NATIVE = 'Saved in your password manager ✓'
// The way back to a saved code, named for WHERE it is (the owner, 2026-12-17: "Use a saved code is not clear") — a link under the field
export const FILL_LABEL = '🔑 Fill from Passwords' // the iPhone app (Apple's Passwords)
export const FILL_LABEL_ANDROID = '🔑 Fill from saved passwords' // the Android app (Google Password Manager)

// ★ THE ANDROID APP (the owner, 2026-12-16: "For android are there similar tools" → "Yes"): its web view's autofill is patchy, so the
//   app's own bridge asks Android's Credential Manager (PasswordKeep.kt): Android's "Save password?" sheet, and its sheet to pick a
//   saved one back. Only the vault's top page, on its own address, by the per-launch capability (/__witbitz/push-key) — as the
//   security key (acctV2WebAuthn.js): a saved code is handed to no other page. Here it can be known whether the code was saved.
export function androidPasswords ({ win = globalThis.window } = {}) {
  try {
    if (!win || win !== win.top || !win.location || win.location.origin !== 'https://spaces.witbitz.chat') return null
    const b = win.WitbitzAttest
    return b && typeof b.passwordSaveStart === 'function' && typeof b.passwordFillStart === 'function' && typeof b.passwordResult === 'function' ? b : null
  } catch { return null }
}
const SHEET_WAIT_MS = 3 * 60 * 1000
/** → the sheet's answer: { saved } | { user, code } | { error, code } — never throws. */
export async function askAndroid (bridge, op, args = [], { fetchKey = () => fetch('/__witbitz/push-key', { cache: 'no-store', redirect: 'error' }).then((r) => (r.ok ? r.text() : '')), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now } = {}) {
  try {
    const key = String((await fetchKey()) || '').trim(); if (!key) return { error: 'no key', code: 'failed' }
    const id = String((op === 'save' ? bridge.passwordSaveStart(key, ...args) : op === 'fillQuiet' ? bridge.passwordFillQuietStart(key) : bridge.passwordFillStart(key)) || '')
    if (!id) return { error: 'refused', code: 'failed' }
    const until = now() + SHEET_WAIT_MS
    let ans = ''
    while (!ans && now() < until) { await sleep(300); ans = String(bridge.passwordResult(key, id) || '') }
    return ans ? JSON.parse(ans) : { error: 'no answer', code: 'failed' }
  } catch (e) { return { error: String((e && e.message) || e), code: 'failed' } }
}

// ★ THE iPHONE APP (the owner, 2026-12-16: "I pressed save on password. It doesn't open the iPhone save passwords"): in the app's web
//   view iOS offers nothing for a submitted form, so the app's own bridge asks iOS (PasswordsBridge.swift): its "Save password?" alert
//   and its sheet to pick a saved password back. The vault's top page alone, as on Android.
export function applePasswords ({ win = globalThis.window } = {}) {
  try {
    if (!win || win !== win.top || !win.location || win.location.origin !== 'https://spaces.witbitz.chat') return null
    const b = win.WitbitzPasswords
    return b && typeof b.save === 'function' && typeof b.fill === 'function' ? b : null
  } catch { return null }
}
const asObject = (x) => { try { return typeof x === 'string' ? JSON.parse(x) : (x && typeof x === 'object' ? x : { error: 'no answer', code: 'failed' }) } catch { return { error: 'unreadable', code: 'failed' } } }
/** The app's own way to the phone's password manager, where there is one (the iPhone or the Android app) → { save, fill } | null. */
export function nativePasswords ({ win = globalThis.window } = {}) {
  const apple = applePasswords({ win })
  // fillQuiet: the same pick, but the phone shows its sheet only when a code is saved there — an app build from before it has none (null)
  const failed = (e) => ({ error: String((e && e.message) || e), code: 'failed' })
  if (apple) return { platform: 'apple', save: (u, c) => Promise.resolve().then(() => apple.save(u, c)).then(asObject, failed), fill: () => Promise.resolve().then(() => apple.fill()).then(asObject, failed), fillQuiet: typeof apple.fillQuiet === 'function' ? () => Promise.resolve().then(() => apple.fillQuiet()).then(asObject, failed) : null }
  const android = androidPasswords({ win })
  if (android) return { platform: 'android', save: (u, c) => askAndroid(android, 'save', [u, c]), fill: () => askAndroid(android, 'fill'), fillQuiet: typeof android.passwordFillQuietStart === 'function' ? () => askAndroid(android, 'fillQuiet') : null }
  return null
}

/** Run `fn` once, the first time `el` is on screen with a size (Restore's field is built while its card is still hidden). */
function whenShown (el, fn) {
  let done = false
  const go = () => { if (done) return; done = true; try { fn() } catch { /* the link stays */ } }
  try {
    if (typeof IntersectionObserver !== 'function') { if (el.offsetWidth || el.offsetHeight) go(); return }
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting && e.boundingClientRect.width > 0)) { io.disconnect(); go() } })
    io.observe(el)
  } catch { /* not in a page: nothing asked */ }
}

function unseenInput (doc, { type, name, autocomplete, value, id }) {
  const i = doc.createElement('input')
  i.type = type; i.name = name; i.autocomplete = autocomplete; i.value = value || ''
  if (id) i.id = id
  i.tabIndex = -1; i.setAttribute('aria-hidden', 'true'); i.readOnly = true
  i.style.cssText = UNSEEN
  return i
}

/**
 * A small form whose one visible part is the "Save in Passwords" button: the account's email as the user name, the code as the
 * new password. A tap submits it (the phone's password manager reads it then) and the submission goes nowhere.
 * → the <form>; `onTap` (optional) is told after the hand-over.
 */
// ★ ASKED BY ITSELF IN THE APPS (the owner, 2026-12-16: "Why do I need to press save in passwords for it to suggest?" → "Yes. Also in
//   show recovery code"): where the app has its own way to the phone's password manager, showing a code brings up the phone's "Save
//   password?" by itself — the person still chooses Save or Not Now there, so nothing is kept without their tap. Once per code per
//   page (memory only, nothing stored): reopening the sheet does not ask again; the button stays for another try. A browser has no
//   such way: there the button alone.
const offered = new Set()
// ON SCREEN: in the page AND drawn — a sheet put away by hiding it (the hosted vault's account sheet) keeps its form in the page, and the
// phone's "Save password?" came up over the app after the sheet had closed (sync sweep 2026-12-19)
const onScreen = (form) => form.isConnected !== false && (typeof form.getClientRects !== 'function' || form.getClientRects().length > 0)
export const AUTO_OFFER_MS = 600 // the card is drawn first, then the phone's sheet comes over it
export function savePasswordForm ({ code, account = '', doc = globalThis.document, buttonStyle = '', id = 'pwKeep', onTap, autoOffer = false, native = nativePasswords(), later = (f, ms) => setTimeout(f, ms) } = {}) {
  const form = doc.createElement('form')
  form.id = id; form.method = 'post'; form.action = '#'; form.setAttribute('autocomplete', 'on')
  form.style.cssText = 'position:relative;margin:0'
  const user = unseenInput(doc, { type: 'text', name: 'username', autocomplete: 'username', value: String(account || ''), id: id + 'User' })
  const pass = unseenInput(doc, { type: 'password', name: 'password', autocomplete: 'new-password', value: String(code || ''), id: id + 'Code' })
  const b = doc.createElement('button'); b.type = 'submit'; b.id = id + 'Btn'; b.textContent = SAVE_LABEL
  if (buttonStyle) b.style.cssText = buttonStyle
  const saveNative = async () => {
    b.disabled = true
    const r = await native.save(String(account), String(code || ''))
    b.disabled = false
    b.textContent = r.saved ? SAVED_NATIVE : r.code === 'cancelled' ? SAVE_LABEL : 'Couldn’t save it — copy the code instead'
    return r
  }
  form.addEventListener('submit', async (e) => {
    e.preventDefault() // the password manager has read the form as it was sent; the page goes nowhere
    if (native && account) await saveNative()
    else b.textContent = SAVE_DONE
    try { if (onTap) onTap() } catch { /* the hand-over happened; a listener's failure is not the person's */ }
  })
  form.append(user, pass, b)
  const key = String(account) + '\n' + String(code || '')
  if (autoOffer && native && account && code && !offered.has(key)) {
    offered.add(key)
    later(() => { if (onScreen(form) && !b.disabled) saveNative() }, AUTO_OFFER_MS) // not if the card closed meanwhile
  }
  return form
}

/**
 * Mark a recovery-code field as the place to fill a saved code: `current-password`, and a user-name field just before it (with
 * the account's email when it is known — Passwords then offers that account's code first). Idempotent.
 */
export function fillFromPasswords (input, { account = '', doc = globalThis.document, native = nativePasswords() } = {}) {
  if (!input) return null
  input.setAttribute('autocomplete', 'current-password')
  if (!input.name) input.name = 'password'
  const uid = (input.id || 'code') + 'User'
  let user = doc.getElementById ? doc.getElementById(uid) : null
  if (!user) {
    user = unseenInput(doc, { type: 'text', name: 'username', autocomplete: 'username', value: '', id: uid })
    try { input.parentNode.insertBefore(user, input) } catch { return null }
  }
  if (account) user.value = String(account)
  const bid = (input.id || 'code') + 'Saved'
  if (native && !(doc.getElementById && doc.getElementById(bid))) {
    const label = native.platform === 'android' ? FILL_LABEL_ANDROID : FILL_LABEL
    const put = (r, over = false) => { if (r && typeof r.code === 'string' && r.code && !r.error && (over || !input.value)) { input.value = r.code; try { input.dispatchEvent(new Event('input', { bubbles: true })) } catch { /* */ } return true } return false }
    // A LINK UNDER THE FIELD, not a button (the owner, 2026-12-17: "the button overlaps"): it sat flush on the next button (no margin
    // below it) and looked like a second way to unlock. Room above and below, the screen's accent colour, the field's width.
    const b = doc.createElement('button'); b.type = 'button'; b.id = bid; b.textContent = label
    b.style.cssText = 'display:block;margin:8px 0 14px;padding:6px 2px;border:0;background:transparent;color:var(--accent, #2563eb);font:inherit;font-size:15px;font-weight:500;text-align:left;cursor:pointer'
    b.onclick = async () => {
      b.disabled = true
      const r = await native.fill()
      b.disabled = false
      if (!put(r, true) && r && r.code === 'none') b.textContent = 'No code saved on this phone' // a tap replaces what is typed
    }
    // The eye is centred on this wrapper. Keep the saved-passwords action
    // outside it regardless of whether masking or autofill initializes first.
    const field = input.closest?.('.wb-code-field') || input
    try { field.parentNode.insertBefore(b, field.nextSibling) } catch { /* the field still takes a typed or pasted code */ }
    // ★ ASKED BY ITSELF, ONCE, AS THE FIELD COMES INTO VIEW (the owner, 2026-12-17: "Can't it just open the passwords if they have
    //   something?"): the phone shows its own sheet only when a code is saved for this app, and nothing at all otherwise (fillQuiet).
    //   Once per field: a person who closed the sheet is not asked again; the link stays for that.
    if (native.fillQuiet) whenShown(input, () => { if (!input.value) native.fillQuiet().then(put, () => {}) })
  }
  return user
}
