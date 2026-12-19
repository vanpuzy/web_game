# Build "Spearfish.io: Scale & Torpedo"

You are an expert HTML5/JavaScript game developer. Build a complete, playable, top-down 2D .io arena game as **one self-contained file, `index.html`**.

## The game in one paragraph

You are a spear-nosed fish in a glowing night ocean full of other fish. The ocean is packed with colorful bioluminescent plankton, in the style of slither.io-like .io games: every bite visibly grows you. Each fish has a deadly spear snout and one weak spot, a glowing belly on its side. If your spear hits a smaller fish's belly, it dies. If it hits a bigger fish's belly, you knock exactly your own scale count off it. Numbered torpedoes float around the map; tow one whose number is no higher than your scales, then fire it at a rival. There are no size or level caps: a fish keeps growing and levelling up for as long as its score climbs, as in slither.io.

## Technical constraints

- Plain HTML5 Canvas 2D and ES6 classes: no libraries, no images, no audio files. Draw everything procedurally (vector shapes, gradients, glows, particles).
- Target 60 FPS:
  - Use pre-rendered glow sprites (radial gradients on offscreen canvases, drawn with `drawImage`), never `shadowBlur`.
  - Cap devicePixelRatio at 2.
  - Cull off-screen objects.
- Desktop and mobile/touch must both be fully playable.

## Architecture: online multiplayer (client / server)

