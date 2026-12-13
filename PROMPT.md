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
- **Client → server (JSON):** `join {name, hue, style}`, `in {a, th, d, f, aim, hw, hh}` (~30 Hz: heading, throttle, boost, fire edge, torpedo aim, view half-size in world units), `view {hw, hh}` (menu / dead), `ping`. The server validates and clamps everything; names are sanitized (max 16 chars) and messages are rate limited (120/s, 2 KB max).
- **Server → client:** binary snapshot (little endian: server time, own fish id, camera centre, own scales/progress/towed value; fish in view 16 B each: id, x·4, y·4, angle, R·32, scales, hue, style, flags dashing/i-frames/human, flash; torpedoes in view 11 B; items as a per-client delta: adds 12 B, moves > 3 px 8 B, removals 4 B). JSON: `welcome` (room, whirlpool, rocks with seeds), `joined`, `names` (fish names the client hasn't seen), `ev` (visual/audio events in view or addressed to the player: kill, strike, clash, bump, boom, fire, hook, lvl, gain, ate, …), `lb` (top 10, own rank, minimap dots, 2 Hz), `kf` (kill feed), `died` (death screen stats), `pong`.
- **Interest management:** a client only receives fish within its view + 4R, torpedoes within view + 200 px, items within view + 60 px, and events within view + 400 px. Measured: ~5–8 KB/s per player; 40 players in one room cost ~3.5 ms per tick to encode on top of ~5.5 ms simulation.
- **Smoothness:** the client renders everything 100 ms (`INTERP`) in the past, and holds `ev` events and `died` back by the same 100 ms (a fish missing from a snapshot stays until the picture reaches that moment), so a kill shows exactly when the spear tip reaches the belly on screen; interpolating between snapshots (angles via shortest arc, ≤ 50% extrapolation when a snapshot is late); item positions ease toward their latest server position. Swim beat, boost glow, wakes, afterimages, bubble trails and torpedo exhaust are derived on the client from the interpolated motion. Coral rocks are drawn from a seeded RNG so every client sees the same rocks.
- **Menu / death:** before joining, the camera follows one of the room's biggest fish (attract mode). After dying, the camera follows the killer, and the death screen shows peak scales, kills and scales extracted. Disconnects show a banner and reconnect automatically with backoff.

## World

- Arena: square, side `round(√MAX_FISH × 1342)` px, capped at 32000 (500 fish → **30000 × 30000**, 350 → 25100; `AREA_K = side²/6400²`, ≈ 22 at 500 fish), with a red glowing border and a darkened area outside it. Food (`1800 × AREA_K`), rocks and torpedoes are fixed at `TORPEDO_TARGET` = 100 on the whole map (was ≈ 460, cut to lighten the server); a missing idle torpedo is refilled after ~`TORPEDO_REFILL` (8 s) on average, so the count settles near the target (~440 with 500 fish); dropped-food caps scale with `MAX_FISH / 80`.
- **Room cap:** at most **500 fish** (`MAX_FISH`) per arena, players included, like slither.io. Bots fill the free slots; a dead bot respawns only when a slot is free.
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
  - Show a small glow pop on each bite, plus an aggregated floating "+N Scales" text for the player.
- **Size:** `R = 12 + 3.2 × (scales + progress/cost)^0.62`, with no cap. That gives R≈12 at 0 scales, ≈48 at 50, ≈122 at 300, and 160+ at 500. The drawn size lerps smoothly toward the target, both when growing and shrinking.
- **Scale orbs:** scales knocked off a fish burst out as collectible **fish scales** in that fish's color, worth +1 each.
  - Each one is drawn as a real cycloid scale from a cached sprite: a rounded free edge, growth-ring arcs, radial ridges, an iridescent gradient, a highlight and a white rim.
  - **Spill like slither.io:** dropped scales burst outward fast (`120–340 + 2.2R` px/s), so a bigger fish spills wider.
    - From a belly strike, they spray out of the wounded side, in a cone around the belly normal.
    - From a torpedo hit, they spray along the torpedo's direction.
    - On death, they are scattered along the whole body length.
    - Up to 160 orbs (one per scale) before values are merged, so the number of orbs you see matches the loss.
    - **Every spill also throws out plankton in the fish's color**, proportional to the loss: 1 pellet per scale lost on a belly strike or torpedo hit (the spill always matches the loss), and `max(4, 1.5×lost + progress/2)` pellets on death (cap 160). This makes a big fish's death look like a feast. Spilled pellets follow the same delays as spilled scales: nobody can eat them for 0.55 s, and the fish that lost them can't for 2 s.
    - Nobody can eat a scale for its first 0.55 s, and the fish that lost it can't re-eat it for 2 s. In testing, 11 of 15 spilled scales were still there for other fish after 3 s. Before this, the attacker and the big fish's huge magnet swallowed them all within 1.5 s.
  - Scales tumble slowly and flip like sequins (vertical scale `0.22 + 0.78×|cos(3.2t)|`), with a white glint when facing the viewer. If there are more than 90, spread the value across 90 orbs.
  - Orbs fly outward, slow down, and can't be eaten for their first 0.35 s.
  - They fade out after 40 s.
- **No soft cap:** there is no scale decay; size is limited only by what you can eat and keep.

## Fish, levels & styles

- **Levels are unlimited** and come from the score: `level = 1 + floor(sqrt(scales / 3))`, so level L starts at `3 × (L−1)²` scales (L2: 3 · L3: 12 · L5: 48 · L10: 243 · L20: 1083). Each level has its own colour `hsl((190 + 23L) mod 360)` in the HUD and leaderboard.
- **Species are cosmetic, like slither.io skins (21 total):** Normal (the common fish), Marlin, Swordfish, Leviathan, Tuna (yellow finlets), Tiger (slanted stripes), Lionfish (spine fans), Koi (patches + veil tail), Angler (glowing lure), Clownfish (white bands), Shark (tall dorsal fin, gill slits), Puffer (spines all round), Betta (huge flowing fins), Mackerel (wavy back lines), Piranha (red belly, teeth), Volt Eel (glowing zigzag + sparks), Ghost (see-through body, skeleton), Parrotfish (colour blocks), Dragon (oriental: whiskers + golden crest), Butterfly (eye bar + false eye-spot), Arowana (Amazon "cá rồng": big shiny scales, chin barbels, long rear fins). Colours follow the chosen skin hue. The player picks one in the menu from a grid of cards with live swimming previews (7 columns, 5 on phones; choice saved in localStorage). **Rare species are scarce among bots:** each of the 20 non-Normal species is worn by at most `RARE_PER_SPECIES` (3) living bots, and every other bot is a Normal fish; a respawning bot takes a still-free rare species with chance RARE_BOT_CHANCE (0.4). When a player joins with a rare species, every bot wearing it turns Normal, so the player is the only one with that species (bots never copy it). A fish keeps its species for life; every species has the same body/hitbox and the same stats.
- **Stats change smoothly with size** instead of per tier: snout length `2.75R` for everyone; cruise speed `165 px/s`; turn rate `clamp(7.2 / (1 + (R−12)×0.011), 2.4, 7.2)` rad/s; knockback `1 + clamp((R−12)/120, 0, 1) × 0.6`.

- **Pace:** unhurried, like slither.io. Speeds are in px/s, and velocity eases toward the target at a rate of 3.2/s. Knockback impulses: about 250 for a body hit, 520 for a clash, a 170 escape push after a belly nibble (the nibbler is pushed back 70), and a 320 push from a torpedo hit.
- **Big is heavy.** Turn rate × 0.9 while boosting. Cruise speed × `swimSizeK(R)`: rises `1 + (R−12)×0.008` up to R = 48 (×1.29), then falls `1.288 − (R−48)×0.004`, floor ×0.8 (R=90 ×1.12, R=132 ×0.95, R ≥ 170 ×0.8). Boost is a flat ×2.5 of `BASE_SPEED` for everyone. Human players get `HUMAN_SPEED_K` = ×1.08 on all their speed (cruise and boost), so they are slightly faster than bots. Small and mid fish are the fastest cruisers and escape with agility; giants win with reach, but can no longer out-boost small fish.
- Every fish has:
  - A swimming tail wag and fluttering pectoral fins.
  - A body texture of overlapping scale arcs (free edge toward the tail, with a dark line plus a light offset line; skipped when the fish is tiny on screen), and an iridescent sheen band sweeping along the body.
  - Eyes on both sides and a white spear snout.
  - A **pulsing orange-red belly patch**, which turns pale while the fish has i-frames.
  - Flicker while it has i-frames, and a white flash when hit.
- Levelling up shows a "LEVEL UP!" banner with the new level and a burst of particles for the player; dropping a level shows a small floating "Level N".

## Combat: spear vs. belly

Compute hitboxes in world space every frame from position, angle and current R. Local coordinates, with +x pointing forward:

| Part | Local geometry |
|---|---|
| Spear | Base `(1.1R, 0)` to tip `(snout×R, 0)`. Only the **sharp point** (last 12% of the spear) can wound a belly; the front 55% (mid point to tip) knocks back on armored body. |
| **Belly weakspot** | The drawn belly patch: ellipse at `(0, +0.32R)`, radii `0.42R × 0.24R` (+10% leniency), on one side of the body. Only counts when the spear points **into the belly side** (dot(spear dir, belly normal) < −0.25): a stab through the back, head or tail never wounds, and a spear tip is never allowed to sink into a body (it is pushed back out). |
| Armored body | Circles `(0.75, 0, 0.55)`, `(0, 0, 0.72)`, `(−0.8, 0, 0.5)`, `(−1.35, 0, 0.32)`, in units of R |
| Mouth | `(1.0R, 0)` |

For each nearby pair, found with a spatial hash, check both directions:

1. **A's spear hits B's belly.** Skip this check if B has i-frames. A gets a 0.5 s attack cooldown (0.35 s after a nibble).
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
- **Boost:** **hold the left mouse button** (slither.io-style) or Shift for **×2.5 speed**, the same speed for every fish whatever its size or species (`boostSizeK` = 1, ≈412 px/s). There is **no time limit**: boosting only burns your own mass.
  - **No stamina:** you can hold boost as long as you have mass above the floor. The snapshot header still has a stamina byte (always 127) so the layout doesn't change.
  - **Smooth in and out:** `boostAmt` eases toward 1 at 8/s and back to 0 over `BOOST_FADE` = 0.6 s and speed = cruise + (boost − cruise) × boostAmt, so stopping never feels like a lag spike. The client's boost glow fades out at 2.5/s (in at 8/s).
  - While held it burns `3 + R×0.06` plankton-progress points per second (≈4.2/s small, ≈10.9/s at 300 scales; 1.5× the old rate so holding it all the time costs real mass): progress first, then whole scales. This can drop you a level, and you lose a towed torpedo if your scales fall below its value.
  - `BOOST_FLOOR` = 3: you can only boost while `scales + progress/cost > 3` (starting needs > 3.15, so a fish at the floor that eats a pellet doesn't stutter on and off); a boost stops by itself at 3 scales. A new fish (3 scales) has to eat a little first.
  - All of the burnt plankton trickles out behind the tail as ordinary small pellets in the fish's color (value 2 each, ≈1–2 per second), which other fish can chase and eat. The booster can't re-eat its own trail for 2 s.
  - The HUD shows a BOOST panel above the minimap (status + "−X plankton/s" + current scale progress) and the bottom bar's reserve `clamp((mass − 3)/12, 0, 1)` (label "needs 3+ scales" when you can't). Bots use the same reserve value to decide when they can afford to boost.
  - Boost effects should look like real water, not neon:
    - **V-shaped Kelvin wake:** record the tail path every 0.03 s while boosting and keep 1.1 s of it. Draw two pale arms offset sideways by `0.35R + age × (70 + 0.6R)`, so the older a point is, the wider the V. Fade alpha and width with age, and use butt line caps (round caps show dots where segments overlap).
    - Add a soft band of churned water along the center line for 0.6 s.
    - **Cavitation bubbles:** a stream of small, varied bubbles kicked back off the tail.
    - **Motion-blur afterimages:** the last 4 body and tail silhouettes, sampled every 0.04 s, drawn faintly behind the fish.
    - **Body:** the tail beats 1.5× faster with a wider wag, and the body stretches slightly (×1.06 long, ×0.94 wide).
    - When boosting starts, a pale water ring and a bubble burst.
    - **Boost aura:** every fish glows like the Leviathan while boosting: a big soft glow sprite in its own hue (5.6R × 3.8R, additive), alpha `boostGlow × (0.42 ± 0.08 flicker)`, so it fades in and out with the boost.
    - The camera pulls back about 7%.
- **Fire:** right-click or Space.
- **Touch (phones / tablets; a real mouse or trackpad switches back to mouse controls):** a thumb stick and two buttons drawn on the canvas, size `r = clamp(min(W,H) × 0.11, 46, 80)` px.
  - **Left half = MOVE:** the stick is fixed in the bottom-left corner (it does not move with the thumb); direction from its centre to the thumb = heading, distance = throttle (0.25–1).
  - **BOOST button (bottom-right corner, radius r):** hold = boost; any touch on the right half that misses FIRE counts as BOOST. A ring around it shows the boost reserve (grey when it can't boost).
  - **FIRE button (radius 0.68 r, above BOOST: 1.95 r higher and 0.3 r toward the edge; the leaderboard shows 5 rows on touch screens under 520 px tall so they don't meet):** shown only while a torpedo is in tow (pops in), with the torpedo value. Tap = fire straight ahead; drag past 55% of r = aim (dashed aim line), release = fire that way; drag back within 35% and release = cancel. Works while BOOST is held (separate touches).
  - The minimap moves to the top-left and the HUD bar to the top (above the sticks on a phone held upright); the sound and emote buttons move to the bottom centre / above the bar.
- Enter starts the game from the menu or the death screen. Releasing all keys on window blur stops dashing.

## AI bots (fill the room up to MAX_FISH)

- Starting sizes: 40% at 0–9, 28% at 10–24, 15% at 25–49, 7% at 50–110, and **10% giants at 160–340**.
- A dead bot respawns after 2–4.5 s, away from the player and from big fish. Respawn sizes: 55% at 0–8, 27% at 10–24, 13% at 25–60, and 5% giants at 150–280.
- Each bot gets a fun name, a skin color and its own aggression and reaction time.
- **Harmless bots (`HARMLESS_BOT_CHANCE = 0.15`, never bosses):** they only eat and run away (slow reactions, sight 300 px, no boosting). They never hunt or strike, and can't hurt anyone: a belly hit from one just bounces off like a clash, and they never hook a torpedo. Free food for new players.
- **Dumb bots (`DUMB_BOT_CHANCE = 0.2`, rolled at each spawn):** easy prey for the player. Aggression 0.15–0.4, reaction 0.5–0.9 s, aim error 0.3–0.5, sight 360 px instead of 760. They never dodge torpedoes, never turn to guard their belly and never boost to flee. In a 3-min sim they died about 1.4× as often and killed about 4× less than normal bots.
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
  - Bottom-right: minimap with bounds, the whirlpool, the top 5 fish, the player arrow and the view rectangle; no rocks, torpedoes or food (the server's `lb.mm` carries only the top-5 fish positions).
  - Top-left: nothing (the kill feed was removed).
- **Name labels** above each fish showing name and scales, colored by threat to the player: red for bigger, green for smaller, yellow for equal.
- **Juice:**
  - Floating damage numbers.
  - Hit-stop of 70–120 ms and camera shake on belly strikes, torpedo hits and kills.
  - Bubble trails, plus extra glow while dashing.
  - Additive-blended particles, capped at about 1500.
- **Camera:** smooth follow, zooming out as you grow: `zoom = base / (1 + (R − 12) × 0.012)`, where `base = clamp(min(w, h)/820, 0.55, 1.35)`.
- **Spawn:** the player starts with **3 scales** (eat a little to reach 5 and tow the smallest torpedo) and 2 s of spawn protection.
- **Death screen:**
  - Appears about 1.3 s after death, while the camera follows the killer.
  - Title: "YOU WERE SPEARED" or "YOU WERE TORPEDOED", plus the killer's name.
  - Stats: Peak Scales, Fish Eliminated, Scales Extracted.
  - Buttons: PLAY AGAIN and "Change name / skin".

## Pitfalls to avoid (found while building this)

- **Clamp `dt` to [0, 1/30].** requestAnimationFrame timestamps can be earlier than the `performance.now()` taken in the constructor. A negative dt runs physics backwards, values blow up to Infinity, and the spatial-hash loop hangs the page.
- `SpatialHash.query` must return at once on non-finite input. Reset any fish whose position becomes non-finite.
- Giants are huge, so the grid queries for torpedo hooking and torpedo hits need large radii (`t.r + 320` and `t.r + 420`). Otherwise giants can never tow torpedoes or be hit by them.
- Reuse spatial-hash cell arrays: a fish grid with cell size 256 and an item grid with cell size 128, both rebuilt every frame.

## Done when

- The page opens straight into the live menu, and PLAY starts within one click.
- There are no console errors over 90 s of play.
- Bots visibly eat, fight with belly strikes, tow and fire torpedoes, die and respawn.
- On screen there is a mix of tiny fish and giants, and the leaderboard changes over time.
- When testing headlessly:
  - Step `game.update(1/60)` synchronously, because the rAF loop is extremely slow in headless Chrome.
  - Capture frames with `canvas.toDataURL()`, because Chrome's `--screenshot` flag returns a blank canvas.
