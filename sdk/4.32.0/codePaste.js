// codePaste.js — A PASTED CODE ALWAYS LANDS, IN EVERY CODE BOX (the owner's iPhone app, 2026-12-06: "It swallows the paste. It also
// moves the scroll"; and 2026-12-11, the Space sign-in's "Enter the code" card: "It is very hard to paste to this popup" — on iOS
// the Paste menu came up only after many long-presses, and then sat over Verify).
// The box takes a paste itself and keeps the code — six digits found in whatever was copied (a whole email too); if iOS hands the
// page no text it asks the clipboard; and a Paste button beside the box does the same in one tap. One helper for every code card
// (acctV2UiCore askCode, spaceEmailGate stepCode, recoveryGate stepCode).

/** The code in whatever was copied: "123 456", "123-456", "Your code is 123456." → "123456". */
export function codeIn (t) {
  const m = String(t || '').match(/\b(\d{3})[\s-]?(\d{3})\b/)
  return m ? m[1] + m[2] : String(t || '').replace(/\D/g, '').slice(0, 6)
}

/** Wire `input` for pasting a code. Returns { line, button }: `line` is the box with a Paste button beside it (put it where the box
 *  went), or the box alone where the page cannot read the clipboard. `onFilled(code)` runs after a paste put a code in. */
export function wireCodePaste (input, { id = '', onFilled = null, style = '' } = {}) {
  const fill = (t) => {
    const c = codeIn(t); if (!c) return false
    input.value = c
    try { input.focus({ preventScroll: true }) } catch { /* */ }
    try { input.dispatchEvent(new Event('input', { bubbles: true })) } catch { /* */ }
    if (onFilled) { try { onFilled(c) } catch { /* */ } }
    return true
  }
  const fromClipboard = async () => { try { return fill(await navigator.clipboard.readText()) } catch { return false } }
  input.addEventListener('paste', (e) => {
    const t = e.clipboardData && e.clipboardData.getData('text/plain')
    e.preventDefault()
    if (!fill(t)) fromClipboard()
  })
  const canRead = typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.readText === 'function'
  if (!canRead) return { line: input, button: null }
  const button = document.createElement('button'); button.type = 'button'; if (id) button.id = id; button.textContent = 'Paste'
  button.style.cssText = style || 'flex:0 0 auto; padding:0 14px; border-radius:10px; border:1px solid rgba(127,127,127,.4); background:transparent; color:inherit; font-size:15px; cursor:pointer'
  button.onclick = () => { fromClipboard() }
  const line = document.createElement('div'); line.style.cssText = 'display:flex; gap:8px; align-items:stretch'
  input.style.flex = '1'; input.style.minWidth = '0'; input.style.width = 'auto'
  line.append(input, button)
  return { line, button }
}
