/**
 * Sign-in with Supabase Auth (our own screens: Google, or email + password with an emailed code), or with Auth0 /
 * the dev sign-in that imitates it (OAuth 2.0 Authorization Code + PKCE through their hosted page).
 *
 * Supabase: the supabase-js client keeps the session in this tab's sessionStorage and refreshes it by itself;
 * the access token it holds is the JWT every API call carries. Codes are typed in, never followed from an email
 * link, so confirming an address works from any browser or device.
 *
 * Auth0 / dev sign-in:
 * The browser goes to Auth0's login page (Google, or email + password), comes back to /auth with a
 * code, and swaps it (with the PKCE verifier only this tab knows) for a JWT access token that every
 * API call carries. Tokens live in sessionStorage, so each tab has its own sign-in: a rider in one
 * tab and a driver in another.
 */

const TOKENS_KEY = 'rideshare.tokens'
const PENDING_KEY = 'rideshare.signin'
// offline_access asks for a refresh token, so the tab stays signed in after the access token expires.
const SCOPES = 'openid profile email offline_access'
// Refresh a minute before the access token actually expires.
const EXPIRY_MARGIN_MS = 60 * 1000

export const redirectUri = () => `${window.location.origin}/auth`

const SUPABASE_KEY = 'rideshare.supabase'

let configRequest = null
/** Public settings from the API: which Auth0 tenant, application and API audience to use, plus pricing etc. */
export function loadConfig() {
  configRequest ??= fetch('/api/v1/config')
    .then((res) => {
      if (!res.ok) throw new Error("Can't reach the RideShare server. Is the backend running?")
      return res.json()
    })
    .catch((err) => {
      configRequest = null
      throw err
    })
  return configRequest
}

const discoveries = new Map()
/** The issuer's endpoints (authorize, token, revoke) from its OpenID configuration. */
function discover(issuer) {
  const key = issuer.replace(/\/+$/, '')
  if (!discoveries.has(key)) {
    discoveries.set(
      key,
      fetch(`${key}/.well-known/openid-configuration`)
        .then((res) => {
          if (!res.ok) throw new Error('The sign-in service is unreachable.')
          return res.json()
        })
        .catch((err) => {
          discoveries.delete(key)
          throw err
        }),
    )
  }
  return discoveries.get(key)
}

let supabaseClient = null
/** The Supabase client for this tab, created on first use (the library is only downloaded when Supabase is in use). */
function supabase() {
  supabaseClient ??= (async () => {
    const { auth } = await loadConfig()
    const { createClient } = await import('@supabase/supabase-js')
    // For Supabase the "issuer" is <project url>/auth/v1 and the "client id" is the project's publishable (public) key.
    return createClient(auth.issuer.replace(/\/auth\/v1\/?$/, ''), auth.clientId, {
      auth: {
        flowType: 'pkce',
        storage: window.sessionStorage,
        storageKey: SUPABASE_KEY,
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    })
  })().catch((err) => {
    supabaseClient = null
    throw err
  })
  return supabaseClient
}

/** A plain-language error for what Supabase said, keeping its code so screens can react (e.g. email_not_confirmed). */
function friendly(error) {
  const text = (error?.message || '').toLowerCase()
  let message = error?.message || 'Something went wrong. Please try again.'
  if (error?.code === 'invalid_credentials' || text.includes('invalid login')) message = "That email and password don't match."
  else if (error?.code === 'email_not_confirmed') message = 'Confirm your email first: we can send you a new code.'
  else if (error?.code === 'otp_expired' || text.includes('expired') || text.includes('invalid') ) message = 'That code is wrong or has expired. Ask for a new one.'
  else if (error?.code === 'over_email_send_rate_limit' || error?.status === 429) message = 'Too many tries. Please wait a minute and try again.'
  else if (error?.code === 'weak_password') message = 'Choose a stronger password: at least 8 characters.'
  const result = new Error(message)
  result.code = error?.code
  return result
}

async function sb(call) {
  const client = await supabase()
  const { data, error } = await call(client.auth)
  if (error) throw friendly(error)
  return data
}

/** Log in with an email and password. */
export const emailSignIn = (email, password) => sb((a) => a.signInWithPassword({ email, password }))

/** Create an account. Resolves 'code-sent' (a 6-digit code was emailed) or 'signed-in' (email confirmation is off). */
export async function emailSignUp({ email, password, name }) {
  const data = await sb((a) => a.signUp({ email, password, options: { data: { full_name: name } } }))
  return data.session ? 'signed-in' : 'code-sent'
}

/** Confirm a new account with the code from the email; this also signs the person in. */
export const confirmEmailCode = (email, code) => sb((a) => a.verifyOtp({ email, token: code, type: 'signup' }))

export const resendEmailCode = (email) => sb((a) => a.resend({ type: 'signup', email }))

/** Go to Google; Google sends the browser back to /auth, where finishSignIn completes it. */
export const googleSignIn = () => sb((a) => a.signInWithOAuth({ provider: 'google', options: { redirectTo: redirectUri() } }))

export const sendResetCode = (email) => sb((a) => a.resetPasswordForEmail(email))

/** Prove the address with the emailed code, then set the new password (this signs the person in). */
export async function resetPasswordWithCode(email, code, password) {
  await sb((a) => a.verifyOtp({ email, token: code, type: 'recovery' }))
  await sb((a) => a.updateUser({ password }))
}

async function finishSupabaseSignIn(search) {
  const params = new URLSearchParams(search)
  if (params.get('error')) throw new Error(params.get('error_description') || 'Sign-in was cancelled.')
  const code = params.get('code')
  if (!code) throw new Error('This sign-in link is no longer valid. Please sign in again.')
  await sb((a) => a.exchangeCodeForSession(code))
}

function base64url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

function randomString(bytes = 32) {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)))
}

