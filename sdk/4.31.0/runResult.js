// spaces/public/runResult.js — A RUN'S ANSWER, KEPT FOR ITS CALLER PAST THE GATEWAY'S 30 s (the owner, 2026-12-26: "Why is the time limit?" →
// "Go straight to option 1"). api.witbitz.chat is an API Gateway HTTP API: it waits at most 30 s for an answer, a limit AWS does not raise.
// A turn cut there still lands (its reply is written to the Space), but a run writes nothing to the Space — its answer existed only in the
// cut-off response, so a run longer than 30 s was lost (Star's tidy-up, every time, for a real profile).
// Now the caller sends a random `runId` and `runKey` with the run (inside the sealed request on the confidential tier). A run that took long
// enough to be cut is kept by the server as `run_<runId>`, SEALED UNDER runKey, which never leaves the request: the server stores only
// ciphertext and the read (op `runresult`, content-blind like fetchview) hands back only that. The caller opens it; the first read ends it.
// Pure WebCrypto: the same file runs in the app, the SDK, the Lambda and the turn enclave.
export const RUN_ID_RE = /^[A-Za-z0-9_-]{22}$/ // 16 random bytes
export const RUN_KEY_RE = /^[A-Za-z0-9_-]{43}$/ // 32 random bytes
export const RUN_KEEP_AFTER_MS = 20_000 // a run that answered sooner was not cut: its answer is not kept
export const RUN_DOC = (runId) => 'run_' + runId

const b64u = (bytes) => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') }
const unb64u = (s) => { const t = String(s).replace(/-/g, '+').replace(/_/g, '/'); const bin = atob(t + '='.repeat((4 - (t.length % 4)) % 4)); return Uint8Array.from(bin, (c) => c.charCodeAt(0)) }
const rand = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n))
const keyOf = (runKey, use) => globalThis.crypto.subtle.importKey('raw', unb64u(runKey), { name: 'AES-GCM' }, false, [use])

/** A fresh pair for one run. */
export const newRunIds = () => ({ runId: b64u(rand(16)), runKey: b64u(rand(32)) })
/** Are these a run's id and key as a caller makes them? */
export const runIdsOk = (runId, runKey) => typeof runId === 'string' && RUN_ID_RE.test(runId) && typeof runKey === 'string' && RUN_KEY_RE.test(runKey)

/** The run's answer (any JSON value) → { v: 1, iv, ct }, AES-GCM under runKey, bound to runId. */
export async function sealRunResult (runId, runKey, value) {
  const iv = rand(12)
  const ct = new Uint8Array(await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(runId) }, await keyOf(runKey, 'encrypt'), new TextEncoder().encode(JSON.stringify(value))))
  return { v: 1, iv: b64u(iv), ct: b64u(ct) }
}
/** The kept answer → the value; throws when it is not this run's (another key or id, or changed). */
export async function openRunResult (runId, runKey, sealed) {
  if (!sealed || sealed.v !== 1 || typeof sealed.iv !== 'string' || typeof sealed.ct !== 'string') throw Object.assign(new Error('not a kept run answer'), { code: 'bad_run_result' })
  const pt = await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64u(sealed.iv), additionalData: new TextEncoder().encode(runId) }, await keyOf(runKey, 'decrypt'), unb64u(sealed.ct))
  return JSON.parse(new TextDecoder().decode(pt))
}
