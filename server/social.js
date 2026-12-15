// Social login (OAuth 2 authorization-code flow, done entirely on the server; secrets never reach the browser).
// A provider is enabled when its env vars are set (put them in a .env file next to package.json).
// PUBLIC_URL is the game's public address; when unset the address the player opened the game with is used
// (fine for http://localhost:3000 while testing Facebook in development mode).
//   PUBLIC_URL=https://game.example.com
//   FACEBOOK_APP_ID, FACEBOOK_APP_SECRET   (redirect URI to register: PUBLIC_URL/auth/facebook/callback)
//   TIKTOK_CLIENT_KEY, TIKTOK_CLIENT_SECRET (redirect URI to register: PUBLIC_URL/auth/tiktok/callback)
// Flow: the game asks over its WebSocket for a login URL (bound to its account with a one-time `state`),
// the browser goes to the provider, comes back to /auth/<provider>/callback, and the server links the identity
// to the account and sends the browser back to the game with the account token in the URL fragment.
import crypto from 'node:crypto';

const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');
const FB_VERSION = process.env.FACEBOOK_API_VERSION || 'v21.0';

const PROVIDERS = {
  facebook: {
    enabled: !!(process.env.FACEBOOK_APP_ID && process.env.FACEBOOK_APP_SECRET),
    authUrl: (state, redirect) => `https://www.facebook.com/${FB_VERSION}/dialog/oauth?` + new URLSearchParams({
      client_id: process.env.FACEBOOK_APP_ID, redirect_uri: redirect, state, scope: 'public_profile', response_type: 'code' }),
    async identify(code, redirect) {
      const tok = await getJSON(`https://graph.facebook.com/${FB_VERSION}/oauth/access_token?` + new URLSearchParams({
        client_id: process.env.FACEBOOK_APP_ID, client_secret: process.env.FACEBOOK_APP_SECRET, redirect_uri: redirect, code }));
      if (!tok.access_token) throw new Error('facebook token: ' + JSON.stringify(tok.error || tok));
      const me = await getJSON(`https://graph.facebook.com/${FB_VERSION}/me?` + new URLSearchParams({ fields: 'id,name', access_token: tok.access_token }));
      if (!me.id) throw new Error('facebook me: ' + JSON.stringify(me.error || me));
      return { id: String(me.id), name: me.name || '' };
    },
  },
  tiktok: {
    // Login Kit for Web: no PKCE for web; token exchange is a form POST; user info under data.user
    enabled: !!(process.env.TIKTOK_CLIENT_KEY && process.env.TIKTOK_CLIENT_SECRET),
    authUrl: (state, redirect) => 'https://www.tiktok.com/v2/auth/authorize/?' + new URLSearchParams({
      client_key: process.env.TIKTOK_CLIENT_KEY, scope: 'user.info.basic', response_type: 'code', redirect_uri: redirect, state }),
    async identify(code, redirect) {
      const tok = await getJSON('https://open.tiktokapis.com/v2/oauth/token/', {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_key: process.env.TIKTOK_CLIENT_KEY, client_secret: process.env.TIKTOK_CLIENT_SECRET,
          code, grant_type: 'authorization_code', redirect_uri: redirect }) });
      if (!tok.access_token) throw new Error('tiktok token: ' + JSON.stringify(tok));
      const info = await getJSON('https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name', {
        headers: { authorization: 'Bearer ' + tok.access_token } });
      const u = info.data && info.data.user;
      if (!u || !u.open_id) throw new Error('tiktok user: ' + JSON.stringify(info.error || info));
      return { id: String(u.open_id), name: u.display_name || '' };
    },
  },
};
async function getJSON(url, opts) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 10000);
  try { const r = await fetch(url, { ...opts, signal: ctl.signal }); return await r.json(); } finally { clearTimeout(t); }
}

export const enabledProviders = () => Object.keys(PROVIDERS).filter(p => PROVIDERS[p].enabled);
const redirectFor = (p, origin) => `${PUBLIC_URL || origin}/auth/${p}/callback`;

// one-time states: state -> { provider, token (the game account asking), exp }
const states = new Map();
setInterval(() => { const now = Date.now(); for (const [k, v] of states) if (v.exp < now) states.delete(k); }, 60000).unref();

// origin: the address the game page was opened with (used only when PUBLIC_URL is unset)
export function loginUrl(provider, accountToken, origin) {
  const p = PROVIDERS[provider];
  if (!p || !p.enabled || !accountToken || (!PUBLIC_URL && !origin)) return null;
  const state = crypto.randomBytes(18).toString('base64url'), redirect = redirectFor(provider, origin);
  states.set(state, { provider, token: accountToken, redirect, exp: Date.now() + 10 * 60 * 1000 });
  return p.authUrl(state, redirect);
}

// GET /auth/<provider>/callback?code&state  ->  link, then back to the game ("/#login=<provider>&tk=<token>")
export async function handleCallback(provider, url, res, accounts) {
  const back = frag => { res.writeHead(302, { location: '/#' + new URLSearchParams(frag), 'cache-control': 'no-store' }); res.end(); };
  const p = PROVIDERS[provider];
  const st = states.get(url.searchParams.get('state') || '');
  if (!p || !p.enabled || !st || st.provider !== provider || st.exp < Date.now()) { back({ login: 'error', why: 'expired' }); return; }
  states.delete(url.searchParams.get('state'));
  const code = url.searchParams.get('code');
  if (!code) { back({ login: 'cancelled' }); return; }
  try {
    const who = await p.identify(code, st.redirect);
    const guest = accounts.getOrCreate(st.token);
    const a = accounts.linkIdentity(guest, provider, who.id, who.name.slice(0, 16));
    console.log(`login: ${provider} -> account ${a.id}${a !== guest ? ' (merged guest ' + guest.id + ')' : ''}`);
    back({ login: provider, tk: a.token });
  } catch (e) {
    console.error(`login ${provider} failed:`, e.message);
    back({ login: 'error', why: 'provider' });
  }
}
