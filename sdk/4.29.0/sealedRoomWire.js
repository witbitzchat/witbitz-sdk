// Single-room pilot wire format. Callers supply deployment and region from verified configuration.
import { roomRegion, REGIONS } from './regions.js'

const fields = {
  'app-challenge': [],
  'app-request': ['packet', 'proof'],
  challenge: ['mk'],
  pending: ['mk', 'readAttestation'],
  poll: ['mk', 'readAttestation', 'sinceCount'],
  turn: ['mk', 'message'],
}

export function validRoomHeader (h, destination) {
  return h?.version === 2 && h.tier === 'confidential' &&
    typeof h.deployment === 'string' && h.deployment.length > 0 && h.deployment === destination.deployment &&
    Object.hasOwn(REGIONS, h.region) && h.region === destination.region &&
    Object.hasOwn(fields, h.op) && Number.isSafeInteger(h.ts) &&
    typeof h.nonce === 'string' && /^[A-Za-z0-9_-]{16}$/.test(h.nonce)
}

// JSON-array encoding is positional and unambiguous even when a deployment name contains punctuation.
export function roomWireContext (h, purpose) {
  return JSON.stringify(['witbitz-sealed-room', 2, purpose, h.deployment, h.region, h.tier, h.op, h.ts, h.nonce])
}

export const hardwareTicketPurpose = 'witbitz:sealed-room:hardware-ticket:v1'
export function hardwareChallengeBinding (deployment, keyId, nonce) {
  return JSON.stringify([hardwareTicketPurpose, 'issue', deployment, 'ios', keyId, nonce])
}

// Both hardware and account keys sign the same fresh, room-bound request. The
// account service sees only its digest and the account's public session key.
export function accountRequestSubject(packet, deployment, keyId, identity) {
  return ['witbitz-sealed-account-request-v1', deployment, keyId, packet, identity.idToken, identity.spk, identity.sessionPub]
}

// A distinct grammar survives a restore or a lost local tier mark.
export const isSealedAppRoom = room => typeof room === 'string' && /^sp-s2-[0-9a-f]{32}$/.test(room)
export const sealedAppHref = room => isSealedAppRoom(room) ? '/space#sealedRoom=' + room : null
export function sealedAppRoomFromHash (hash) {
  const room = new URLSearchParams(String(hash).replace(/^#/, '')).get('sealedRoom')
  return isSealedAppRoom(room) ? room : null
}
export function newSealedAppRoom () {
  return 'sp-s2-' + Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
}

export function validRoomPayload (req, h) {
  return req && typeof req === 'object' && !Array.isArray(req) &&
    typeof req.room === 'string' && (isSealedAppRoom(req.room) || /^(?:sp|tmp)-(?:[a-z]{2}-)?[a-z0-9]{1,12}$/.test(req.room)) &&
    roomRegion(req.room) === h.region && req.op === h.op &&
    Object.keys(req).every(k => k === 'room' || k === 'op' || k === 'deviceTicket' || fields[h.op].includes(k))
}

// This pilot serves hardware-only rooms in EU. The receiver chooses the pinned
// service locally. An invite can never select a URL, policy or trust root.
export function validPilotHandoff (value) {
  return !!value && typeof value === 'object' && (Object.keys(value).length === 2 || (Object.keys(value).length === 3 && isSealedAppRoom(value.room) && value.gate === 'email')) &&
    Object.hasOwn(value, 'room') && typeof value.room === 'string' &&
    (isSealedAppRoom(value.room) || /^(?:sp|tmp)-(?:eu-)?[a-z0-9]{1,12}$/.test(value.room)) && roomRegion(value.room) === 'eu' &&
    Object.hasOwn(value, 'mk') && typeof value.mk === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value.mk)
}

// Bind a hosted-origin assertion to the vault that alone can read the answer.
export async function hostedAnswerBinding(key) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', key))
  return btoa(String.fromCharCode(...digest)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}
