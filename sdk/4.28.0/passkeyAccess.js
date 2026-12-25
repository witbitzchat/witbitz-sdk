// passkeyAccess.js — WINDOWS SAYS NO TO PASSKEYS for this app (the owner's computer, 2026-12-12: the Microsoft Store copy of the
// Windows app answered every passkey call "Access is denied" until Windows Settings → Privacy & security → Passkey access allowed
// it — Windows 11 24H2 asks a packaged app's permission there). The Windows app's shell passes Windows' reason with its HRESULT
// ("Windows: <text> (0x80070005)", windows/attested-client passkey.go hrMessage); an older shell passed only the text. Either way
// the person is told where the switch is, not "get_failed" or "Cancelled". Pure: no imports, no DOM.
export const PASSKEY_ACCESS_OFF_TEXT = 'Windows is not letting Witbitz Spaces use passkeys. Turn it on in Windows Settings → Privacy & security → Passkey access, then try again.'

/** True when `e` (a DOMException, or our own wrapper with `detail`) is Windows refusing this app passkey access. */
export function passkeyAccessOff (e) {
  if (!e) return false
  const s = `${e.name || ''} ${e.message || ''} ${e.detail || ''}`
  return /\(0x80070005\)/.test(s) || /Windows: Access is denied/i.test(s)
}
