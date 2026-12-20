// CrazyGames build only: a thin wrapper around the CrazyGames HTML5 SDK v3 (https://docs.crazygames.com/sdk/intro/).
// The website build never sets window.SPEARFISH_PLATFORM, so there `onCG` is false and every call here does nothing.
// tools/build-crazygames.mjs makes the CrazyGames bundle: it loads the SDK script in index.html and sets
//   window.SPEARFISH_PLATFORM = 'crazygames'; window.SPEARFISH_SERVER = 'https://<game server>';
export const onCG = window.SPEARFISH_PLATFORM === 'crazygames';
const sdk = () => (window.CrazyGames && window.CrazyGames.SDK) || null;
const quiet = f => { try { return f(); } catch (e) { return undefined; } };

export const CG = {
  ok: false,            // SDK initialised on a CrazyGames page (or localhost, environment 'local')
  playing: false,       // last gameplayStart / gameplayStop sent
  // no ads this session: ads disabled (Basic Launch, some players) or an ad blocker. Then no rewarded button is shown:
  // CrazyGames rejects rewarded buttons that do nothing.
  adsOff: false,
  // resolves true once the SDK is usable; false on the website, with no SDK script, or on a domain CrazyGames doesn't know
  ready: !onCG ? Promise.resolve(false) : (async () => {
    const s = sdk(); if (!s) return false;
    try { await s.init(); } catch (e) { console.warn('CrazyGames SDK init failed', e); return false; }
    CG.ok = s.environment === 'crazygames' || s.environment === 'local';
    if (CG.ok) try { if (await s.ad.hasAdblock()) CG.adsOff = true; } catch (e) { /* unknown: try ads, errors switch them off */ }
    return CG.ok;
  })(),
  // the player's device and language as CrazyGames knows them (docs: use these, not touch detection / IP)
  get systemInfo() { return (CG.ok && quiet(() => sdk().user.systemInfo)) || null; },
  get locale() { const i = CG.systemInfo; return i && i.locale ? String(i.locale) : ''; },
  get deviceType() { const i = CG.systemInfo; return i && i.device && i.device.type ? String(i.device.type) : ''; },   // desktop | tablet | mobile

  // game module
  loading(on) { if (CG.ok) quiet(() => on ? sdk().game.loadingStart() : sdk().game.loadingStop()); },
  gameplay(on) { if (!CG.ok || CG.playing === on) return; CG.playing = on; quiet(() => on ? sdk().game.gameplayStart() : sdk().game.gameplayStop()); },
  happytime() { if (CG.ok) quiet(() => sdk().game.happytime()); },
  get instantMultiplayer() { return CG.ok && !!quiet(() => sdk().game.isInstantMultiplayer); },
  inviteParam(name) { return CG.ok ? quiet(() => sdk().game.getInviteParam(name)) || null : null; },
  inviteLink(params) { return CG.ok ? quiet(() => sdk().game.inviteLink(params)) || null : null; },
  // room data: the CrazyGames UI shows "join" for this room and builds invite links with these params
  room(code) {
    if (!CG.ok || !code) return;
    CG.inRoom = true;
    quiet(() => sdk().game.updateRoom({ roomId: code, isJoinable: true, inviteParams: { room: code } }));
  },
  // the connection to the room is gone: CrazyGames stops offering "join" for it
  leftRoom() { if (CG.ok && CG.inRoom) { CG.inRoom = false; quiet(() => sdk().game.leftRoom()); } },
  onJoinRoom(fn) { if (CG.ok) quiet(() => sdk().game.addJoinRoomListener(p => fn(p && p.room ? String(p.room) : null))); },
  // settings set in the CrazyGames UI: muteAudio must be respected. disableChat: the game has no free chat, but player
  // names are typed by players, so other players' names are hidden while it is on (see client.js 'names').
  get muteAudio() { return CG.ok && !!quiet(() => sdk().game.settings.muteAudio); },
  get disableChat() { return CG.ok && !!quiet(() => sdk().game.settings.disableChat); },
  onSettings(fn) { if (CG.ok) quiet(() => sdk().game.addSettingsChangeListener(fn)); },

  // ad module: type 'midgame' | 'rewarded'; exactly one of finished / error is called
  // adsDisabled / adblock switch ads off for the rest of the session (adsOff)
  requestAd(type, { started, finished, error }) {
    if (!CG.ok || CG.adsOff) { if (error) error({ code: 'adsDisabled' }); return; }
    const fail = e => { e = e || {}; if (e.code === 'adsDisabled' || e.code === 'adblock') CG.adsOff = true; if (error) error(e); };
    try {
      sdk().ad.requestAd(type, { adStarted: () => started && started(), adFinished: () => finished && finished(), adError: fail });
    } catch (e) { fail({ code: 'other' }); }
  },

  // user module: CrazyGames accounts. The game server checks the token (server/crazygames.js), never this page.
  get accounts() { return CG.ok && !!quiet(() => sdk().user.isUserAccountAvailable); },
  async user() { if (!CG.ok) return null; try { return await sdk().user.getUser(); } catch (e) { return null; } },
  async token() { if (!CG.ok) return null; try { return await sdk().user.getUserToken({ signingKeyType: 'IN_GAME_AUTH' }); } catch (e) { return null; } },
  async login() { if (!CG.ok) return null; try { return await sdk().user.showAuthPrompt(); } catch (e) { return null; } },
  onLogin(fn) { if (CG.ok) quiet(() => sdk().user.addAuthListener(fn)); },
};