async function pkcePair() {
  const verifier = randomString(32)
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return { verifier, challenge: base64url(digest) }
}

/**
 * Go to the login page. `connection: 'google-oauth2'` skips straight to Google on Auth0;
 * `signup: true` opens Auth0's sign-up form (email + password) instead of log-in.
 */
export async function startSignIn({ connection, signup } = {}) {
  const { auth } = await loadConfig()
  const endpoints = await discover(auth.issuer)
  const { verifier, challenge } = await pkcePair()
  const state = randomString(16)
  sessionStorage.setItem(PENDING_KEY, JSON.stringify({ verifier, state, issuer: auth.issuer }))

  const url = new URL(endpoints.authorization_endpoint)
  const params = {
    response_type: 'code',
    client_id: auth.clientId,
    redirect_uri: redirectUri(),
    scope: SCOPES,
    audience: auth.audience,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
    // Always show the login form, so one browser can switch between rider and driver accounts.
    prompt: 'login',
  }
  if (auth.provider === 'auth0' && connection) params.connection = connection
  if (auth.provider === 'auth0' && signup) params.screen_hint = 'signup'
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value)
  window.location.assign(url.toString())
}

function saveTokens(response, previousRefreshToken = null) {
  const tokens = {
    accessToken: response.access_token,
    expiresAt: Date.now() + (response.expires_in || 3600) * 1000,
    // Auth0 rotates refresh tokens: keep the new one when it sends one.
    refreshToken: response.refresh_token || previousRefreshToken,
  }
  sessionStorage.setItem(TOKENS_KEY, JSON.stringify(tokens))
  return tokens
}

function storedTokens() {
  try {
    return JSON.parse(sessionStorage.getItem(TOKENS_KEY) || 'null')
  } catch {
    return null
  }
}

export function hasSession() {
  return Boolean(sessionStorage.getItem(SUPABASE_KEY)) || Boolean(storedTokens())
}

/** Forget this tab's tokens without contacting the sign-in service (they were already rejected). */
export function forgetTokens() {
  sessionStorage.removeItem(TOKENS_KEY)
  sessionStorage.removeItem(SUPABASE_KEY)
}

async function tokenRequest(tokenEndpoint, body) {
  const res = await fetch(tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const error = new Error(data.error_description || 'Sign-in failed. Please try again.')
    error.code = data.error
    throw error
  }
  return data
}

/** Called on /auth: checks the state, then swaps the code for tokens. */
export async function finishSignIn(search) {
  const { auth: settings } = await loadConfig()
  if (settings.provider === 'supabase') return finishSupabaseSignIn(search)
  const params = new URLSearchParams(search)
  const pending = JSON.parse(sessionStorage.getItem(PENDING_KEY) || 'null')
  sessionStorage.removeItem(PENDING_KEY)

  if (params.get('error')) throw new Error(params.get('error_description') || 'Sign-in was cancelled.')
  if (!pending || !params.get('code') || params.get('state') !== pending.state) {
    throw new Error('This sign-in link is no longer valid. Please sign in again.')
  }
  const { auth } = await loadConfig()
  const endpoints = await discover(pending.issuer)
  const response = await tokenRequest(endpoints.token_endpoint, {
    grant_type: 'authorization_code',
    client_id: auth.clientId,
    code: params.get('code'),
    redirect_uri: redirectUri(),
    code_verifier: pending.verifier,
  })
  saveTokens(response)
}

let refreshing = null
/** A valid access token: the stored one, or a new one from the refresh token. null when signed out. */
export async function accessToken() {
  if (sessionStorage.getItem(SUPABASE_KEY)) {
    // supabase-js hands back the stored token, or a refreshed one when it is about to expire.
    const { data } = await (await supabase()).auth.getSession()
    return data.session?.access_token ?? null
  }
  const current = storedTokens()
  if (!current) return null
  if (current.expiresAt - EXPIRY_MARGIN_MS > Date.now()) return current.accessToken
  if (!current.refreshToken) return null

  // Several requests may notice the expiry at once; refresh only once.
  refreshing ??= (async () => {
    try {
      const { auth } = await loadConfig()
      const endpoints = await discover(auth.issuer)
      const response = await tokenRequest(endpoints.token_endpoint, {
        grant_type: 'refresh_token',
        client_id: auth.clientId,
        refresh_token: current.refreshToken,
      })
      return saveTokens(response, current.refreshToken).accessToken
    } catch (err) {
      // Refresh token revoked or expired: sign in again.
      if (err.code === 'invalid_grant') sessionStorage.removeItem(TOKENS_KEY)
      return null
    } finally {
      refreshing = null
    }
  })()
  return refreshing
}

/** Revokes the refresh token (best effort) and forgets this tab's tokens. */
export async function signOut() {
  if (sessionStorage.getItem(SUPABASE_KEY)) {
    try {
      await (await supabase()).auth.signOut()
    } finally {
      forgetTokens()
    }
    return
  }
  const current = storedTokens()
  sessionStorage.removeItem(TOKENS_KEY)
  if (!current?.refreshToken) return
  try {
    const { auth } = await loadConfig()
    const endpoints = await discover(auth.issuer)
    const revoke = endpoints.revocation_endpoint || `${auth.issuer.replace(/\/+$/, '')}/oauth/revoke`
    await fetch(revoke, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: auth.clientId, token: current.refreshToken }),
    })
  } catch {
    // The tokens are already gone from this tab; an unrevoked refresh token simply expires.
  }
}
