/**
 * Zero-dependency Supabase JWT (HS256, ES256, RS256 via JWKS) verifier
 * and deterministic lobby bearer token derivation for Riftide.
 */
import crypto from 'node:crypto';

const JWKS_CACHE_TTL_MS = 5 * 60 * 1000;
const CLOCK_SKEW_SEC = 15;
const B64URL_RE = /^[A-Za-z0-9_-]+$/;

/** @type {Map<string, { keys: Array<Record<string, unknown>>, fetchedAt: number }>} */
const jwksCache = new Map();

function decodeBase64Url(segment, label) {
  if (typeof segment !== 'string' || segment.length === 0 || !B64URL_RE.test(segment)) {
    throw new Error(`Invalid JWT ${label} encoding`);
  }
  return Buffer.from(segment, 'base64url');
}

function parseJsonObject(buf, label) {
  let parsed;
  try {
    parsed = JSON.parse(buf.toString('utf8'));
  } catch {
    throw new Error(`Invalid JWT ${label} JSON`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Invalid JWT ${label} object`);
  }
  return parsed;
}

async function fetchJwks(jwksUrl, forceRefresh = false) {
  const cached = jwksCache.get(jwksUrl);
  const now = Date.now();
  if (!forceRefresh && cached && now - cached.fetchedAt < JWKS_CACHE_TTL_MS) {
    return cached.keys;
  }

  const res = await fetch(jwksUrl, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) {
    throw new Error(`JWKS fetch failed (${res.status})`);
  }
  const body = await res.json();
  if (!body || !Array.isArray(body.keys)) {
    throw new Error('Invalid JWKS payload');
  }
  jwksCache.set(jwksUrl, { keys: body.keys, fetchedAt: Date.now() });
  return body.keys;
}

function jwkMatchesAlg(jwk, alg, kid) {
  if (!jwk || typeof jwk !== 'object') return false;
  if (jwk.use && jwk.use !== 'sig') return false;
  if (jwk.alg && jwk.alg !== alg) return false;
  if (kid) {
    return jwk.kid === kid;
  }
  if (alg === 'ES256') return jwk.kty === 'EC';
  if (alg === 'RS256') return jwk.kty === 'RSA';
  return false;
}

async function resolveSigningKeys(jwksUrl, alg, kid) {
  let keys = await fetchJwks(jwksUrl, false);
  let matches = keys.filter((k) => jwkMatchesAlg(k, alg, kid));
  if (matches.length === 0 && kid) {
    // Unknown kid: refresh once in case Supabase rotated signing keys within the TTL window.
    keys = await fetchJwks(jwksUrl, true);
    matches = keys.filter((k) => jwkMatchesAlg(k, alg, kid));
  }
  if (matches.length === 0) {
    throw new Error(`No matching JWKS key for alg=${alg}${kid ? ` kid=${kid}` : ''}`);
  }
  return matches;
}

function verifyAsymmetricWithJwk(alg, signingInput, sigBytes, jwk) {
  const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  if (alg === 'ES256') {
    if (sigBytes.length !== 64) {
      return false;
    }
    return crypto.verify(
      'sha256',
      signingInput,
      { key: publicKey, dsaEncoding: 'ieee-p1363' },
      sigBytes
    );
  }
  if (alg === 'RS256') {
    return crypto.verify('RSA-SHA256', signingInput, publicKey, sigBytes);
  }
  return false;
}

/**
 * Verify a Supabase JWT using HS256 (jwtSecret) or ES256/RS256 (jwksUrl).
 * @param {string} token
 * @param {{ jwtSecret?: string, jwksUrl?: string, issuer?: string, audience?: string, nowSec?: number }} [opts]
 */
export async function verifySupabaseJwt(token, opts = {}) {
  if (typeof token !== 'string') {
    throw new Error('Missing JWT token');
  }
  const parts = token.trim().split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed JWT');
  }

  const [headerB64, payloadB64, sigB64] = parts;
  const header = parseJsonObject(decodeBase64Url(headerB64, 'header'), 'header');
  const payload = parseJsonObject(decodeBase64Url(payloadB64, 'payload'), 'payload');
  const sigBytes = decodeBase64Url(sigB64, 'signature');

  const alg = typeof header.alg === 'string' ? header.alg : '';
  if (!alg || alg.toLowerCase() === 'none') {
    throw new Error('Unsupported or missing JWT alg');
  }

  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'ascii');

  if (alg === 'HS256') {
    if (!opts.jwtSecret) {
      throw new Error('HS256 JWT received but jwtSecret is not configured');
    }
    const expected = crypto.createHmac('sha256', opts.jwtSecret).update(signingInput).digest();
    if (sigBytes.length !== expected.length || !crypto.timingSafeEqual(sigBytes, expected)) {
      throw new Error('Invalid HS256 signature');
    }
  } else if (alg === 'ES256' || alg === 'RS256') {
    if (!opts.jwksUrl) {
      throw new Error(`${alg} JWT received but jwksUrl is not configured`);
    }
    const kid = typeof header.kid === 'string' ? header.kid : '';
    const candidates = await resolveSigningKeys(opts.jwksUrl, alg, kid);
    let verified = false;
    for (const jwk of candidates) {
      try {
        if (verifyAsymmetricWithJwk(alg, signingInput, sigBytes, jwk)) {
          verified = true;
          break;
        }
      } catch {
        // Try next candidate if multiple keys match (e.g., no kid)
      }
    }
    if (!verified) {
      throw new Error(`Invalid ${alg} signature`);
    }
  } else {
    throw new Error(`Unsupported JWT alg: ${alg}`);
  }

  const nowSec =
    typeof opts.nowSec === 'number' && Number.isFinite(opts.nowSec)
      ? opts.nowSec
      : Math.floor(Date.now() / 1000);

  if (typeof payload.sub !== 'string' || payload.sub.trim() === '') {
    throw new Error('JWT missing sub claim');
  }
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
    throw new Error('JWT missing exp claim');
  }
  if (!(nowSec < payload.exp + CLOCK_SKEW_SEC)) {
    throw new Error('JWT expired');
  }
  if (typeof payload.nbf === 'number' && Number.isFinite(payload.nbf)) {
    if (nowSec + CLOCK_SKEW_SEC < payload.nbf) {
      throw new Error('JWT not yet valid');
    }
  }
  if (opts.issuer && payload.iss !== opts.issuer) {
    throw new Error('JWT issuer mismatch');
  }

  const expectedAud = opts.audience !== undefined ? opts.audience : 'authenticated';
  if (expectedAud) {
    const audOk =
      payload.aud === expectedAud ||
      (Array.isArray(payload.aud) && payload.aud.includes(expectedAud));
    if (!audOk) {
      throw new Error('JWT audience mismatch');
    }
  }

  return {
    sub: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : '',
    isAnonymous: Boolean(payload.is_anonymous),
    role: typeof payload.role === 'string' ? payload.role : '',
    exp: payload.exp,
    raw: payload,
  };
}

/**
 * Derive a deterministic 32-char lowercase hex lobby token for combat_server.
 * Fits combat_server's 16..64 byte bearer token requirement.
 * @param {string} userId
 * @param {string} callsign
 * @param {string} secret
 */
export function deriveServerLobbyToken(userId, callsign, secret) {
  if (typeof userId !== 'string' || userId.trim() === '') {
    throw new Error('userId is required to derive lobby token');
  }
  if (typeof callsign !== 'string' || callsign.trim() === '') {
    throw new Error('callsign is required to derive lobby token');
  }
  if (typeof secret !== 'string' || secret.trim() === '') {
    throw new Error('secret is required to derive lobby token');
  }
  return crypto
    .createHmac('sha256', secret)
    .update(`riftide-lobby-v1:${userId}:${callsign.toLowerCase()}`)
    .digest('hex')
    .slice(0, 32);
}

/**
 * Build PostgREST/RPC headers supporting both opaque `sb_secret_` keys (apikey only)
 * and legacy JWT service_role keys (apikey + Authorization Bearer).
 * @param {string} key
 * @param {Record<string, string>} [extraHeaders]
 */
export function buildSupabaseServiceHeaders(key, extraHeaders = {}) {
  const clean = typeof key === 'string' ? key.trim() : '';
  const headers = {
    apikey: clean,
    'Content-Type': 'application/json',
    ...extraHeaders,
  };
  if (clean && !clean.startsWith('sb_secret_')) {
    headers.Authorization = `Bearer ${clean}`;
  }
  return headers;
}

/**
 * Clear the in-memory JWKS cache (for tests or key rotation).
 */
export function clearJwksCache() {
  jwksCache.clear();
}
