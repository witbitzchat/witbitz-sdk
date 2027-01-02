// cloudDeviceKey.js — THE ACCOUNT'S CLOUD-DEVICE KEY (docs/cloud-device.md § 6.1): what every device of the account hands the cloud device
// so it opens the account's record — HKDF of the account's master secret, held in memory only. One definition for the SDK
// (sdkCloudDevice.js handKey) and the app (compass.js): both must make the same key, or a device restart would wait for the other.
import { hkdf, ub64 } from './accountSeal.js'

export const CD_KEY_SALT = 'witbitz-cloud-device-v1'
export const CD_KEY_INFO = 'account-key'
const fail = (code, message) => Object.assign(new Error(message), { code })

/** master (bytes or base64) → the 32-byte key. */
export async function deviceAccountKey (master) {
  const raw = typeof master === 'string' ? ub64(master) : master
  if (!raw || raw.length < 16) throw fail('no_backup', 'the account\'s master secret is not on this device (turn on the account backup)')
  return hkdf(raw, CD_KEY_SALT, CD_KEY_INFO, 32)
}
/** The key's public id, as the device names the key an account's record is sealed with (cloud-device/store.mjs keyIdOf) — its `hello` says it,
 *  so the app sees that a new recovery code's key has not reached the device yet (cloudDeviceKeep.js). → 32 hex characters */
export async function deviceKeyId (key) {
  const pre = new TextEncoder().encode('witbitz-cloud-device-key\n'), b = new Uint8Array(pre.length + key.length)
  b.set(pre); b.set(key, pre.length)
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map((x) => x.toString(16).padStart(2, '0')).join('').slice(0, 32)
}
