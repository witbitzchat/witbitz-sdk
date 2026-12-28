// deviceName.js — WHAT A DEVICE IS CALLED in Your devices: "Chrome on Windows", "Witbitz app on iPhone". One rule for the regular app
// (devices.js) and the hosted app's vault (acctV2VaultWiring.js). Pure.
// The Witbitz apps say who they are in their user agent (WitbitzApp/ios, /android, /windows, /mac, /linux); without that, the iPhone app —
// a web view, which names no browser — was "browser on iPhone" (the owner, 2026-12-27, six of them in the list).
export function deviceName (ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '') {
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /(Mac OS X|Macintosh)/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'device'
  const br = /\bWitbitzApp\//.test(ua) ? 'Witbitz app' : /Edg\//.test(ua) ? 'Edge' : /(OPR\/|Opera)/.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'browser'
  return br + ' on ' + os
}
/** A name as it is SHOWN: a device registered before 2026-12-27 keeps the old words on the service. */
export const shownDeviceName = (label) => String(label || '').replace(/^browser on (iPhone|iPad|Mac)$/, 'Witbitz app on $1')
