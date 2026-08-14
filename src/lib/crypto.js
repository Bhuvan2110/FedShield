// Real browser-native cryptography (Web Crypto API) — no simulation.
// AES-256-GCM for model weight encryption at rest, RSA-2048-OAEP for key exchange.

const enc = new TextEncoder()
const dec = new TextDecoder()

function bufToB64(buf) {
  const bytes = new Uint8Array(buf)
  let bin = ''
  for (let i = 0; i < bytes.byteLength; i++) bin += String.fromCharCode(bytes[i])
  return btoa(bin)
}
function b64ToBuf(b64) {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes.buffer
}

/** Derive a per-session AES-256-GCM key from a passphrase (session-scoped, never sent to server). */
export async function deriveSessionKey(passphrase) {
  const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: enc.encode('fedshield-static-salt-v1'), iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  )
}

export async function generateAesKey() {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])
}

/** Encrypts a JS object with AES-256-GCM. Returns { ciphertext_b64, iv_b64 }. */
export async function aesEncryptJSON(key, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const plaintext = enc.encode(JSON.stringify(obj))
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext)
  return { ciphertext_b64: bufToB64(ct), iv_b64: bufToB64(iv) }
}

export async function aesDecryptJSON(key, ciphertext_b64, iv_b64) {
  const iv = new Uint8Array(b64ToBuf(iv_b64))
  const ct = b64ToBuf(ciphertext_b64)
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct)
  return JSON.parse(dec.decode(pt))
}

/** Generate an RSA-2048-OAEP-SHA256 keypair for hybrid key exchange (per spec: Day 7). */
export async function generateRsaKeyPair() {
  return crypto.subtle.generateKey(
    { name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['encrypt', 'decrypt']
  )
}

export async function exportPublicKeySpki(publicKey) {
  const raw = await crypto.subtle.exportKey('spki', publicKey)
  return bufToB64(raw)
}

/** Wrap a raw AES key with an RSA-OAEP public key (hybrid encryption handshake). */
export async function rsaWrapAesKey(publicKey, aesKey) {
  const raw = await crypto.subtle.exportKey('raw', aesKey)
  const wrapped = await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, publicKey, raw)
  return bufToB64(wrapped)
}

export async function sha256Hex(str) {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(str))
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('')
}
