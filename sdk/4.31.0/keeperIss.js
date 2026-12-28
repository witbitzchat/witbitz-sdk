// keeperIss.js — WHICH ISSUER'S HINT A KEEPER DEPOSIT NEEDS (2026-12-26: "The key keeper refuses every hosted-app account"). The keeper's
// attest names the sign-in's issuer — only its `iss`, never the sign-in — and the Space Lambda answers with that issuer's hint, which the
// app seals in beside the sign-in. Shared by keeperApp.js (the app, the hosted app's vault) and sdkCloudDevice.js (the SDK). Pure.

/** A sign-in's issuer, read from the token (not verified: it only asks the Lambda which hint to give). '' when there is none. */
export function issOf (idToken) {
  try {
    const p = String(idToken || '').split('.')[1]; if (!p) return ''
    const iss = JSON.parse(atob(p.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((p.length + 3) % 4))).iss
    return typeof iss === 'string' && /^https:\/\/[^\s]{1,500}$/.test(iss) ? iss : ''
  } catch { return '' }
}
