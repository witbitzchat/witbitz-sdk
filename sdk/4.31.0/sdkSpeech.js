// sdkSpeech.js — wb.speak(text): text read aloud on a builder's page, the same player the Spaces app's "Play aloud" uses
// (speechOut.js).
//
//   await wb.speak('Your table is booked for 8.')   // resolves when it has finished playing
//   wb.speech.stop()                               // stop what is playing
//   wb.speech.playing                              // true while it plays
//
// The text goes STRAIGHT from the page to Tinfoil's attested speech model — never through Witbitz. Witbitz only mints the
// page a short-lived, capped key (op:'tts', agent/sttKey.mjs), and only for a signed-in person (wb.signIn) or a user the
// tenant's backend vouched for (wb.useUserToken), as dictation does. A long text is cut at sentence ends; each request is
// $0.002 whatever its length. https://witbitz.chat/docs/sdk-assistant.md#speak.
// ⚑ No Hebrew: Hebrew-dominant text is refused (`no_hebrew`) before anything is spent. ⚑ The page's own CSP must allow
// `connect-src https://inference.tinfoil.sh` and `media-src blob:`; playback needs a user gesture on most browsers.
import { createTtsPlayer } from './speechOut.js'

const err = (code, message) => Object.assign(new Error('witbitz: ' + message), { code })
// WHO PAYS, not which token: a refreshed user token (a later exp) for the same tenant user is the same payer, so its key is
// kept — each new key spends one of the account's hourly issuances (side sweep). The token is base64url(JSON{v,t,u,exp}) +
// '.' + signature (control-plane tenantUsers.mjs issueTurnToken); anything else is compared whole, as before.
export function tokenPayer (token) {
  if (!token) return ''
  try {
    const b = String(token).split('.')[0].replace(/-/g, '+').replace(/_/g, '/')
    const j = JSON.parse(atob(b + '='.repeat((4 - (b.length % 4)) % 4)))
    if (j && typeof j.t === 'string' && typeof j.u === 'string' && j.t && j.u) return 'tu:' + j.t + '|' + j.u
  } catch { /* not that format */ }
  return token
}

export class Speech {
  constructor (wb, { fetchImpl, AudioImpl, URLImpl, checkKey } = {}) { // checkKey: a test seam — the page's own evidence check (voiceAttest.js) by default
    this._wb = wb
    this._player = createTtsPlayer({ getKey: () => this._key(), ...(checkKey ? { checkKey } : {}), ...(fetchImpl ? { fetchImpl } : {}), ...(AudioImpl ? { AudioImpl } : {}), ...(URLImpl ? { URLImpl } : {}) })
  }

  /** true while something is playing. */
  get playing () { return this._player.playing }

  /** @private the page's key (op:'tts'): a signed-in session first (the person), else the tenant's user token. */
  async _who () {
    const wb = this._wb, sess = wb._session
    const idToken = sess && sess.idToken && !(sess.exp && sess.exp <= Date.now()) ? sess.idToken : ''
    let userToken = ''
    try { const t = typeof wb._userToken === 'function' ? await wb._userToken() : wb._userToken; userToken = typeof t === 'string' ? t : '' } catch { userToken = '' }
    if (!idToken && !userToken && !wb.vault) throw err('sign_in_required', 'speak needs a signed-in user (wb.signIn) or a user token (wb.useUserToken)') // in a vault, the vault's sign-in mints the key
    return { idToken, userToken, payer: tokenPayer(userToken) || sess?.email || '' }
  }
  async _key () {
    const { idToken, userToken } = this._playAuth || await this._who()
    const wb = this._wb
    const r = await wb._client.tts(idToken, userToken)
    if (!r || r.status !== 200 || !r.key) {
      const code = (r && r.error === 'signin_required') ? 'sign_in_required' : (r && r.status === 429) ? 'tts_rate_limited' : 'tts_unavailable'
      throw Object.assign(err(code, 'reading aloud is unavailable: ' + String((r && (r.reason || r.error)) || 'HTTP ' + (r && r.status))), { status: r && r.status })
    }
    return r
  }

  /** Read `text` aloud → resolves when it has played. Rejects with `code`: `no_hebrew`, `empty`, `sign_in_required`,
   *  `tts_rate_limited`, `tts_unavailable`, `http_<status>`, `audio` / `play` (the browser would not play it). A new call
   *  stops the one playing. */
  _resetPayer () {
    this._epoch = (this._epoch || 0) + 1
    this._playAuth = null
    this._player.resetKey()
  }
  async play (text) {
    const seq = this._sequence = (this._sequence || 0) + 1
    const epoch = this._epoch
    this._player.stop() // the reading in progress stops NOW, not after this call's token arrives (side sweep)
    const auth = await this._who()
    if (seq !== this._sequence) return
    if (epoch !== this._epoch) throw err('account_changed', 'the voice payer changed')
    if (this._playAuth && this._playAuth.payer !== auth.payer) this._player.resetKey()
    this._playAuth = auth
    try { await this._player.play(String(text == null ? '' : text)) } catch (e) {
      if (e && e.code && !String(e.message || '').startsWith('witbitz:')) e.message = 'witbitz: ' + e.message
      throw e
    }
  }

  /** Stop what is playing (its promise resolves). */
  stop () { this._sequence = (this._sequence || 0) + 1; this._player.stop() }
}