- **Server (`server/index.js`, Node.js 18+, only dependency `ws`)** serves `public/` over HTTP and runs the authoritative game on a WebSocket at `/ws`. Fixed 60 Hz simulation steps; a snapshot to every client every 2 steps (30 Hz).
- **Shared code (`public/shared.js`, ES module, no DOM)**: config, `SpatialHash`, `Plankton`/`ScaleOrb`, `Rock`, `Torpedo`, `Fish`, `BotController`, `World` (one room's simulation) and the wire format. Imported by the server and the client.
- **Client (`public/client.js`)**: rendering, HUD, sound, input; never decides game rules. Classes `Game` (client), `CFish`, `Particle`, `FloatText`, `Input`, `Sound`.
- **One worker thread per room:** `server/index.js` (main thread) serves files, accepts WebSockets, rate-limits and parses client JSON, and picks a room (the fullest with space; a new one while rooms < `MAX_ROOMS`, default = CPU cores; otherwise the socket is closed with 1013 'server full'). `server/room.js` runs one `World` per worker and builds every snapshot; it posts one batch per loop `{t:'out', l:[cid, data, ...]}` (ArrayBuffers transferred) and stats once a second. The main thread tells a room `['slow', cid, bool]` when a socket's bufferedAmount passes 512 KB so it skips that client's snapshots. A crashed room closes its sockets (clients reconnect).
- **Rooms:** each room is one `World` capped at `MAX_FISH = 500` fish (humans + bots, slither.io-scale). A joining human takes the smallest bot's slot when the room is full; bots refill free slots. A new room opens when one has `MAX_PLAYERS_PER_ROOM` (default 150) connections; extra empty rooms close after 60 s.
- **Phone layout (touch, short side < 500 px):** camera zoom on touch screens uses the screen area, `clamp(sqrt(w·h)/660, 0.7, 1.3)` (desktop keeps `min(w,h)/820`), so fish are about 60% bigger on a phone. HUD: leaderboard top 3 + you at 80% scale (top-right), 78 px minimap (top-left), and `drawPhoneBar` (one slim strip: level, scales, progress) instead of the big bottom bar; boost and torpedo show on their buttons. Emote and sound buttons are smaller (CSS media query).
- **Mobile browser:** on touch, PLAY / Play again call `goFullscreen()` (Fullscreen API: Android, iPad; skipped when already standalone or in the app). iPhone Safari has no page full screen, so the menu shows `#homeTip` (Share → Add to Home Screen, dismissable, `spearfish_hometip`); `manifest.webmanifest` (display fullscreen) + apple meta tags + `icon-180/192/512.png` make the home-screen install open full screen. Sound on iOS: `Sound.unlock()` sets `navigator.audioSession.type = 'playback'` (iOS 17+, so the silent switch doesn't mute the game; older iOS: looping silent `<audio>`), resumes any non-running state ('interrupted' after calls) and plays a 1-sample buffer inside the gesture.
- **Mobile apps (`mobile/`):** Capacitor 9 wraps `public/` as iOS / Android apps. `mobile/build-web.mjs` copies `public/` to `mobile/www` and writes `config.js` (`window.SPEARFISH_SERVER`, from `SPEARFISH_SERVER` or `mobile/server.txt`), loaded before `client.js`. The client uses `SERVER_ORIGIN = window.SPEARFISH_SERVER || location.origin` for the WebSocket (http→ws, https→wss), invite and share links. In the app (`SPEARFISH_SERVER` set) the money star packs are disabled until App Store / Play billing is added. Native tweaks: status bar hidden (iOS `UIStatusBarHidden`, Android `windowFullscreen`), iOS `NSLocalNetworkUsageDescription` for LAN testing.
- **Shop & accounts (`server/accounts.js`, main thread):** the client sends `{t:'hello', token}` on connect (token from localStorage, or null); the server answers `{t:'profile', id, token, stars, owned}` (new account with the free species if the token is unknown). `{t:'buy', style}` spends stars (reply `{t:'shop', ok, style, err}` + profile). A `join` with a species the account doesn't own is played as Normal. When a life ends (death or disconnect) the room posts `{t:'award', cid, peak, kills, secs}`; the main thread adds `starsForRun` (1 per 5 peak scales + 3 per kill + 1 per 30 s, max 500) and pushes the profile with `gained`. Accounts live in SQLite (`node:sqlite`, `DATA_DIR/game.db`, Node ≥ 22.13): table `accounts` (token, stars, owned, name, fb_id, tt_id) and `runs` (one row per life: peak, kills, secs, stars, how, killer; 50 kept per account); only accounts that earned or own something are written; an old `accounts.json` is imported once. The profile message also carries `name, links{facebook,tiktok}, providers, best, games, kills, runs` (last 10), and after a life `gained` + `rid`.
- **Social login (`server/social.js`):** OAuth 2 code flow on the server. `{t:'login', provider}` → `{t:'loginUrl', url}` with a one-time `state` (10 min) bound to the account token; `/auth/<provider>/callback` exchanges the code, links the identity (or merges the guest into the account that already has it), then redirects to `/#login=<provider>&tk=<token>`; the client stores the token and clears the hash. Enabled per provider by `PUBLIC_URL` + `FACEBOOK_APP_ID/SECRET` / `TIKTOK_CLIENT_KEY/SECRET`.
- **Store (`server/accounts.js` + `server/payments.js`, client `public/store.js`, looks in `public/cosmetics.js`):** everything is bought with ★; real money only buys ★ packs (`STAR_PACKS`, ~1 USD = 1,000 ★, starter pack once). ★ items: remove ads, VIP 30 days (+50% ★ per life, no ads, one VIP-only item per month), season pass premium track (monthly season, 30 tiers × 250 XP, XP = ★ earned before the VIP bonus), cosmetics in slots trail / spear / kill / name / hat plus emotes. Cosmetics are visual only; a hat is worn on the back of the head (the side opposite the belly target) and turns with the fish; the main thread sends the account's equipped loadout with `join`, the room puts it on the fish and in the `names` message. Messages: `{t:'store', op:'buy'|'equip'|'claimVip'|'claimPass'}` → `{t:'storeRes'}` + profile; `{t:'checkout', pack}` → `{t:'checkoutRes', url|err}`; `{t:'emote', i}` (owned only, 1 per 1.5 s) → room event `emote`. Payments: Stripe Checkout + signed webhook (`/pay/webhook/stripe`, HMAC-SHA256, 5 min tolerance), orders table, fulfilment exactly once; `PAYMENT_TEST=1` gives a fake checkout page for development.
- **Invites:** every room has a 5-letter code; `/r/<code>` serves the game and the client connects to `/ws?r=<code>` (falls back to any room when that one is full or closed; the server says `{t:'room', code, want, ok}`).
- **Kill streaks & feasts (shared.js `kill`):** the killer is told `streak` with k = boss | unstoppable | rampage | triple | spree… | double | giant; the room tells the new #1 player `king`. A fish of ≥ 150 scales spills up to 4× more, smaller pieces flung wider (same total value) and sends a `feast` event.
- **Highlights:** each kill (`elim`) and each streak event makes the client keep the current 4–8 s recording segment as a clip, 1.8 s after the moment (recording continues; only the latest plain kill clip is kept). The death screen opens the latest kill clip; with no kill this life it opens the last moments before death (a kill under 7 s before death is already in that clip, labelled `⚔ Last kill + 💀`). Recording and encoding happen only in the browser; nothing is uploaded; clips can be wide or 9:16 (720×1280 centre crop with a name / scales / kills overlay).
- **Sharing:** `/s/<rid>` is a small HTML page with escaped Open Graph tags for one run. The client records a death replay with two staggered `MediaRecorder`s on a 960 px copy of the game canvas (8 s segments, 4 s apart, so the kept one has 4–8 s), keeps recording 1 s after death, and offers Share (Web Share API with the file on phones), Save video, Copy link and Facebook sharer. `POST /admin/grant` (Bearer `ADMIN_TOKEN`, disabled when unset) gives stars and/or a species by player id, for manual sales now and a payment webhook later.
  - Prices `SPECIES_PRICE` (shared): free Normal, Marlin, Swordfish, Tuna, Clownfish · Common 500 ★ (Tiger, Koi, Puffer, Mackerel, Parrotfish, Butterfly) · Rare 1500 ★ (Lionfish, Angler, Shark, Betta, Piranha) · Epic 4000 ★ (Volt Eel, Ghost) · Legendary 10000 ★ (Leviathan, Dragon, Arowana).
  - Menu: star balance + player id under the title; locked cards are greyed with "🔒 price ★"; selecting one turns PLAY into "UNLOCK <NAME> · N ★" (gold when affordable, grey + a hint when not). The death screen shows "+N ★ earned · total".
- **Scaling to 500 fish (measured: sim ~4–7 ms/tick, +~7 ms/tick to serve 150 players):**
  - `SpatialHash` is a flat array of buckets over the arena (no Map). Fish use clear+insert each tick; food uses add/remove/move and stays in the grid between ticks; rocks have a static grid (`rocksNear`).
  - `world.items` holds only food that needs a per-tick update (orbs, dissolving drops, drifting or whirlpool food); resting plankton live only in the grid. `itemCount` / `planktonCount` are counters.
  - Each item-grid cell has a change counter (`ver`). Per client the server remembers the counter it last sent for each visible cell and skips unchanged cells; an item that crosses cells is sent as a move.
  - All JSON for one client in one frame (leaderboard, names, events) is sent as one message `{t:'b', l:[...]}` before the binary snapshot.
  - No kill feed: the server clears `World.feed` every frame and sends nothing (the list on the left was removed).
  - Positions on the wire are u16 × `NET.POSQ` (4, or 2 when the map is wider than 16k px).
- **Dead sockets & flood limit (`server/index.js`):** every 15 s each socket gets a WebSocket ping; one that answered no ping and sent nothing since the last round is `terminate()`d (a client that vanished without closing - lost signal, slept laptop, killed process - otherwise held its room slot and up to 512 KB of unsent snapshots for up to ~2 h; Caddy only tunnels the frames, so the ping reaches the browser, which answers by itself even in a background tab). Messages pass a token bucket: 400 at once, refilled at 60/s; past it they are dropped, and only 600 drops within 10 s close the socket (1008). A fixed 120-per-second window used to kick players on weak 4G, whose stalled inputs arrive all at once.
- **Downlink pacing for slow links (`server/room.js` readAck):** every `in`/`view` carries `k`, the server time of the newest snapshot the client got. now − k = round trip + what is queued on the way down. On a link slower than ~8.5 KB/s that queue only grew (measured at 5 KB/s: ping 1.5 s → 26 s in 2 minutes), and `bufferedAmount` never showed it (Caddy and the kernel buffer megabytes). The server keeps the floor of that lag (the plain round trip); when the queue passes 0.3 s it measures the link's capacity from the acked bytes and sends only every 2nd…8th snapshot (fills 75% of the capacity, half while draining over 1 s). It goes one step faster after 3 s with the queue drained. Events of skipped snapshots are sent with the next one. The client widens its interpolation to the snapshot spacing it sees, and sends inputs every 45/66 ms instead of 30 when ping > 150/300 ms. Measured: 5 KB/s → ping 0.3–1.2 s (5–18 Hz), 8 KB/s → 2 ms (30 Hz), fast links unchanged.
- **Client → server (JSON):** `join {name, hue, style}`, `in {a, th, d, f, aim, hw, hh}` (~30 Hz: heading, throttle, boost, fire edge, torpedo aim, view half-size in world units), `view {hw, hh}` (menu / dead), `ping`. The server validates and clamps everything; names are sanitized (max 16 chars) and messages are rate limited (120/s, 2 KB max).
- **Server → client:** binary snapshot (little endian: server time, own fish id, camera centre, own scales/progress/towed value; fish in view 16 B each: id, x·4, y·4, angle, R·32, scales, hue, style, flags dashing/i-frames/human, flash; torpedoes in view 11 B; items as a per-client delta: adds 12 B, moves > 3 px 8 B, removals 4 B). JSON: `welcome` (room, whirlpool, rocks with seeds), `joined`, `names` (fish names the client hasn't seen), `ev` (visual/audio events in view or addressed to the player: kill, strike, clash, bump, boom, fire, hook, lvl, gain, ate, …), `lb` (top 10, own rank, minimap dots, 2 Hz), `kf` (kill feed), `died` (death screen stats), `pong`.
- **Interest management:** a client only receives fish within its view + 4R, torpedoes within view + 200 px, items within view + 60 px, and events within view + 400 px. Measured: ~5–8 KB/s per player; 40 players in one room cost ~3.5 ms per tick to encode on top of ~5.5 ms simulation.
- **Smoothness:** the client renders everything 100 ms (`INTERP`) in the past, and holds `ev` events and `died` back by the same 100 ms (a fish missing from a snapshot stays until the picture reaches that moment), so a kill shows exactly when the spear tip reaches the belly on screen; interpolating between snapshots (angles via shortest arc, ≤ 50% extrapolation when a snapshot is late); item positions ease toward their latest server position. Swim beat, boost glow, wakes, afterimages, bubble trails and torpedo exhaust are derived on the client from the interpolated motion. Coral rocks are drawn from a seeded RNG so every client sees the same rocks.
- **Own-fish client-side prediction (`predictSelf`, slither.io style).** Without it, waiting for input → server → snapshot → 0.1 s interpolation made the head trail the mouse by about 100–210 ms. The client starts from the newest server snapshot of your fish and replays your own inputs from the last `ping` + time since that snapshot arrived (each snapshot entry stores `arr`). It turns at the same `fishTurn` rate and moves at the speed the server last showed. A new snapshot that disagrees (knockback, aim assist) is blended in with an error offset that decays with rate 7/s; a jump over 300 px snaps. Other fish stay interpolated. Controls are sent when they change (up to about 60/s while steering), otherwise as a 10/s keep-alive. `ping` is answered directly by the main thread (server/index.js), so it measures the network, not the room loop. Measured per player: about 2 KB/s of snapshots, about 1.8 KB/s of JSON (mostly `lb`), and about 1.5 KB/s up. Measured with the mouse circling at 3 rad/s: the head trails by about 3 ms (was 100–210 ms).
- **Menu / death:** before joining, the camera follows one of the room's biggest fish (attract mode). After dying, the camera follows the killer, and the death screen shows peak scales, kills and scales extracted. Disconnects show a banner and reconnect automatically with backoff.

## World

- Arena: square, side `round(√MAX_FISH × 1342)` px, capped at 32000 (500 fish → **30000 × 30000**, 350 → 25100; `AREA_K = side²/6400²`, ≈ 22 at 500 fish), with a red glowing border and a darkened area outside it. Food (`1800 × AREA_K`), rocks and torpedoes are fixed at `TORPEDO_TARGET` = 100 on the whole map (was ≈ 460, cut to lighten the server); a missing idle torpedo is refilled after ~`TORPEDO_REFILL` (8 s) on average, so the count settles near the target (~440 with 500 fish).
- **Food never dissolves; the sea keeps a steady amount of it.** Every pellet and scale (natural plankton, boost trails, death drops, spilled scales) stays until a fish eats it; settled items leave the per-tick update list and cost nothing. New plankton clumps spawn (≤ ~25 pellets per tick) only while the **total food value** in the sea (`foodValue`, in plankton-progress points; a scale orb counts `value × SCALE_PER`) is below `foodGoal`, the value after the initial fill (`PLANKTON_TARGET` natural pellets, ≈ 92,600). Dropped food therefore stands in for natural food by its worth. Safety valve: at `FOOD_HARD` = `PLANKTON_TARGET × 2.2` (≈ 29,000) items nothing spawns and boost trails stop dropping (that burnt mass dissolves). Measured over 3 min with 500 fish: value held at 92.6–96.5k, natural pellets settled at ≈ 8–9k, total items 13k → ≈ 28k, sim 4.1–4.8 ms/tick. The snapshot's item "seconds left" byte is always 255 (until eaten) and dropped pellets go out as ordinary plankton.
- **Room cap:** at most **500 fish** (`MAX_FISH`) per arena, players included, like slither.io. Bots fill the free slots; a dead bot respawns only when a slot is free.
- **Living sea: the playable zone grows and shrinks with the number of human players**, so a few friends in a 500-slot room meet each other instead of only bots.
  - A square centered on the whirlpool, side `zoneSide(h) = min(30000, 20800 × h^0.4)` (`ZONE_MIN` = 20800, 3× the area of the first 12000): 1 player (or none) 20.8k · 2: 27.4k · 3+: the whole map.
  - It grows at 600 px/s when players join. When players leave, it waits 30 s and then creeps in at 60 px/s; the red wall pushes fish along.
  - **The room always holds the full 500 fish (bots + players; in practice 450–500 while dead bots wait to respawn), all the food and all 100 torpedoes, whatever the zone size.** A small zone is simply a crowded, more intense sea: with 1 player, about 2× the fish per screen of the full map.
  - Food outside the zone is swept away a few grid cells per tick (a full pass takes about 20 s) and grows back inside it. Idle torpedoes outside the zone vanish and respawn inside.
  - The server sends the side in `lb.z`. The client eases toward it and draws the red border, the dark outside and the minimap for the zone (the minimap shows the zone, not the whole map).
  - **New players spawn near other players:** 1500–2600 px from one of them (never within 1200 px of any player), facing them, away from bots of 8+ scales. Alone, they spawn anywhere in the zone, facing the whirlpool.
  - **Every new fish gets a starter clump** of 8 pellets 190 px in front of it, so a few seconds of eating unlock boost and the smallest torpedo.
  - Other players show on the radar as **cyan diamonds** (`lb.hp`: id, x, y, 2/s).
- **Food rain** (`FRENZY_*`): first 75 s after a player is in, then every 180 s (the timer only runs while a player is alive).
  - A circle (r 650) between the players (their average position ± 900 px), or 1800–2800 px from a lone player, away from rocks and inside the zone.
  - Announced 12 s ahead ("FOOD RAIN SOON" banner and a dashed gold ring), then rains gold rich pellets at 30/s for 25 s ("FOOD RAIN!"): about 750 pellets.
  - The client shows a pulsing gold marker on the radar, a compass arrow around your fish with the countdown while the circle is off screen, and gold sparkles inside it.
  - It is sent in `lb.fz` = [x, y, r, t, duration], where t < 0 means it starts in −t s.
- **Bounty on #1:** the #1 fish of the room with 100+ scales (`BOUNTY_MIN`) carries a bounty of `bountyStars` = scales/10 stars (10–100).
  - The client shows "👑 BOUNTY ★N" over it and ★N next to it on the leaderboard (`lb.bty` = [id, stars]).
  - A player who kills it gets the stars on top of the run's stars (`starsForRun` gets `bounty`, inside the 500 cap; at most 300 counted) and a "BOUNTY CLAIMED!" banner.
- **Whirlpool** at the center, radius 1300: swirls fish, plankton and idle torpedoes tangentially, with a gentle inward pull. Draw it as rotating glowing spiral arms.
- **Coral rocks:** a ring of 7 (radius 140–260) 1900–2900 px from the center, plus about `7 × (AREA_K − 1)` ≈ 147 more (500 fish) (radius 140–280) scattered over the arena, more than 3200 px from the center and more than 1100 px apart. Pre-render each one to an offscreen canvas: irregular blob, shading, cracks, branching colorful corals, anemone dots. Fish bounce off rocks; torpedoes explode on them.
- Background:
  - Deep-blue gradient.
  - A faint dot grid on the seafloor (half as many dots when zoomed far out).
  - Drifting caustic glows, screen-space light rays, parallax motes.

## Food & growth

- **Plankton:** grows in slither.io-style **clumps of 2–5 big pellets touching each other** (one shared colour, spread `8 + 4n` px). Each pellet is worth `PLANKTON_K` = 3 old pellets and there are 3× fewer: `PLANKTON_TARGET = 1800 × AREA_K / 3` ≈ 13,200 at 500 fish (was ≈ 39,500), so the total food is unchanged (~93k) but the server simulates and sends ~3× fewer items (room sim ≈ 3.5–4 ms/tick instead of 6–9). Gold whirlpool pellets stay single (~500). Refill: whole clumps, up to ~25 pellets per tick. Spills and death drops use fewer, bigger pieces: each scale orb is worth ~3 scales and each flesh pellet ~3 pellets (sized by value), at most `DROP_PIECES` = 24 of each (× up to 4 for very big fish); the total value is unchanged. Boost-trail pellets are worth 1.5 normal pellets.
  - Many hues: cyan, teal, green, pink, magenta, violet, lime, gold.
  - Values: most are worth 1, 18% are bigger and worth 2, and `28% × 1800/target` of spawns (same density as before) are **gold rich plankton worth 3**, placed inside the whirlpool.
  - Look: a glowing dot with a bright core and 4 small rotating tendrils, pulsing gently. **Pre-render it as sprites** (hue rounded to 10, 8 rotation frames) so each plankton costs a single `drawImage`. Per-plankton path drawing was too slow.
- **Eating:** each fish has a mouth at its head, with eat radius `0.9R`. Food within `1.7R + 28` is magnetically pulled into the mouth.
  - Plankton adds to `progress`. When `progress ≥ scaleCost(scales) = round(10 × (1 + s/40 + (s/120)²))`, so a bigger fish needs more plankton per scale, the fish gains **+1 Scale**.
  - **Clump bloom like slither.io:** before the pellets themselves, the client draws a wide, faint additive halo (`bloomSprite`: soft falloff, about 6.5× the pellet size for plankton and 5.5× for scales, alpha about 0.16–0.2) under every visible pellet and scale. A lone pellet barely glows, but clumps such as boost trails and death jackpots stack into one big bright blob that burns toward white. The halo is skipped at the lowest quality level.
  - Show a small glow pop on each bite, plus an aggregated floating "+N Scales" text for the player.
- **Size:** `R = 12 + 2.9 × (scales + progress/cost)^0.66`, with no cap. The exponent was 0.62; sizes now spread out more as fish grow, so a big fish's belly is a much bigger target for small strikers. R≈18 at 3 scales (unchanged), ≈27 at 12, ≈50 at 50, ≈73 at 100, ≈137 at 300, ≈231 at 700 and ≈289 at 1000 (before: 18 / 27 / 48 / 68 / 122 / 198 / 244). The drawn size lerps smoothly toward the target, both when growing and shrinking.
- **Pellets are drawn 12% bigger** than their size on the wire (`PELLET_DRAW_K` in the client; looks only, eating is decided by the server).
- **Food never fades:** pellets and scale orbs keep full brightness until eaten, then vanish at once. Effects never throw out pellet-like round glow dots that fade away. Kills, jackpots, feasts, level-ups, torpedo launches and explosions, and bites use rings, flashes, thin sparks or star shapes; wherever food appears, it is the real pellets and scales. The exception is paid cosmetics (kill and trail effects in cosmetics.js), which keep their own looks.
- **Scale orbs:** scales knocked off a fish burst out as collectible **fish scales** in that fish's color, worth +1 each.
  - Each one is drawn as a real cycloid scale from a cached sprite: a rounded free edge, growth-ring arcs, radial ridges, an iridescent gradient, a highlight and a white rim.
  - **Spill like slither.io:** dropped scales burst outward fast (`120–340 + 2.2R` px/s), so a bigger fish spills wider.
    - From a belly strike, they spray out of the wounded side, in a cone around the belly normal.
    - From a torpedo hit, they spray along the torpedo's direction.
    - **On death the fish "hits the jackpot":** all its scales burst out of the body in every direction at once, at `(180–520 + 2.8R)` px/s. That is one scale orb per scale, up to `JACKPOT_PIECES` (150); beyond that, values merge so the total stays exact. Within about 2 s they cover roughly 2R around the body, so other fish rush in to grab them. The client adds a golden flash, a ring and gold sparkles sized by the number of scales lost (`n` in the `kill` fx).
    - For belly strikes and torpedo hits, there are up to 160 orbs (one per scale) before values are merged, so the number of orbs you see matches the loss.
    - **Every spill also throws out plankton in the fish's color**, proportional to the loss: 1 pellet per scale lost on a belly strike or torpedo hit (the spill always matches the loss), and `max(4, 1.5×lost + progress/2)` pellets on death (cap 160). This makes a big fish's death look like a feast. Spilled pellets follow the same delays as spilled scales: nobody can eat them for 0.55 s, and the fish that lost them can't for 2 s.
    - Nobody can eat a scale for its first 0.55 s, and the fish that lost it can't re-eat it for 2 s. In testing, 11 of 15 spilled scales were still there for other fish after 3 s. Before this, the attacker and the big fish's huge magnet swallowed them all within 1.5 s.
  - Scales tumble slowly and flip like sequins (vertical scale `0.22 + 0.78×|cos(3.2t)|`), with a white glint when facing the viewer. If there are more than 90, spread the value across 90 orbs.
  - Orbs fly outward, slow down, and can't be eaten for their first 0.35 s.
  - They never fade out: a scale stays (settled, no per-tick cost) until a fish eats it.
- **No soft cap:** there is no scale decay; size is limited only by what you can eat and keep.

## Fish, levels & styles

- **Levels are unlimited** and come from the score: `level = 1 + floor(sqrt(scales / 3))`, so level L starts at `3 × (L−1)²` scales (L2: 3 · L3: 12 · L5: 48 · L10: 243 · L20: 1083). Each level has its own colour `hsl((190 + 23L) mod 360)` in the HUD and leaderboard.
- **Species are cosmetic, like slither.io skins (21 total):** Normal (the common fish), Marlin, Swordfish, Leviathan, Tuna (yellow finlets), Tiger (slanted stripes), Lionfish (spine fans), Koi (patches + veil tail), Angler (glowing lure), Clownfish (white bands), Shark (tall dorsal fin, gill slits), Puffer (spines all round), Betta (huge flowing fins), Mackerel (wavy back lines), Piranha (red belly, teeth), Volt Eel (glowing zigzag + sparks), Ghost (see-through body, skeleton), Parrotfish (colour blocks), Dragon (oriental: whiskers + golden crest), Butterfly (eye bar + false eye-spot), Arowana (Amazon "cá rồng": big shiny scales, chin barbels, long rear fins). Colours follow the chosen skin hue. The player picks one in the menu from a grid of cards with live swimming previews (7 columns, 5 on phones; choice saved in localStorage). **Rare species are scarce among bots:** each of the 20 non-Normal species is worn by at most `RARE_PER_SPECIES` (3) living bots, and every other bot is a Normal fish; a respawning bot takes a still-free rare species with chance RARE_BOT_CHANCE (0.4). When a player joins with a rare species, every bot wearing it turns Normal, so the player is the only one with that species (bots never copy it). A fish keeps its species for life; every species has the same body/hitbox and the same stats.
- **Stats change smoothly with size** instead of per tier: spear length `snoutK(R) × R`, where `snoutK = 2.75 − 0.5 × (1 − e^(−(R−18)/110))`: 2.75 for small fish (they keep their reach to nibble bellies), 2.62 at R 50, 2.42 at R 137 (300 scales: 332 px, was 377), and 2.32 at R 231 (700 scales: 536 px, was 635). `SNOUT` = 2.75 stays the upper bound for search radii.; cruise speed `BASE_SPEED` = 145 px/s (was 165; slowed so players can keep up with bots); turn rate `fishTurn(R)` = `clamp(9.5 / (1 + (R−18)×0.005), 6, 9.5)` rad/s (the most a fish can turn). **Turning like a real fish (2026-12-17, `turnRate`):** a fish turns by bending its body while it swims, so the rate is `min(fishTurn(R), pivot + v / radius)` with v = swim speed (knock drift not counted), fin pivot `TURN_PIVOT_K` (0.35) × fishTurn × √(18/R) (R 18: 3.3 rad/s, R 50: 1.7, R 137: 0.8) and tightest radius `TURN_RADIUS_K` (0.25) × body length 3R. Before, the rate ignored speed and size and a fish with the cursor on it spun on the spot (a 300-scale giant: a full circle in 1.05 s inside 8 px). Measured, full circle at throttle 0.18 / 1: R 18 1.25 / 0.70 s (was 0.67 / 0.67), R 50 2.6 / 1.25 s, R 137 6.2 / 3.0 s (was 1.05 / 1.05) in a circle of 0.13–0.34 body lengths. v is the speed the fish swims for (`swimTarget`: throttle, boost state, size, towed torpedo), not its measured velocity, so `predictSelf` (which stores the throttle it sent with each input) computes exactly the same rate: with the measured velocity, which the client could only estimate, every snapshot pulled the heading back by 0.3–2.7° (up to 7.5°) while circling hard and the fish shook (now 0°). The snapshot trailer also carries the own fish's exact swim velocity (`vx`, `vy` after the knock drift, 8 bytes in all) instead of estimating it from two snapshots: position corrections up to 80% smaller; knockback `1 + clamp((R−12)/120, 0, 1) × 0.6`.

- **Pace:** unhurried, like slither.io. Speeds are in px/s, and velocity eases toward the target at a rate of 3.2/s. Knockback impulses: about 250 for a body hit, 520 for a clash, a 170 escape push after a belly nibble (the nibbler bounces back 160 along its spear), a soft 110 bounce off a belly that can't be wounded right now (i-frames), no bounce for a spear kept pressed against a body (touching again within 0.3 s: it just stays solid, else touching fish jitter), a light bump of up to 90 when bodies ram each other (closing speed > 100 px/s, after 1 s without contact; grazing and resting side by side stay quiet), and a 320 push from a torpedo hit. **Knock drift (`KNOCK_DECAY` 3.4/s):** fish-vs-fish knocks, nibble pushes and torpedo hits go into a separate drift velocity (`kvx`, `kvy`) added on top of the swim velocity and fading smoothly, so a knocked fish glides back through the water (240 -> ~70 px) while it keeps swimming and steering; before, they were added to the swim velocity and the fish's own thrust ate them in 0.1-0.2 s (a jolt, like a rubber wall). Drift heading into another fish stops (it slides along), drift into a rock bounces off, and the arena edge halves it. The own fish's drift is sent as a 4-byte trailer at the end of each snapshot (older clients stop reading before it) so `predictSelf` glides the same way. **Pokes bounce along the contact normal** (nearest point of the spear to the body circle it touched: a stab pushes along the spear, a sweeping shaft shoves sideways) and **as hard as the spear actually hit**: base = 70 + 0.8 x closing speed (the spear point's own motion, turning included, minus the target's), 70..250; a protected belly 50 + 0.4 x closing, 50..110. Body bumps use the contact normal too. Fish-vs-fish knocks are bounces, not stacking pushes: each fish is brought up to at least its bounce speed away from the other (no extra if it already moves away that fast), and the mass split x `fishKB` is capped per fish (poke / crossed spears 240, protected belly 140, body bump 110; clash uncapped). Before, a small fish got ~3.2x the base from a giant and repeated sweeps added up: a small fish boosting beside a turning giant peaked at ~1600 px/s (now ~290, its own boost speed).
- **Wiggling the spear can't carry it through a body.** A big fish wiggling its spear sweeps ~30 px a tick at the tip, more than a small fish's tail is thick, so a body circle can be clear of the shaft on both ticks and still have gone through it.
  - The crossing check compares each body circle's signed distance from the shaft last tick (in last tick's spear frame) and now.
  - It interpolates where along the shaft the crossing happened and counts it only on the shaft (± the circle's radius).
  - It skips circles that were already straddling the shaft (|distance| < r/2 last tick); the nearest-point push handles those.
  - It pushes the body back to the side it came from by |distance now| + r + 1.5.
  - `collideFish` runs up to 4 rounds (was 2).
  - Tests, all with real combat: a big fish chasing a smaller one from behind while wiggling at 2–4 Hz (300→20, 300→60, 100→10, 60→20, 700→100), a big fish charging a small belly, and spear sweeps. In all of them, 0 passes through.
- **The client keeps your predicted fish solid too.**
  - `sweptThrough`: if a body circle on screen crossed your shaft since the last frame (the same swept test, belly entry allowed), your fish stays at last frame's position and angle, so the spear rests against the fish until the server pushes it aside.
  - `solidSelf`, 2 rounds per frame, pushes your fish out of overlaps: your spear vs their bodies, your body vs theirs, their spears vs your body. Only your fish moves, and the push goes into the prediction's error offset.
  - In a browser test, wiggling at nearby fish for 20 s, frames where your spear swept across a body on screen fell from 24–36 to 2–4.
- **Fish near you are drawn on your time line.** Your fish is predicted to "now", while the others are drawn INTERP + ping in the past. A fish you chase at 360 px/s was drawn about 50–90 px behind where it really is, i.e. on your spear, so the spear looked like it went through its body.
  - Fish within (R + R') × SNOUT + 60 of you are drawn at rt + INTERP + ping (`sampleAhead`: interpolated, or extrapolated from the last two snapshots up to 0.25 s).
  - They blend back to the normal delayed view by twice that distance.
- **Spear shafts are solid, also between ticks.** A big fish's spear tip sweeps ~25 px per tick when it turns (300 scales: 335 px spear), more than a small body is thick, so the per-tick overlap test let small fish slip through the shaft (measured 6/12 sweeps). Each tick ends with `savePrevHB(f)` (spear base/tip and body circles); `spearVsBody` first checks whether any body-circle centre changed sides of the shaft since then (while level with it, not round the tip) and pushes it back to the side it came from by `|side distance| + r`. Only then the usual nearest-point overlap push (which on its own shoved deeply overlapped bodies out through the far side). Measured after: 0/12. Skipped while the spear point is legitimately entering the belly (`spearMayEnter`).
- **Bots are a little softer on human players** (`BOT_VS_HUMAN`; bot-vs-bot unchanged): they flee a player's spear only within 75% of the usual danger distance, hunt / belly-strike players with 0.7× eagerness (genius bots 1.6×, was 4×), and a big bot turns to guard its belly from a player only 45% of the times it checks. Genius bots are rarer (`GENIUS_BOT_CHANCE` 3%, was 5%) and slower (reaction 0.08–0.12 s, was 0.04–0.07; aim error 0.05); normal bots react in 0.16–0.3 s (was 0.12–0.26) with aim error 0.04–0.16.
- **Big bots are sluggish.** Each bot decision takes `reaction × reactSizeK(R)`, where `reactSizeK = 1 + 0.6 × (1 − e^(−(R−18)/90))` (×1.0 new fish, ×1.17 at 50 scales, ×1.41 at 300, ×1.52 at 700). A big bot also notices a small striker lining up on its belly less often: the guard chance is divided by `reactSizeK`, on top of `BOT_VS_HUMAN.guard` against players. This makes it easier for small fish to nibble a giant's belly.
- **4 bot skill tiers** (`bot.tier`, rolled once per bot):
  - **1 Easy, 15%:** harmless bots only. Dumb bots were removed on 2026-12-17 (`DUMB_BOT_CHANCE` = 0, was 20%).
  - **2 Normal: removed on 2026-12-17** (was 38%; their share went to Skilled).
  - **3 Skilled, 75% (`SKILLED_BOT_CHANCE`):** every bot that is neither harmless nor genius. React in 0.12–0.17 s, aim error 0.03–0.08, sight 920, aggro 0.9–1.3.
  - **4 Expert, 10% (`GENIUS_BOT_CHANCE`):** genius bots.
  - Bosses use their own beatable stats.
- **Boost trails pay off:** a trail pellet is worth `TRAIL_VALUE_K` = 1.6× the mass burnt to lay it, so a fish boosting along someone else's trail gains more than it burns, even behind a fish its own size. The owner can never eat its own trail, which prevents farming by boosting in circles. The extra value does not inflate the economy, because the plankton refill targets the total food value.
- **Cheetah and deer: big fish cruise slower but sprint faster.**
  - Cruise speed is multiplied by `swimSizeK(R)` = `1 + 0.25 × (1 − e^(−(R−18)/90))` (2026-12-17; was `1 − 0.15 × …`: big fish were slower and felt sluggish). Big fish are faster in a straight line like real fish, small fish keep the edge in turning (`turnRate`) and boosting (boost speed unchanged).
  - Boost speed is multiplied by `boostSizeK(R)` = `1 + 0.15 × (1 − e^(−(R−18)/90))`. Bots: 363, 379, 402, 412 px/s.
  - Boost has **no time limit** (only the mass cost). A stamina system is built in but switched off: `boostTime = () => Infinity`. Setting it to e.g. `4 + 4·e^(−(R−18)/80)` s (8 s new, 4.3 s giants) brings back the bar.
  - While stamina is off, refill (`BOOST_REGEN` 5 s, `BOOST_REGEN_DELAY` 0.6 s), `tired` (until `BOOST_RESTART` 0.3) and the alerts ("OUT OF BREATH!", "BOOST READY", red BOOST button) never trigger.
  - Turn rate `fishTurn(R)` = `clamp(9.5 / (1 + (R−18)×0.005), 6, 9.5)` rad/s (9.5 new, 8.2 at R 50, 6.4 at R 137, 6.0 floor; × 0.9 while boosting). This is about 35% snappier than before, so the fish keeps up with the mouse.
  - With unlimited boost, a big fish chasing in a straight line wins slowly, and a small fish escapes by turning.
  - Human players get `HUMAN_SPEED_K` = ×1.12 on all their speed.
  - Boost costs mass, as in slither.io.
- Every fish has:
  - A swimming tail wag and fluttering pectoral fins.
  - A body texture of overlapping scale arcs (free edge toward the tail, with a dark line plus a light offset line; skipped when the fish is tiny on screen), and an iridescent sheen band sweeping along the body.
  - Eyes on both sides and a white spear snout.
  - A **steady orange-red belly patch** (0.5R × 0.2R). It **blinks red and white for about 0.9 s only when it is struck** (a snapshot flash of 0.3 means a belly strike), and turns pale while the fish has i-frames.
  - Flicker while it has i-frames, and a white flash when hit.
- Levelling up shows a "LEVEL UP!" banner with the new level and a burst of particles for the player; dropping a level shows a small floating "Level N".

## Combat: spear vs. belly

Compute hitboxes in world space every frame from position, angle and current R. Local coordinates, with +x pointing forward:

| Part | Local geometry |
|---|---|
| Spear | Base `(1.1R, 0)` to tip `(snout×R, 0)`. Only the **sharp point** (last 12% of the spear) can wound a belly; the front 55% (mid point to tip) knocks back on armored body. |
| **Belly weakspot** | `BELLY_ZONE`: the drawn belly patch plus 10% leniency. The patch is an ellipse at `(0, +0.32R)`, radii `0.5R × 0.2R`, about 20% longer and flatter than the original `0.42R × 0.24R`, giving a hit zone of `0.55R × 0.22R` (was `0.46R × 0.27R`). It stays inside the body outline. Only counts when the spear points **into the belly side**: dot(spear dir, belly normal) < `BELLY_DOT` = −0.08, so anything coming in from the belly side up to about 85° off straight counts (was −0.25, about 75°). A stab through the back, head or tail never wounds, and a spear tip is never allowed to sink into a body (it is pushed back out). **Aim assist (human players only, `Fish.aimAssist`, `ASSIST`):** when you are on a fish's belly side, its belly is within `2.75R + 120 + 0.9R_target`, and your stick or cursor points within 0.6 rad of it, your heading is pulled 65% of the way onto the belly centre. Measured: with a 28° aim error, 29/30 hits with assist vs 21/30 without. **No approach cue:** nothing lights up when a fish comes close. A belly only blinks, red and white for about 0.9 s, when a strike actually takes scales. |
| Armored body | Circles `(0.75, 0, 0.55)`, `(0, 0, 0.72)`, `(−0.8, 0, 0.5)`, `(−1.35, 0, 0.32)`, in units of R |
| Mouth | `(1.0R, 0)` |

For each nearby pair, found with a spatial hash, check both directions:

1. **A's spear hits B's belly.** Skip this check if B has i-frames. The tip comes first: a spear moves 5-25 px a tick, more than a small fish's belly strip is thick, so the tip could already be through the belly with only the sharp point behind it in the zone (the victim died skewered on the shaft, belly not at the tip). The sample nearest the tip that is in the zone counts, and A is set back along its heading until its tip sits there (at most `SPEAR_POINT_MAX`). Measured over 1500 random encounters: tip on the drawn patch at 69/69 kills (was 42/69), same number of kills. **Never through the back (`World.backPass`):** a tip moves 5-55 px a tick and a small body is ~12 px thick, so the tip could jump from the back side into the belly in one step, or the shaft could sweep through the body leaving the sharp point in the belly zone; both counted, and the spear was allowed to stay in. Now a tip that was on B's back side last tick (in B's pose then, saved by `savePrevHB`) can't wound this tick, and if it is now inside B's body the pair is marked: no belly wound and a solid spear (the swept shaft test pushes B back) until the tip is out of B's body. Going round the head or tail costs one tick. Measured, 3000 back-side encounters: kills through the back 28/84 before, 0/52 now; belly-side encounters keep their fair kills (105 -> 108). A gets a 0.5 s attack cooldown (0.35 s after a nibble).
   - `A.scales < B.scales`: B loses **`max(A.scales, round(12% × B.scales))`**, so a small fish nibbling a giant still takes a real bite. Everything lost is dropped as scale orbs plus matching plankton. B gets only 0.3 s of i-frames (`NIBBLE_IFRAMES`) and a small forward push, A a 0.35 s cooldown (`NIBBLE_CD`) and a small bounce, so a small fish that stays on the belly can nibble again and again (about 4–5 nibbles in 4 s against a fish swimming straight, versus 1–2 before); that is how small fish can bring down big ones. If B reaches 0 or below, B dies.
   - `A.scales > B.scales`: **B dies instantly**, and all its scales burst out as orbs.
   - Equal scales, or A has 0 scales: both fish get a heavy knockback ("CLASH!") and nobody dies.
2. **A's spear hits B's armored body, or the spears cross:** no damage. Elastic knockback split by mass (mass = R²) and multiplied by the attacker's size knockback, so bigger fish push smaller ones farther. Add sparks and a ripple ring, and a 0.22 s cooldown.
3. **Fish are solid.** Body circles vs body circles, and each fish's whole spear (base → tip) vs the other's body circles, are pushed apart by mass with the approaching velocity removed: nothing swims through a body or a spear shaft. The only exception is a spear point that is stabbing into the belly patch from the belly side (so belly strikes stay possible). Fins and tails are only drawn: they are not part of the hitbox (body circles `BODY_CIRCLES`), so spears pass through them, including the lower fin next to the belly patch.

Kills give the killer credit for kills and scales extracted. A dead fish also drops a little plankton.

## Torpedoes

- Keep about **60 idle torpedoes** on the whole map (about 1 per screen, so they stay a rare prize), spawning one every 1.5 s away from rocks.
  - Values and spawn weights: 5 (40), 10 (35), 15 (25); nothing bigger. Kept small on purpose: a torpedo trims a big fish so its spilled scales feed the small fish, instead of one-shotting almost anything.
  - Look: a metallic capsule with a red warhead, a yellow stripe and fins. Its size scales with value, and the number is printed on it.
- **IDLE:** bobs gently inside a pulsing ring: **green if the player can tow it, red if not**. It never explodes.
- **TOWED:** a fish with no torpedo that touches one with `value ≤ scales` hooks it to its tail with a glowing rope tether.
  - If `value > scales`, the torpedo bumps away and the player sees "Need X Scales" (throttled).
  - Towing slows the fish by `0.32 × min(1, value/scales)`.
  - A towed torpedo never detonates on contact.
  - If the fish's scales fall below the torpedo's value, the torpedo slips off.
- **FIRED:** Right-click, Space or the FIRE button launches it from the fish's head at 680 px/s, toward the mouse for the player or along the heading for bots. Add an exhaust trail and a small recoil.
  - It explodes on hitting any fish except its shooter, on hitting a rock or the arena edge, or after 650 px or 1.5 s.
  - A direct hit removes **exactly `value` scales** (dropped as orbs). The target dies at 0 or below, and gets 0.8 s of i-frames. A target that already has i-frames shows "BLOCKED".
  - Explosions show shockwave rings, sparks, bubbles and screen shake, but do no area damage.
- While the player is towing a torpedo, draw an animated dashed aim line as long as the torpedo's range.

## Controls

- **Mouse:** the fish turns toward the cursor at its size's turn rate. Speed depends on cursor distance, with a minimum of 18%.
- **Boost:** **hold the left mouse button** (slither.io-style) or Shift for **×2.5 speed**, more for bigger fish (`boostSizeK`, up to ×1.15). Boosting has **no time limit**: it only burns your own mass. The stamina system is still in the code but switched off (`boostTime = () => Infinity`); a finite `boostTime` would bring back the bar and its alerts. The HUD boost bar shows the mass reserve. Nothing is drawn under the fish, to keep the play area clear. The snapshot's own-stamina byte is `qStamina`: stamina × 127, plus 128 when tired.
  - **Out-of-stamina alerts:** when you run dry you get a floating "OUT OF BREATH!" over your fish, a "deny" buzz, and an 80 ms vibration on Android. The touch BOOST button pulses red while tired, and its ring turns orange below 25%. When boost is usable again, "BOOST READY" appears.
  - **No stamina:** you can hold boost as long as you have mass above the floor (a 5.5 s burst limit with a sine fade was tried and removed). The snapshot header still has a stamina byte (always 127) so the layout doesn't change; the BOOST ring / bars show the mass reserve `clamp((mass − 3)/12, 0, 1)`.
  - **Smooth in and out:** `boostAmt` eases toward 1 at 8/s and back to 0 over `BOOST_FADE` = 0.6 s and speed = cruise + (boost − cruise) × boostAmt, so stopping never feels like a lag spike. The client's boost lights fade out at 2.5/s (in at 8/s).
  - While held it burns `0.055 × R` plankton-progress points per second, proportional to size (≈1.1/s for a new fish, 3.0/s at 60 scales, 6.7/s at 300, 10.9/s at 700): progress first, then whole scales. This can drop you a level, and you lose a towed torpedo if your scales fall below its value.
  - `BOOST_FLOOR` = 3: you can only boost while `scales + progress/cost > 3` (starting needs > 3.15, so a fish at the floor that eats a pellet doesn't stutter on and off); a boost stops by itself at 3 scales. A new fish (3 scales) has to eat a little first.
  - **Pellet trail (big fish only):** from `BOOST_TRAIL_LEVEL` = 5 (48+ scales) the burnt plankton is dropped **by distance** as **ordinary pellets** (same plankton look and size 7.5–9.5 as the others): one every `boostTrailGap(R)` = `clamp(4680 / R, 12, 120)` px swum, so **bigger fish drop more pellets** (gap ≈ 85 px at 60 scales, 38 px at 300, 24 px at 700): the number of pellets is **proportional to the fish's size R**, and since the burn is ∝ R too every pellet is worth the same (≈ 0.65 progress). Measured, 3 s of boost: 60 scales 13 pellets, 120 → 18, 300 → 32, 700 → 52, straight behind the tail (±1.5 px), barely drifting (12 px/s back), staying until eaten, so a boosting big fish leaves one continuous dotted line others can follow (their glows overlap). Each pellet holds all the mass burnt since the previous one, so the whole trail is worth exactly what was burnt; eating it adds that progress (a 20-scale fish eating a 300-scale fish's 3 s trail gained +1.5 scales). The booster can't re-eat its own trail for 2 s. Smaller fish just burn the mass (no trail).
  - The HUD shows a BOOST panel above the minimap and the bottom bar's reserve `clamp((mass − 3)/12, 0, 1)` (label "needs 3+ scales" when you can't). Bots use the same reserve value to decide when they can afford to boost.
  - Boost effects should look like real water, not neon:
    - **V-shaped Kelvin wake:** record the tail path every 0.03 s while boosting and keep 1.1 s of it. Draw two pale arms offset sideways by `0.35R + age × (70 + 0.6R)`, so the older a point is, the wider the V. Fade alpha and width with age, and use butt line caps (round caps show dots where segments overlap).
    - Add a soft band of churned water along the center line for 0.6 s.
    - **Cavitation bubbles:** a stream of small, varied bubbles kicked back off the tail.
    - **Motion-blur afterimages:** the last 4 body and tail silhouettes, sampled every 0.04 s, drawn faintly behind the fish.
    - **Body:** the tail beats 1.5× faster with a wider wag, and the body stretches slightly (×1.06 long, ×0.94 wide).
    - When boosting starts, a pale water ring and a bubble burst.
    - **Boost lights:** instead of a glow round the fish, a boosting fish **with 200+ scales** (`BOOST_LIGHTS_SCALES`) lights a row of running lights along its flank like the Leviathan's spots (`drawBoostLights`): 7 along the upper flank and 4 lower down (4 upper only for lite fish), following the body outline from head to tail, in the fish's hue (the Leviathan keeps hue + 160). A pulse runs head → tail (`sin(time·16 − i·0.9 + id)`), so the lights blink in sequence; each is a glow sprite (0.3–0.42 R, shrinking toward the tail) with a bright white-ish core, alpha `boostGlow × blink`, so they fade in and out with the boost.
    - The camera pulls back about 7%.
- **Fire:** right-click or Space.
- **Touch (phones / tablets; a real mouse or trackpad switches back to mouse controls):** a thumb stick and two buttons drawn on the canvas, size `r = clamp(min(W,H) × 0.11, 46, 80)` px.
  - **Left half = MOVE:** the stick is fixed in the bottom-left corner (it does not move with the thumb); direction from its centre to the thumb = heading, distance = throttle (0.25–1).
  - **BOOST button (bottom-right corner, radius r):** hold = boost; any touch on the right half that misses FIRE counts as BOOST. A ring around it shows the boost reserve (grey when it can't boost).
  - **FIRE button (radius 0.68 r, above BOOST: 1.95 r higher and 0.3 r toward the edge; the leaderboard shows 5 rows on touch screens under 520 px tall so they don't meet):** shown only while a torpedo is in tow (pops in), with the torpedo value. Tap = fire straight ahead; drag past 55% of r = aim (dashed aim line), release = fire that way; drag back within 35% and release = cancel. Works while BOOST is held (separate touches).
  - **Two hands / one hand:** a "📱 Controls" choice in the menu (touch screens only; saved as `spearfish_hands` in localStorage). **Two hands** is the layout above.
    - In **one hand** mode the stick appears wherever the thumb lands, anywhere on the screen. When idle it rests at the bottom centre, above the sound button.
    - Dragging past 1.3 r (`ONE_HAND_BOOST`, a dashed ring around the stick) = boost; the boost reserve is drawn round that ring.
    - There are no BOOST or FIRE buttons. A towed torpedo **fires by itself** (`autoAim`) once a fish is within `TORPEDO_RANGE − 60` and within 0.6 rad of your heading, and has stayed lined up for 0.15 s. It is aimed where that fish will be when the torpedo arrives, from the fish's velocity over its last two snapshots.
    - The tips say "drag past the ring to sprint" and "swim at a fish: your torpedo fires by itself".
  - The minimap moves to the top-left and the HUD bar to the top (above the sticks on a phone held upright); the sound and emote buttons move to the bottom centre / above the bar.
- Enter starts the game from the menu or the death screen. Releasing all keys on window blur stops dashing.

## AI bots (fill the room up to MAX_FISH)

- Starting sizes: 40% at 0–9, 28% at 10–24, 15% at 25–49, 7% at 50–110, and **10% giants at 160–340**.
- A dead bot respawns after 2–4.5 s, away from the player and from big fish. Respawn sizes: 55% at 0–8, 27% at 10–24, 13% at 25–60, and 5% giants at 150–280.
- Each bot gets a fun name, a skin color and its own aggression and reaction time.
- **Harmless bots (`HARMLESS_BOT_CHANCE = 0.15`, never bosses):** they only eat and run away (slow reactions, sight 300 px, no boosting). They never hunt or strike, and can't hurt anyone: a belly hit from one just bounces off like a clash, and they never hook a torpedo. Free food for new players.
- **Dumb bots: removed on 2026-12-17** (`DUMB_BOT_CHANCE` = 0; they were 20%: aggression 0.15–0.4, reaction 0.5–0.9 s, aim error 0.3–0.5, sight 360 px, easy prey). Only the harmless bots are left as easy prey.
- **Bosses (`BOSS_COUNT` = MAX_FISH / 100, 5 at 500 fish):** big bots of 400–800 scales (`BOSS_SCALES`), regrowing only 0.15 scales/s (`BOSS_REGEN`), slow to react (0.35–0.55 s), never genius, and they don't turn to guard their belly, so small fish can nibble them down; named Megalodon, Old Kraken, Abyss Lord, Behemoth, Goliath… They start on the ring around the whirlpool and patrol it (goal ring 1.7 × whirl radius when they drift outside 0.9–2.6×), slow and wide-turning but with a huge spear reach; a dead boss spills a feast and is replaced at the next free respawn. Collision search is done by the bigger fish of each pair with its own reach (`R × (2·SNOUT + 1.5)`), so bosses don't make every small fish search far.
- **Genius bots (`GENIUS_BOT_CHANCE = 0.05`, rolled at each spawn):** lethal hunters that go for the player first (×4 target priority). Aggression 1.6–2.0, reaction 0.04–0.07 s, perfect aim, sight 1100 px. They lead their target (intercept point = belly + velocity × min(0.7, distance/own speed)), boost in from 520 px, and hunt from up to 1100 px. Against the player they circle to the belly even when it isn't exposed, and only back off when actually inside the player's spear reach and line (then slip sideways), retreating just 0.3–0.5 s after a strike. In 1v1 tests vs an alert evasive fish a third its size, a genius killed 12/12 in about 2.5 s (normal bots: 10/12 in 3.5 s, dumb bots: 0/12).

Each bot re-plans every 0.12–0.26 s, taking the first behavior that applies:

1. Dodge an incoming torpedo by moving sideways off its path.
2. Fire if an enemy is lined up in front within range.
3. Flee from bigger fish whose spear points at it, and from fish aiming a towed torpedo at it.
4. After a belly strike on a bigger fish, retreat for 1.2–2 s.
5. A big fish turns to face a small fish that is lining up on its belly.
6. With a torpedo in tow, steer to lead the most valuable target in range.
7. A small fish dashes into the exposed belly of a bigger fish that is not facing it.
8. A big fish hunts smaller fish by aiming at their belly.
9. Go to an idle torpedo it can tow.
10. Forage: scale orbs first, then rich plankton, then plankton.
11. Wander, with a pull toward the whirlpool.

Steering always looks ahead to avoid rocks and is pushed away from the arena walls.

## UI & game feel

- **Menu:**
  - The live ocean plays behind it, with the camera following a leader.
  - Title panel with the title "Spearfish.io" and the subtitle "Scale & Torpedo".
  - Name input (saved to localStorage inside try/catch), 8 skin-color swatches, 4 body-style chips (Normal / Marlin / Swordfish / Leviathan), a big PLAY button, and short tips.
- **HUD, drawn on canvas:**
  - Top-right: leaderboard of the top 8 (top 5 on narrow screens), with the player's rank on an extra row if they're outside the list.
  - Bottom-center panel:
    - "LEVEL L · STYLE" and scale count.
    - Progress bar to the next scale, and "Level L+1 at N scales" with a bar toward it.
    - Boost line and reserve bar.
    - Torpedo indicator, either "TORPEDO 18 · RMB / SPACE" or "No torpedo · tow one ≤ N".
  - Bottom-right: minimap (radar) with bounds, the whirlpool, **every fish as a dot**, the top 5 fish (gold circles), the player arrow and the view rectangle; no rocks, torpedoes or food.
    - Dot colour is relative to you: red = bigger (danger), green = smaller (prey), pale = about your size (within ±5 size buckets). Bigger fish get bigger dots.
    - The server's `lb.mm` (built once per room) carries `f`, the top-5 positions (twice a second), and `a` (once a second; the client keeps the last one): base64 bytes from `radarBytes`, 3 per fish (x and y on a 256 grid, size bucket `round(log2(scales+1)×18)`), about 2 KB for 500 fish.
  - Top-left: nothing (the kill feed was removed).
- **No level of detail for fish:** every fish on screen is drawn in full detail (scales, sheen, wake, afterimages) with its name tag. The server does the simulation, so the client only draws what it sees.
- **Name labels** above each fish showing name and scales, colored by threat to the player: red for bigger, green for smaller, yellow for equal.
- **Juice:**
  - Floating damage numbers.
  - Hit-stop of 70–120 ms and camera shake on belly strikes, torpedo hits and kills.
  - Bubble trails, plus extra glow while dashing.
  - Additive-blended particles, capped at about 1500.
- **Camera:** smooth follow, zooming out as you grow: `zoom = base / (1 + (R − 12) × 0.012)`, where `base = clamp(min(w, h)/820, 0.55, 1.35)`.
- **Spawn:** the player starts with **3 scales** (eat a little to reach 5 and tow the smallest torpedo) and 2 s of spawn protection.
- **Tips for new players:** short hints in a pill at the top (on touch: above the middle). Each is shown once per device (`localStorage spearfish_tips`), 5 s each, 1.5 s apart:
  - eat the glowing food
  - hold to boost (once you can)
  - stab the ORANGE BELLY (after 12 s)
  - red names are bigger, green are prey (after 22 s)
  - tow a torpedo with a green ring (5+ scales)
  - how to fire (while towing)
  - cyan diamonds are other players
- **Death screen:**
  - Appears about 1.3 s after death, while the camera follows the killer.
  - Title: "YOU WERE SPEARED" or "YOU WERE TORPEDOED", plus the killer's name.
  - **Why you died.** The server sends `why` with `died`: where the killer came from relative to your heading (front < 0.9 rad < side < 2.2 rad < behind), its scales and yours, whether you were boosting, and the torpedo's value.
    - The screen says e.g. "Old Kraken speared your belly from behind · 240 scales, 12× your size", or "X stabbed your belly and took your last scales · smaller than you".
    - Below that, one tip that fits the case: check the radar behind you, keep your belly away from red names, dodge a torpedo's line, or point your spear at smaller nibblers.
  - Stats: Peak Scales, Fish Eliminated, Scales Extracted.
  - Buttons: PLAY AGAIN and "Change name / skin".

## Pitfalls to avoid (found while building this)

- **The picture must never stop.**
  - The frame loop schedules the next frame first and catches errors: a bad frame is skipped, not the game.
  - Sound runs in its own try/catch. A NaN speed used to throw in `AudioParam.setTargetAtTime` every frame, before anything was drawn: a frozen screen.
  - Once a second a health check resets a non-finite camera, player position or speed.
  - It also rebuilds every pre-rendered sprite (atlas pages, per-fish bodies, rocks, dot grid) when the browser has dropped the GPU canvases (`isContextLost`, `contextlost` / `contextrestored`).
  - Per-fish body sprites are capped at about 1024 px wide (video memory).
  - The last problem shows in the F overlay ("⚠ …").
- **Clamp `dt` to [0, 1/30].** requestAnimationFrame timestamps can be earlier than the `performance.now()` taken in the constructor. A negative dt runs physics backwards, values blow up to Infinity, and the spatial-hash loop hangs the page.
- `SpatialHash.query` must return at once on non-finite input. Reset any fish whose position becomes non-finite.
- Giants are huge, so the grid queries for torpedo hooking and torpedo hits need large radii (`t.r + 320` and `t.r + 420`). Otherwise giants can never tow torpedoes or be hit by them.
- **Never keep a dead fish reachable** (heap leak). Items remember who dropped them by `fish.uid` (a number that is never reused), not by the Fish object: an uneaten pellet used to keep its dead dropper, its bot and everything they referenced alive. Bots drop `fleeFrom` when the flee ends. Check with a long `--expose-gc` sim counting dead fish still reachable (should stay ~0-5).
- **Keep the simulation monomorphic and garbage-free** (2026-12-17: 150-player sim 8.2 -> 4.4 ms/tick, garbage 1.5 MB -> 0.37 MB per tick).
  - Declare every field of `Fish`, `BotController` and `Plankton` in its constructor, in one fixed order, even fields only the world or the server set later (`_dt`, `simT`, `client`, `bounty`, `mark`...). Fish had 29 hidden classes, which made every fish property read megamorphic. Check: count the distinct `Object.keys` orders over all fish (should be 1).
  - Never store `undefined`/`null` in a field that otherwise holds a number (e.g. `simT` starts at -1, not undefined).
  - Use `hyp(x, y)` instead of `Math.hypot` (not inlined; allocates a heap number per call).
  - Reused arrays: `arr.length = 0` frees the array's storage in V8, so `length = 0` + `push` allocates again on every reuse. `SpatialHash.query` writes by index and sets the length once.
- Reuse spatial-hash cell arrays: a fish grid with cell size 256 and an item grid with cell size 128, both rebuilt every frame.

## Promo filming (dev only)

- `DEMO=1` on the server turns on a "demo director": the client may send `{t:'demo', op}` to set up a scene. Ops:
  - `me` {n, god}: set my scales; `god` means nothing can hurt me.
  - `clear` {r}: remove the bots near me.
  - `spawn` {n, lo, hi, dist, step, arc, off, face, th, boss, name}: place bots on an arc ahead of me. By default each bot's belly faces me, and it holds its heading at throttle `th`.
  - `release`: let the held bots move again.
  - `torp` {v}: give me a towed torpedo.
  - `food` {n, dist, step, rich}: lay food in front of me.
- `DEMO=1` also turns off food rain, so it cannot interrupt a scene.
- `SLOW=k` (only together with `DEMO=1`) runs the simulation k times slower.
- The filming page slows its own clock by the same factor and grabs exactly 30 frames per second of game time. The result is frame-perfect 1080×1920 video, even though the machine cannot record 1080p in real time.
- `?promo` on the page hides the HUD and DOM buttons (banners and name tags stay) and keeps the render quality fixed (no automatic quality drop).
- **Never set `DEMO`, `SLOW` or `PAYMENT_TEST` on a public server.**

## Done when

- The page opens straight into the live menu, and PLAY starts within one click.
- There are no console errors over 90 s of play.
- Bots visibly eat, fight with belly strikes, tow and fire torpedoes, die and respawn.
- On screen there is a mix of tiny fish and giants, and the leaderboard changes over time.
- When testing headlessly:
  - Step `game.update(1/60)` synchronously, because the rAF loop is extremely slow in headless Chrome.
  - Capture frames with `canvas.toDataURL()`, because Chrome's `--screenshot` flag returns a blank canvas.
