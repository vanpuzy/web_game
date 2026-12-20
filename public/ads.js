// Web ads: Google H5 Games Ads (the Ad Placement API, adBreak / adConfig), the AdSense product made for HTML5 games.
//   - an ad between games ("next"): only when PLAY starts a life, never during one; not in the first 2 lives of a visit,
//     at most one every 3 minutes, never for accounts with "Remove ads" or VIP (profile.noAds)
//   - a rewarded ad ("reward") on the death screen: the player chooses to watch it, and the server doubles that life's ★
// Off unless the server sends `ads` in the profile (ADSENSE_CLIENT / ADS_TEST, see server/index.js), and never inside
// the mobile app: AdSense is for websites; the app would use AdMob instead.
// test 'fake' shows a local stand-in ad (no Google account needed), to try the whole flow on your own machine.
// CrazyGames build (public/crazygames.js): only CrazyGames SDK ads are allowed there, so AdSense is never loaded; the same
// two moments use SDK.ad.requestAd('midgame' / 'rewarded'). CrazyGames sets its own ad frequency, and "Remove ads" / VIP
// don't skip them there.
import { onCG, CG } from './crazygames.js';
const GAP_MS = 3 * 60 * 1000, FREE_LIVES = 2, NO_AD_WAIT_MS = 2500;

export class Ads {
  constructor(mute) {
    this.mute = mute;                    // mute(true) while an ad plays, mute(false) after
    this.cfg = null; this.ready = false; this.fake = false;
    this.lives = 0; this.lastAd = performance.now();
    this.showReward = null;              // set while a rewarded ad is loaded and waiting for the player
  }
  get inApp() { return !onCG && (!!window.SPEARFISH_SERVER || !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform())); }
  // CrazyGames build: ads come from the CrazyGames SDK, whatever the server says
  setupCG() { this.cg = true; CG.ready.then(ok => { this.ready = ok; }); }
  setup(cfg) {
    if (onCG) { if (!this.cg) this.setupCG(); return; }
    if (this.cfg || !cfg || this.inApp) return;
    this.cfg = cfg;
    if (cfg.test === 'fake') { this.fake = this.ready = true; return; }
    window.adsbygoogle = window.adsbygoogle || [];
    const s = document.createElement('script');
    s.async = true; s.crossOrigin = 'anonymous';
    s.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=' + encodeURIComponent(cfg.client);
    s.dataset.adClient = cfg.client;
    s.dataset.adFrequencyHint = '180s';
    if (cfg.test) s.dataset.adbreakTest = 'on';
    s.onload = () => { this.ready = true; };
    s.onerror = () => { this.ready = false; };   // ad blocker: the game just runs without ads
    document.head.appendChild(s);
    window.adsbygoogle.push({ preloadAdBreaks: 'on', sound: 'on' });
  }
  // PLAY was pressed: maybe an ad first, then go(). go() always runs exactly once, also with no ad, no fill or a blocker.
  beforeLife(noAds, go) {
    this.lives++; this.showReward = null;
    if (this.cg) noAds = false;
    // CrazyGames sets the midgame frequency itself, but a midgame right after the player chose a rewarded ad (same break
    // between two lives) is against its ad rules: lastAd is also set when a rewarded ad starts
    if (!this.ready || noAds || this.lives <= FREE_LIVES || performance.now() - this.lastAd < GAP_MS) { go(); return; }
    let started = false, done = false;
    const finish = () => { if (done) return; done = true; clearTimeout(t); this.mute(false); go(); };
    const t = setTimeout(() => { if (!started) finish(); }, this.cg ? 10000 : NO_AD_WAIT_MS);   // the ad never answered (the CrazyGames SDK always answers, but may take a few seconds to load one)
    this.adBreak({
      type: 'next', name: 'play_again',
      beforeAd: () => { started = true; this.lastAd = performance.now(); this.mute(true); },
      afterAd: () => this.mute(false),
      adBreakDone: finish,
    });
  }
  // death screen with ★ to double: load a rewarded ad; avail(true) once one is ready to show, avail(false) when it's gone
  // failed(): the player pressed the button but no ad came (CrazyGames only): tell them, never reward
  offerReward(avail, viewed, failed) {
    this.showReward = null;
    if (!this.ready) return;
    if (this.cg) {   // CrazyGames: nothing to preload, the button can show now; the ad is requested when it is pressed
      // no ads this session (Basic Launch, ad blocker): no button at all, a rewarded button that does nothing is a reject
      if (CG.adsOff) return;
      this.showReward = () => CG.requestAd('rewarded', {
        started: () => { this.lastAd = performance.now(); this.mute(true); },
        finished: () => { this.mute(false); viewed(); },
        error: e => { this.mute(false); if (failed) failed(e && e.code); },
      });
      avail(true); return;
    }
    this.adBreak({
      type: 'reward', name: 'double_stars',
      beforeReward: show => { this.showReward = show; avail(true); },
      beforeAd: () => this.mute(true),
      afterAd: () => this.mute(false),
      adViewed: viewed,
      adDismissed: () => {},
      adBreakDone: () => { this.showReward = null; avail(false); },
    });
  }
  watchReward() { const f = this.showReward; this.showReward = null; if (f) f(); return !!f; }

  adBreak(o) {
    if (this.cg) {   // only type 'next' gets here: a CrazyGames midgame ad
      CG.requestAd('midgame', { started: o.beforeAd, finished: () => { if (o.afterAd) o.afterAd(); o.adBreakDone(); }, error: () => o.adBreakDone() });
      return;
    }
    if (!this.fake) { window.adsbygoogle.push(o); return; }
    const play = then => { if (o.beforeAd) o.beforeAd(); fakeAd(() => { if (o.afterAd) o.afterAd(); then(); }); };
    if (o.type === 'reward') setTimeout(() => o.beforeReward(() => play(() => { o.adViewed(); o.adBreakDone(); })), 300);
    else play(o.adBreakDone);
  }
}

// local stand-in for an ad (ADS_TEST=fake): a 3-second full-screen card
function fakeAd(done) {
  const el = document.createElement('div');
  el.style.cssText = 'position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;flex-direction:column;' +
    'background:#111;color:#fff;font:700 22px system-ui,sans-serif;gap:10px';
  let n = 3; el.innerHTML = `<div>TEST AD</div><div style="font-size:14px;opacity:.7">closes in <span>${n}</span> s</div>`;
  document.body.appendChild(el);
  const t = setInterval(() => { if (--n > 0) el.querySelector('span').textContent = n; else { clearInterval(t); el.remove(); done(); } }, 1000);
}
