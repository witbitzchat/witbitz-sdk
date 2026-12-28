// mailKind.js — WHICH SIGN-IN AN ADDRESS CAN USE (the owner, 2026-12-11: "if in the code mail you insert a mail that ends with @gmail
// it open the Gmail button. Same with Apple" → "option A. Also in other pages or cards it should match the mail type. No need to show
// Gmail if the account is not Gmail"). Pure: spaceEmailGate.js (the Space sign-in card), acctV2UiCore.js (the account service's cards)
// and recoveryGate.js offer "Continue with Google" only for a Gmail address and "Sign in with Apple" only for an iCloud one.

/** 'google' for a Gmail address, 'apple' for an iCloud one, '' for any other. */
export function mailKind (email) {
  const d = String(email || '').trim().toLowerCase().split('@')[1] || ''
  if (d === 'gmail.com' || d === 'googlemail.com') return 'google'
  if (d === 'icloud.com' || d === 'me.com' || d === 'mac.com') return 'apple'
  return ''
}
/** The same mailbox? Case, and for Gmail its dots and googlemail.com, do not make another address. */
export function sameMailbox (a, b) {
  const norm = (x) => {
    let [l, d] = String(x || '').trim().toLowerCase().split('@')
    if (!l || !d) return ''
    if (d === 'googlemail.com') d = 'gmail.com'
    if (d === 'gmail.com') l = l.replace(/\./g, '')
    return l + '@' + d
  }
  const x = norm(a); return !!x && x === norm(b)
}

/** WHEN "CONTINUE WITH GOOGLE" IS OFFERED (the owner, 2026-12-11: "No need to show Gmail if the account is not Gmail"; "Why in a web app
 *  I don't get the Gmail button?" → the address rule's EMPTY field is the iPhone app's only; "The account is not a Gmail one, so why is there
 *  a Gmail option?"). An address known or typed: Google only for a Gmail one, everywhere. No address yet (the sign-in card's empty field):
 *  outside the iPhone app Google is there from the start; in the iPhone app it waits for the address, because Apple's guideline 4.8 puts
 *  Sign in with Apple beside it, and Apple's button there waits for an iCloud address. */
export const appleApp = () => { try { const b = globalThis.WitbitzSignIn; return !!(b && typeof b.apple === 'function') } catch { return false } }
const isAddress = (e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(e || '').trim())
export const googleOffered = (email) => (isAddress(email) ? mailKind(email) === 'google' : !appleApp())
