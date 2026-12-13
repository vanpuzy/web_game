// Buying stars with real money. Only star packs cost money; everything else in the game is paid with stars.
//
// Providers (pick with env vars, in .env):
//   Stripe Checkout (cards: Visa, Mastercard, Apple Pay / Google Pay):
//     STRIPE_SECRET_KEY=sk_live_... (or sk_test_... while testing)
//     STRIPE_WEBHOOK_SECRET=whsec_...   webhook endpoint to add in the Stripe dashboard: <game address>/pay/webhook/stripe
//                                        event: checkout.session.completed
//   Test mode, for development only (no money moves; a fake checkout page adds the stars):
//     PAYMENT_TEST=1                     never set this on the public server
//
// Flow: the game asks over its WebSocket {t:'checkout', pack} -> an order row is created (pending) -> the browser goes
// to the provider's checkout page -> the provider calls our webhook -> the order is marked paid exactly once and its
// stars / items are added -> the player's open tabs get the new profile right away. The browser's return to
// /#paid=<order> is only for the message: stars are given by the webhook, never by the return URL.
import crypto from 'node:crypto';

const STRIPE_KEY = process.env.STRIPE_SECRET_KEY || '', STRIPE_WHSEC = process.env.STRIPE_WEBHOOK_SECRET || '';
const TEST = process.env.PAYMENT_TEST === '1';
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');

export const provider = () => (STRIPE_KEY && STRIPE_WHSEC ? 'stripe' : TEST ? 'test' : null);
if (TEST && !STRIPE_KEY) console.warn('payments: PAYMENT_TEST=1, fake checkout enabled (stars without payment). Development only!');

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// -> { url } or { err }
export async function checkout(accounts, acct, packId, origin) {
  const prov = provider();
  if (!prov) return { err: 'payments-off' };
  const base = PUBLIC_URL || origin;
  if (!base) return { err: 'no-origin' };
  const o = accounts.createOrder(acct, String(packId || ''), prov);
  if (o.err) return { err: o.err };
  if (prov === 'test') return { url: `${base}/pay/test/${o.id}` };
  try {
    const body = new URLSearchParams({
      mode: 'payment',
      success_url: `${base}/#paid=${o.id}`,
      cancel_url: `${base}/#paid=cancel`,
      client_reference_id: o.id,
      'metadata[order]': o.id,
      'payment_intent_data[metadata][order]': o.id,
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': 'usd',
      'line_items[0][price_data][unit_amount]': String(Math.round(o.pack.usd * 100)),
      'line_items[0][price_data][product_data][name]': `Spearfish.io · ${o.pack.name} (${o.pack.stars.toLocaleString('en-US')} ★)`,
    });
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 15000);
    const r = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST', signal: ctl.signal, body,
      headers: { authorization: `Bearer ${STRIPE_KEY}`, 'content-type': 'application/x-www-form-urlencoded' },
    }).finally(() => clearTimeout(t));
    const j = await r.json();
    if (!j.url) { console.error('stripe checkout failed:', j.error && j.error.message); return { err: 'provider' }; }
    accounts.setOrderRef(o.id, j.id);
    return { url: j.url };
  } catch (e) { console.error('stripe checkout failed:', e.message); return { err: 'provider' }; }
}

// Stripe-Signature: t=<unix>,v1=<hex hmac-sha256 of "t.body">, within 5 minutes
export function verifyStripe(raw, header, secret = STRIPE_WHSEC, now = Date.now()) {
  if (!secret || !header) return false;
  const parts = Object.fromEntries(String(header).split(',').map(kv => kv.split('=')).filter(x => x.length === 2).map(([k, v]) => [k.trim(), v]));
  const sigs = String(header).split(',').filter(kv => kv.trim().startsWith('v1=')).map(kv => kv.trim().slice(3));
  const t = Number(parts.t);
  if (!t || Math.abs(now / 1000 - t) > 300 || !sigs.length) return false;
  const want = Buffer.from(crypto.createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex'));
  return sigs.some(s => s.length === want.length && crypto.timingSafeEqual(Buffer.from(s), want));
}

// HTTP routes under /pay/ ; onPaid(account) pushes the new profile to the player's open tabs
export function handle(req, res, url, accounts, onPaid) {
  const send = (code, type, body) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); };
  // Stripe webhook
  if (url.pathname === '/pay/webhook/stripe' && req.method === 'POST') {
    let raw = '';
    req.on('data', d => { raw += d; if (raw.length > 1e6) req.destroy(); });
    req.on('end', () => {
      if (!verifyStripe(raw, req.headers['stripe-signature'])) { send(400, 'text/plain', 'bad signature'); return; }
      let ev; try { ev = JSON.parse(raw); } catch { send(400, 'text/plain', 'bad json'); return; }
      if (ev.type === 'checkout.session.completed' || ev.type === 'checkout.session.async_payment_succeeded') {
        const s = ev.data && ev.data.object;
        if (s && s.payment_status === 'paid') {
          const id = (s.metadata && s.metadata.order) || s.client_reference_id;
          const a = accounts.fulfilOrder(id, s.id);
          if (a) { console.log(`payments: order ${id} paid, ${a.id} +stars`); onPaid(a); }
        }
      }
      send(200, 'application/json', '{"received":true}');
    });
    return true;
  }
  // test mode: a fake checkout page
  const tm = url.pathname.match(/^\/pay\/test\/(o_[\w-]{6,20})(\/confirm)?$/);
  if (tm) {
    const o = accounts.getOrder(tm[1]);
    if (!TEST || !o || o.provider !== 'test') { send(404, 'text/plain', 'not found'); return true; }
    if (tm[2] && req.method === 'POST') {
      const a = accounts.fulfilOrder(o.id, 'test');
      if (a) { console.log(`payments: TEST order ${o.id} "paid", ${a.id} +${o.stars} stars`); onPaid(a); }
      res.writeHead(303, { location: `/#paid=${o.id}` }); res.end();
      return true;
    }
    send(200, 'text/html; charset=utf-8', `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>TEST checkout</title><style>body{font-family:system-ui,sans-serif;background:#021422;color:#e8f7ff;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0}
.c{background:#0a3250;padding:28px;border-radius:18px;max-width:380px;text-align:center}.w{background:#ffcc00;color:#000;font-weight:800;padding:8px;border-radius:8px}
button{font-size:18px;font-weight:800;padding:12px 26px;border-radius:12px;border:none;margin:8px;cursor:pointer}.ok{background:#3fd0ff}.no{background:#445}</style></head>
<body><div class="c"><div class="w">TEST MODE · no real money</div><h2>${esc(o.pack)} · $${(o.usd_cents / 100).toFixed(2)}</h2><p>${o.stars.toLocaleString('en-US')} ★ · order ${esc(o.id)} · ${esc(o.status)}</p>
<form method="post" action="/pay/test/${esc(o.id)}/confirm"><button class="ok">Pay (test)</button></form><a href="/#paid=cancel"><button class="no">Cancel</button></a></div></body></html>`);
    return true;
  }
  return false;
}
