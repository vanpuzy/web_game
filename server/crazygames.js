// CrazyGames accounts (the CrazyGames build of the client, see public/crazygames.js).
// The page gets a signed token from the CrazyGames SDK (user.getUserToken, signing key IN_GAME_AUTH) and sends it here
// over the WebSocket; this checks it and returns the CrazyGames user, which accounts.linkIdentity ties to the account.
// Token: a JWT signed RS256 by CrazyGames; public keys at JWKS_URL (key id "ingame-auth"); payload
// { userId, gameId, username, profilePictureUrl, iat, exp }. gameId must be our game's id: a token made for another game
// on CrazyGames would otherwise log in here too.
//   CRAZYGAMES_GAME_ID=<id shown under the game's name in the CrazyGames Developer Portal>   (unset: CrazyGames login off)
import crypto from 'node:crypto';

const JWKS_URL = 'https://userportal.crazygames.com/.well-known/jwks.json';
const KID = 'ingame-auth';
const GAME_ID = String(process.env.CRAZYGAMES_GAME_ID || '').trim();
export const enabled = () => !!GAME_ID;

let keys = new Map(), keysAt = 0, loading = null;
async function loadKeys() {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 10000);
  try {
    const r = await fetch(JWKS_URL, { signal: ctl.signal });
    const j = await r.json();
    const next = new Map();
    for (const k of j.keys || []) if (k.kid && k.kty === 'RSA') try { next.set(k.kid, crypto.createPublicKey({ key: k, format: 'jwk' })); } catch { /* skip a bad key */ }
    if (next.size) { keys = next; keysAt = Date.now(); }
  } finally { clearTimeout(t); }
}
// keys are cached for 6 h; an unknown key id refetches them, at most once a minute
async function keyFor(kid) {
  const stale = Date.now() - keysAt > 6 * 3600 * 1000, missing = !keys.has(kid) && Date.now() - keysAt > 60 * 1000;
  if (stale || missing) {
    loading = loading || loadKeys().catch(e => console.error('crazygames: jwks', e.message)).finally(() => { loading = null; });
    await loading;
  }
  return keys.get(kid) || null;
}

const part = s => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));
// -> { id, name } for a valid token made for this game, else null
export async function verify(token) {
  if (!GAME_ID || typeof token !== 'string' || token.length > 4096) return null;
  const [h, p, sig] = token.split('.');
  if (!h || !p || !sig) return null;
  let head, body;
  try { head = part(h); body = part(p); } catch { return null; }
  if (head.alg !== 'RS256' || head.kid !== KID) return null;
  const key = await keyFor(head.kid);
  if (!key) return null;
  const ok = crypto.verify('RSA-SHA256', Buffer.from(`${h}.${p}`), key, Buffer.from(sig, 'base64url'));
  const now = Date.now() / 1000;
  if (!ok || !(body.exp > now) || String(body.gameId) !== GAME_ID || !body.userId) return null;
  return { id: String(body.userId), name: String(body.username || '') };
}
