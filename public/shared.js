// Jabfish.io shared code: config, simulation (World/Fish/BotController/Torpedo) and the network protocol.
// Runs on the server (authoritative simulation) and in the browser (constants, sizes, protocol). No DOM here.
export const ITEM_ID = { n: 0 };
let FISH_UID = 0;   // never reused (unlike fish ids, which wrap at 65000): items remember who dropped them by this

/* =====================================================================
   Utilities
   ===================================================================== */
export const TAU = Math.PI * 2;
export const rand = (a, b) => a + Math.random() * (b - a);
export const randi = (a, b) => Math.floor(rand(a, b + 1));
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
// length of (x, y): Math.hypot is not inlined by V8, so each call was a slow builtin call plus a new heap number (a fifth of all
// the simulation's garbage). Same result for game-sized numbers.
export const hyp = (x, y) => Math.sqrt(x * x + y * y);
export const lerp = (a, b, t) => a + (b - a) * t;
export const pick = arr => arr[Math.floor(Math.random() * arr.length)];
export function angDiff(a, b) { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; }
export function dist2(ax, ay, bx, by) { const dx = ax - bx, dy = ay - by; return dx * dx + dy * dy; }
export function segPointDist2(ax, ay, bx, by, px, py) {
  const abx = bx - ax, aby = by - ay;
  const t = clamp(((px - ax) * abx + (py - ay) * aby) / (abx * abx + aby * aby || 1), 0, 1);
  return dist2(ax + abx * t, ay + aby * t, px, py);
}
export function segSegDist2(a, b, c, d) {
  const cross = (ox, oy, px, py, qx, qy) => (px - ox) * (qy - oy) - (py - oy) * (qx - ox);
  const d1 = cross(c.x, c.y, d.x, d.y, a.x, a.y), d2 = cross(c.x, c.y, d.x, d.y, b.x, b.y);
  const d3 = cross(a.x, a.y, b.x, b.y, c.x, c.y), d4 = cross(a.x, a.y, b.x, b.y, d.x, d.y);
  if (((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0))) return 0;
  return Math.min(
    segPointDist2(c.x, c.y, d.x, d.y, a.x, a.y), segPointDist2(c.x, c.y, d.x, d.y, b.x, b.y),
    segPointDist2(a.x, a.y, b.x, b.y, c.x, c.y), segPointDist2(a.x, a.y, b.x, b.y, d.x, d.y));
}

/* =====================================================================
   Config
   ===================================================================== */
// Room capacity like slither.io: at most MAX_FISH fish (players + bots) in one arena.
// Bots fill every free slot and a dead bot is replaced, but the room never goes above the cap.
export const MAX_FISH = 480;
// The arena grows with the room size (~1.8M px² per fish): 80 fish -> 12000², 350 -> 25100², 500 -> 30000².
// Food, rocks and torpedoes scale with the area. Max ~32000 so positions fit the u16 wire format.
const WORLD_SIDE = Math.min(32000, Math.round(Math.sqrt(MAX_FISH) * 1342 / 100) * 100);
export const WORLD = { w: WORLD_SIDE, h: WORLD_SIDE };
export const AREA_K = (WORLD_SIDE * WORLD_SIDE) / (6400 * 6400);   // how much bigger than the original arena (500 fish: ~22x)
export const FISH_K = MAX_FISH / 80;                     // room size vs the old 80-fish room (caps on dropped food scale with it)
export const FEED_MIN_SCALES = 80;                      // bot-vs-bot kills reach the kill feed only when the victim had this many scales
export const SCALE_PER = 10;              // plankton progress needed for +1 scale (at 0 scales)
export const NIBBLE_CD = 0.35, NIBBLE_IFRAMES = 0.3;           // a nibble can repeat every ~0.35 s while the small fish stays on the belly
// knock drift: fish-vs-fish knocks (and torpedo / nibble pushes) go into a separate drift velocity (kvx, kvy) on top of
// the swim velocity, fading at KNOCK_DECAY /s. Before, a knock was added to the swim velocity, where the fish's own
// thrust ate it in ~0.1-0.2 s (sideways at 10/s): it jolted and swam on, like hitting a rubber wall. Now it glides
// back through the water (~impulse / KNOCK_DECAY px: 240 -> ~70 px) while still swimming and steering normally.
export const KNOCK_DECAY = 3.4;
export const PUSH_MAX = 260;                             // px/s: see World.separate (push budget)
export const NIBBLE_PCT = 0.12;                         // belly nibble on a bigger fish removes max(attacker scales, 12% of victim)
// Boost (slither-style): no time limit, it costs your own mass while held; below BOOST_FLOOR scales you can't boost.
export const BOOST_FLOOR = 3;
export const BOOST_MULT = 2.45;                         // boost speed multiplier (2.5 until 2026-12-16: too fast; 2.25 until 2026-12-19: a bit slow)
export const HUMAN_SPEED_K = 1.12;                     // human players swim (and boost) 12% faster than bots
// Boost stamina (cheetah vs deer): boosting costs mass (slither.io) AND drains a stamina bar (evowars / starve.io style).
// A big fish sprints faster but tires sooner; a small fish that survives the burst gets away.
// Full bar lasts boostTime(R): R=18 8.0 s · R=50 6.7 s · R=137 4.9 s · R=231 4.3 s (min 4 s).
// It refills from empty in BOOST_REGEN s, starting BOOST_REGEN_DELAY s after you let go; once run dry it must
// refill to BOOST_RESTART before boosting again (no stutter-boosting on an empty bar).
// NOW OFF: boost has no time limit again (only the mass cost). Set a finite boostTime (e.g. R => 4 + 4 * Math.exp(-Math.max(0, R - 18) / 80))
// to bring the stamina bar back; the HUD alerts ("OUT OF BREATH!", "BOOST READY") still work then.
export const boostTime = () => Infinity;
export const BOOST_REGEN = 5, BOOST_REGEN_DELAY = 0.6, BOOST_RESTART = 0.3;
export const BOOST_FADE = 0.6;                         // s: boost speed fades out over this long after release / running out
// Boost has no time limit: it burns plankton-progress (then whole scales) while held, so holding it all the
// time costs real mass. Since 2026-12-19 the cost is set in SCALES per second and grows with size: the bigger, the faster
// you lose scales (10 scales: 0.2/s · 60: 0.45/s · 100: 0.65/s · 300: 1.65/s · 700: 3.65/s). Before it was R x 0.055
// progress points/s, and as each scale costs more points on a big fish, giants lost FEWER scales (700 scales: 0.024/s, 10: 0.11/s).
export const boostScaleRate = scales => 0.15 + 0.005 * Math.max(0, scales);   // scales lost per second while boosting
export const boostBurn = (R, scales) => boostScaleRate(scales) * scaleCost(scales);   // the same, in plankton-progress points/s
// Boosting, a big fish is FASTER (up to x1.3; x1.15 until 2026-12-19, when a big fish's boost felt sluggish: it barely beat its own
// faster cruise): BASE_SPEED x BOOST_MULT x boostSizeK: R=18 355 px/s · R=50 385 · R=137 434 · R=231 452
// (x HUMAN_SPEED_K for players) - but only while its (shorter) stamina lasts.
export const boostSizeK = R => 1 + 0.3 * (1 - Math.exp(-Math.max(0, R - 18) / 90));
// Normal swimming also gets faster with size, so a big fish out-swims a small one even without boost
// (before, tier speeds fell with size and a 300-scale fish cruised slower than a 15-scale one).
// R=14 (minnow): x1.02 · R=48: x1.29 · R=132 (300 scales): x1.96 · capped at x2.5
// Big fish are heavy: cruise speed rises while small (to R=48) and then falls, so giants are slower than
// small fish (who escape with agility) but win with reach. R=14: x1.02 · R=48: x1.29 · R=90: x1.12 · R=132: x0.95 · R>=170: x0.8
// Small fish are a little quicker AND turn a little faster than big ones (big fish win with reach, not speed).
// Normal swimming: big fish are FASTER in a straight line, like real fish (2026-12-17; before, they were up to 15% slower
// and felt sluggish, all the more as the camera zooms out with size). Small fish keep the edge where real small fish
// have it: turning (turnRate: giants swing wide) and boosting (boost speed is unchanged, nearly the same for all sizes).
// R=18 x1.0 (145 px/s) · R=50 x1.07 · R=137 x1.18 · R=231 x1.23 · max x1.25
export const swimSizeK = R => 1 + 0.25 * (1 - Math.exp(-Math.max(0, R - 18) / 90));
// progress needed for +1 scale: grows faster than linear, so the bigger you are the more plankton each scale takes
//   0 scales: 10 · 50: 24 · 100: 42 · 200: 88 · 300: 148 · 500: 309
export const scaleCost = s => Math.round(SCALE_PER * (1 + s / 40 + (s / 120) ** 2));
// slither-style food: fewer, chunkier pellets (half the count, double the value = same food overall, far fewer draws)
// Natural plankton grows in slither.io-style clumps of 2-5 big pellets touching each other. Each pellet is worth
// PLANKTON_K (3) of the old ones and there are 3x fewer, so the food in the sea is unchanged but the server
// simulates / sends ~3x fewer items and the browser draws fewer.
export const PLANKTON_K = 3;
export const PLANKTON_TARGET = Math.round(1800 * AREA_K / PLANKTON_K);   // ~13,200 at 500 fish (was ~39,500)
// chance a spawn is one gold pellet (else a clump of ~5): keeps ~504 gold pellets in the whirlpool, as before
const RICH_N = 0.28 * 1800;
export const RICH_CHANCE = RICH_N / (RICH_N + (PLANKTON_TARGET - RICH_N) / 3.5);
export const FOOD_MULT = 2;                              // value multiplier per pellet vs the original 1/2/3
export const JACKPOT_PIECES = 150;                        // a death bursts one scale orb per scale, up to this many (values merge above)
export const DROP_PIECES = 24;                           // max pellets / scale orbs per spill (was 48); values merge above this
// Food dropped by boosting / spills dissolves over time; without this it piled up (3.9k -> 10k+ items in 5 min) and the game lagged
// px between trail pellets = 9360 / R: the number of pellets dropped is proportional to the fish's size R
// (halved 2026-12-15, was 4680 / R in 12-120 px: each pellet now holds twice the mass, so the total value is unchanged,
// but half the items for the server, the network and the client to draw)
// Since 2026-12-19 a trail pellet is an ordinary plankton pellet (same value, colour and size as natural ones, picked the same
// way), whatever mass was burnt to lay it; the boost cost and the number of pellets are unchanged. Any fish can eat it, the
// booster included. (Until then a pellet held 1.6x the mass burnt since the previous one, in the booster's colour, and the
// booster could never eat its own trail.) The plankton refill aims at a total food value, so extra trail food means less spawns.
export const boostTrailGap = R => clamp(9360 / R, 24, 240);
export const BOOST_LIGHTS_SCALES = 200;                   // boost lights along the body (client look) only from this many scales
export const BOOST_TRAIL_LEVEL = 5;                       // only fish from this level (48+ scales) leave a pellet trail; smaller ones just burn it
// Food never dissolves: a pellet or scale only goes away when a fish eats it. The sea keeps a steady amount of food:
// new plankton clumps spawn only while the total food VALUE in the sea (natural plankton + boost trails + death drops)
// is below what PLANKTON_TARGET natural pellets are worth, so dropped food stands in for natural food by its value.
// Safety valve: at FOOD_HARD items nothing new spawns and boost trails stop dropping (that burnt mass just dissolves),
// so the item count can't run away.
export const FOOD_HARD = Math.round(PLANKTON_TARGET * 2.2);                     // ≈ 29,000 items at 500 fish
export const foodWorth = it => it.kind === 'orb' ? it.value * SCALE_PER : it.value;   // in plankton-progress points
// Adaptive quality: drops a level when FPS sags, climbs back when there is headroom.
//   dpr: max canvas pixel ratio · fish: fish drawn in full detail (the rest use a cheap silhouette)
//   labels: name tags drawn · particles: particle cap · rays/caustics: decorative light layers
// particles lowered 2026-12-16 (were 900 / 600 / 400 / 200): fights and crowds boosting filled the cap with bubbles
export const QUALITY = [
  { dpr: 2,    fish: 40, labels: 14, particles: 500,  rays: true,  caustics: true },   // fish: the nearest N on screen in full detail (+ any big on screen)
  { dpr: 1.5,  fish: 24, labels: 11, particles: 400, rays: true,  caustics: false },   // caustics: 6 near-screen-size additive glows a frame, top level only (2026-12-16)
  { dpr: 1,    fish: 12, labels: 9,  particles: 300,  rays: false, caustics: false },
  { dpr: 0.75, fish: 6,  labels: 7,  particles: 200,  rays: false, caustics: false },
];
export const TORPEDO_TARGET = 100;                         // idle torpedoes on the whole map (was ~460: lighter for the server)
export const TORPEDO_REFILL = 8;
// ---------- Living sea: the playable zone grows and shrinks with the number of human players ----------
// so a handful of friends in a 500-slot room meet each other instead of only meeting bots. Centered on the whirlpool.
// The room always holds MAX_FISH fish (bots + players), with the full map's food and torpedoes: a small zone is simply
// a crowded, more intense sea (1 player: ~2x the fish per screen of the full map).
//   side (3x the area it had: 12k -> 20.8k): 0-1 player 20.8k · 2: 27.4k · 3+: the full map (30k)
export const ZONE_MIN = 20800;
export const zoneSide = humans => Math.min(WORLD.w, Math.round(ZONE_MIN * Math.max(1, humans) ** 0.4 / 100) * 100);
export const ZONE_GROW = 600;          // px/s the side grows when players join (fast: newcomers need room)
export const ZONE_SHRINK = 60;         // px/s the side shrinks when players leave (slow: the wall creeps in)
export const ZONE_SHRINK_WAIT = 30;    // s with fewer players before it starts to shrink
// ---------- Food rain: every FRENZY_EVERY s a circle near the players rains gold pellets for FRENZY_DUR s ----------
// announced FRENZY_WARN s ahead and marked on the radar, so everyone swims there and fights over it
export const FRENZY_EVERY = 180, FRENZY_FIRST = 75, FRENZY_WARN = 12, FRENZY_DUR = 25, FRENZY_R = 650, FRENZY_RATE = 30;
// ---------- Bounty: a player who takes down the #1 fish (BOUNTY_MIN+ scales) earns extra stars ----------
export const BOUNTY_MIN = 100;
export const bountyStars = scales => Math.max(10, Math.min(100, Math.round(scales / 10)));                         // a missing idle torpedo comes back after ~8 s on average (more missing = faster refill)
// Bot skill tiers (rolled once per bot). Since 2026-12-17 there are no dumb (tier 1) or normal (tier 2) bots any more:
// their share went to the skilled tier.
//   1 Easy   15%: harmless only (only eats and runs, can't hurt)
//   3 Skilled 65%: quick reactions, good aim, see far, bold
//   4 Expert 20%: "genius" - near-instant, perfect aim, hunts players and circles to their belly
//            (and simulated at the full 60 Hz near players, like a human: see World.markHot).
//            Since 2026-12-19 it is also nearly impossible to kill: it runs early, always guards its belly, ignores
//            size slowness, and a reflex checked every tick (BotController.reflex) slips it out of any spear about to land.
//            Bot-only sim, 90 s: a genius died 1.50 times per minute alive before, 0.07 after (skilled bots: ~1.2).
export const GENIUS_BOT_CHANCE = 0.20;             // tier 4 (3% -> 9% 2026-12-15 -> 10% 2026-12-16 -> 30% -> 20% 2026-12-19, taken from Skilled)
export const SKILLED_BOT_CHANCE = 0.65;            // tier 3: every bot that is neither harmless nor genius (75% until 2026-12-19)
// Bots are a little softer on human players (bot-vs-bot fights are unchanged):
// they notice a player's spear later, hunt players less eagerly and don't always turn to guard their belly.
export const BOT_VS_HUMAN = { danger: 0.75, hunt: 0.7, guard: 0.45, geniusFocus: 1.6 };
// Genius bots that SEE a big human (MARK_SCALES+ scales, inside their normal sight) go after it first, mostly nibbling its belly.
// No tracking from afar; it is let go once it gets a little past sight. At most MARK_MAX genius bots on one player.
export const MARK_SCALES = 300, MARK_MAX = 3;
// Big bots are sluggish: their decisions come slower and they notice a striker at their belly less often, so small fish
// can nibble a giant's belly. reactSizeK = how much longer each think takes: R=18 x1.0 · R=48 x1.16 · R=122 x1.42 · R=198 x1.52
export const reactSizeK = R => 1 + 0.6 * (1 - Math.exp(-Math.max(0, R - 18) / 90));
export const DUMB_BOT_CHANCE = 0;                  // dumb bots removed 2026-12-17 (were 20%); the code path stays for harmless bots
export const HARMLESS_BOT_CHANCE = 0.15;           // ~1 bot in 7 is harmless: it only eats and runs, and can't hurt anyone
// server cost: a fish farther than HOT_R from every human (nobody can see it) is simulated every other tick with a double
// step (30 Hz, the snapshot rate anyway), so its picture is just as smooth; near a player everything runs at 60 Hz.
// Farther than COLD_R (out of every possible view) it steps every 4th tick (15 Hz): most of the sea when few play.
export const HOT_R = 3200, COLD_R = 6400, TIER_CELL = 800;
// a server snapshot finds the fish in view with a grid query widened by 4x the biggest radius; the few fish above this
// radius (bosses, giants) are checked from World.bigFish instead, so one boss doesn't triple every client's query
export const BIG_FISH_R = 100;
export const BOT_COUNT = MAX_FISH - 1;                  // one slot kept for the player
export const TORPEDO_SPEED = 680;
export const TORPEDO_RANGE = 650;
export const TORPEDO_LIFE = 1.5;
// [value, spawn weight]: small chunks only. A torpedo trims a big fish (its scales spill as food for the small ones)
// instead of one-shotting almost anything like the old 45 / 80 torpedoes did.
export const TORPEDO_VALUES = [[5, 40], [10, 35], [15, 25]];   // [value, spawn weight]
export const PLANKTON_HUES = [175, 190, 140, 300, 330, 265, 95, 45];

// Fish look like slither.io skins: a fish keeps its body style for life (chosen in the menu, random for bots)
// and simply grows. Style is cosmetic only: every style has the same spear and stats.
export const STYLES = ['Normal', 'Marlin', 'Swordfish', 'Leviathan', 'Tuna', 'Tiger', 'Lionfish', 'Koi', 'Angler',
  'Clownfish', 'Shark', 'Puffer', 'Betta', 'Mackerel', 'Piranha', 'Volt Eel', 'Ghost', 'Parrotfish', 'Dragon', 'Butterfly', 'Arowana'];
// Shop: price in stars ★ per species (0 = free starter). Stars are earned by playing (starsForRun) and
// spent on the server, which is the only place that decides what a player owns.
// Priced by how flashy the fish looks: the plainer, the cheaper; only 4 plain starters are free.
//   free: Normal, Swordfish, Shark, Mackerel · common 500 · rare 1500 · epic 4000 · legendary 10000 · mythic 25000
// (Indexes never change: they are saved in accounts and sent in snapshots. Accounts made before this price list
//  already have the old free starters - Marlin, Tuna, Clownfish - in their owned list, so they keep them.)
export const SPECIES_PRICE = [0, 500, 0, 10000, 500, 1500, 10000, 4000, 1500, 1500, 0, 500, 10000, 0, 500, 4000, 1500, 4000, 25000, 4000, 1500];
export const SPECIES_TIER = p => p === 0 ? 'Free' : p <= 500 ? 'Common' : p <= 1500 ? 'Rare' : p <= 4000 ? 'Epic' : p <= 10000 ? 'Legendary' : 'Mythic';
// the order the species picker shows them in: plainest first, flashiest last
export const STYLE_ORDER = [0, 2, 10, 13, 14, 4, 11, 1, 16, 8, 20, 5, 9, 7, 15, 19, 17, 6, 12, 3, 18];
// scarcity: bots wear the first 5 species of the picker; every other species is given to exactly one bot when the
// room is created; after that, every RARE_RESEED_EVERY s up to RARE_RESEED_N species no fish in the room wears are
// handed to the next bots that spawn. Any other respawning bot is one of these 5. Scarce, so players want to buy them.
export const BOT_COMMON = STYLE_ORDER.slice(0, 5);   // Normal, Swordfish, Shark, Mackerel, Piranha
export const BOT_RARE = STYLE_ORDER.slice(5);
export const RARE_RESEED_EVERY = 60, RARE_RESEED_N = 2;     // bots live ~20-30 s, so this keeps ~1 scarce fish around on average
// daily check-in: ★ for day 1..7 of a streak (missing a day starts again at day 1; after day 7 it loops)
export const DAILY_REWARDS = [30, 50, 80, 120, 160, 220, 400];
export const DAY_TZ_H = 7;   // a "day" starts at midnight Vietnam time (UTC+7)
export const dayIndex = (t = Date.now()) => Math.floor((t + DAY_TZ_H * 3600000) / 86400000);
export const FREE_SPECIES = SPECIES_PRICE.map((p, i) => p === 0 ? i : -1).filter(i => i >= 0);
// stars for one life: 1 per 5 peak scales + 3 per kill + 1 per 30 s survived, at most 500
// (a decent 10-minute run with peak 200 and 5 kills: 40 + 15 + 20 = 75 ★)
// + bounty: stars for taking down the #1 fish (bountyStars)
// games-today bonus: the more games a player plays in a day, the more each one gives. Game n of the day (n >= 2) adds
// (n - 1) x PLAY_BONUS_STEP ★, at most PLAY_BONUS_MAX (game 2: +1, game 3: +2 … game 11 and later: +10). A game counts
// only if the fish lived PLAY_BONUS_MIN_SECS s (no farming by dying on purpose). The count restarts each day (dayIndex).
// kept small on purpose: a long day (20 games) adds ~145 ★, a fraction of a 500 ★ fish, so ★ keep their value
export const PLAY_BONUS_STEP = 1, PLAY_BONUS_MAX = 10, PLAY_BONUS_MIN_SECS = 30;
export const playBonus = n => n >= 2 ? Math.min(PLAY_BONUS_MAX, (n - 1) * PLAY_BONUS_STEP) : 0;
export const starsForRun = ({ peak = 0, kills = 0, secs = 0, bounty = 0 }) =>
  Math.max(0, Math.min(500, Math.floor(peak / 5) + kills * 3 + Math.floor(secs / 30) + Math.max(0, Math.min(300, +bounty || 0))));

/* ---------- Store: everything in the game is bought with stars ★; real money only buys stars ----------
   Rule of thumb: 1 USD ≈ 1,000 ★ (bigger packs add a bonus). Prices below are in ★ unless they say usd. */
export const STAR_PACKS = [
  { id: 'starter', usd: 1.99, stars: 5000, once: true, vipDays: 3, cos: 'hat_captain', name: 'Starter pack', note: '5,000 ★ + Captain hat + 3 days VIP · one time only' },
  { id: 's1', usd: 0.99, stars: 1000, name: 'Handful of stars' },
  { id: 's5', usd: 4.99, stars: 5500, bonus: 10, name: 'Pouch of stars' },
  { id: 's10', usd: 9.99, stars: 12000, bonus: 20, name: 'Chest of stars' },
  { id: 's20', usd: 19.99, stars: 26000, bonus: 30, name: 'Treasure of stars' },
  { id: 's50', usd: 49.99, stars: 70000, bonus: 40, name: 'Sunken galleon' },
];
export const PREMIUM_PRICE = { noAds: 2990, vip: 4990, pass: 4990 };   // ★ (≈ 2.99 / 4.99 / 4.99 USD)
export const VIP_DAYS = 30, VIP_STAR_BONUS = 0.5;                          // VIP: no ads, +50% ★ per life, one exclusive item a month
// cosmetic slots; every item is cosmetic only (never more speed, size or damage)
export const COS_SLOTS = ['trail', 'spear', 'kill', 'name', 'hat'];
export const COS_SLOT_NAME = { trail: 'Boost trail', spear: 'Spear', kill: 'Kill effect', name: 'Name colour', hat: 'Hat', emote: 'Emotes' };
// new emotes go at the end (the index is what accounts own)
export const EMOTES = ['👋', 'GG', '😂', '😎', '🔥', '💀', '😡', '😭', '❤️', '🙏', '🤡', '👑', 'HAHA', 'EZ', '😜', '🤣'];
export const EMOTE_PRICE = [0, 0, 300, 300, 300, 300, 600, 600, 600, 600, 600, 600, 0, 300, 300, 300];
export const FREE_EMOTES = EMOTE_PRICE.map((p, i) => p ? -1 : i).filter(i => i >= 0);
// shown first in the taunt picker that pops up after a kill
export const TAUNTS = [12, 2, 13, 1, 15, 14, 3, 11];
// src: 'shop' (buy with ★), 'vip' (VIP monthly gift), 'pass' (season pass reward), 'starter' (starter pack)
export const COSMETICS = [
  { id: 'trail_rainbow', slot: 'trail', name: 'Rainbow bubbles', price: 800, icon: '🌈' },
  { id: 'trail_hearts', slot: 'trail', name: 'Hearts', price: 800, icon: '💕' },
  { id: 'trail_fire', slot: 'trail', name: 'Fire wake', price: 1500, icon: '🔥' },
  { id: 'trail_stars', slot: 'trail', name: 'Stardust', price: 1500, icon: '✨' },
  { id: 'trail_gold', slot: 'trail', name: 'Gold rush', price: 4000, icon: '🪙' },
  { id: 'trail_aurora', slot: 'trail', name: 'Aurora', src: 'vip', icon: '🌌' },
  { id: 'trail_plasma', slot: 'trail', name: 'Plasma', src: 'pass', icon: '⚡' },
  { id: 'spear_bone', slot: 'spear', name: 'Bone spear', price: 800, icon: '🦴' },
  { id: 'spear_gold', slot: 'spear', name: 'Golden spear', price: 1500, icon: '🥇' },
  { id: 'spear_ice', slot: 'spear', name: 'Ice spear', price: 1500, icon: '🧊' },
  { id: 'spear_lava', slot: 'spear', name: 'Lava spear', price: 2500, icon: '🌋' },
  { id: 'spear_neon', slot: 'spear', name: 'Neon spear', price: 2500, icon: '💡' },
  { id: 'spear_crystal', slot: 'spear', name: 'Crystal spear', src: 'vip', icon: '💎' },
  { id: 'spear_obsidian', slot: 'spear', name: 'Obsidian spear', src: 'pass', icon: '🗡️' },
  { id: 'kill_hearts', slot: 'kill', name: 'Heart burst', price: 800, icon: '💖' },
  { id: 'kill_firework', slot: 'kill', name: 'Fireworks', price: 1500, icon: '🎆' },
  { id: 'kill_coins', slot: 'kill', name: 'Coin shower', price: 1500, icon: '💰' },
  { id: 'kill_lightning', slot: 'kill', name: 'Lightning', price: 2500, icon: '🌩️' },
  { id: 'kill_galaxy', slot: 'kill', name: 'Galaxy', src: 'vip', icon: '🪐' },
  { id: 'kill_vortex', slot: 'kill', name: 'Vortex', src: 'pass', icon: '🌀' },
  { id: 'name_cyan', slot: 'name', name: 'Cyan name', price: 300, icon: '🔵', color: '#6ff3ff' },
  { id: 'name_pink', slot: 'name', name: 'Pink name', price: 300, icon: '🌸', color: '#ff9ad8' },
  { id: 'name_gold', slot: 'name', name: 'Gold name', price: 500, icon: '🟡', color: '#ffd84a' },
  { id: 'name_rainbow', slot: 'name', name: 'Rainbow name', price: 2000, icon: '🌈', color: 'rainbow' },
  { id: 'name_aurora', slot: 'name', name: 'Aurora name', src: 'vip', icon: '🌌', color: 'aurora' },
  { id: 'name_fire', slot: 'name', name: 'Fire name', src: 'pass', icon: '🔥', color: 'fire' },
  { id: 'hat_tophat', slot: 'hat', name: 'Top hat', price: 1000, icon: '🎩' },
  { id: 'hat_pirate', slot: 'hat', name: 'Pirate hat', price: 1500, icon: '🏴‍☠️' },
  { id: 'hat_horns', slot: 'hat', name: 'Devil horns', price: 1500, icon: '😈' },
  { id: 'hat_halo', slot: 'hat', name: 'Halo', price: 2000, icon: '😇' },
  { id: 'hat_crown', slot: 'hat', name: 'Crown', price: 3000, icon: '👑' },
  { id: 'hat_captain', slot: 'hat', name: 'Captain hat', src: 'starter', icon: '⚓' },
  { id: 'hat_viking', slot: 'hat', name: 'Viking helmet', src: 'vip', icon: '🪖' },
  { id: 'hat_wizard', slot: 'hat', name: 'Wizard hat', src: 'vip', icon: '🧙' },
  { id: 'hat_samurai', slot: 'hat', name: 'Samurai helmet', src: 'pass', icon: '⛩️' },
  { id: 'hat_jester', slot: 'hat', name: 'Jester hat', src: 'pass', icon: '🃏' },
  ...EMOTES.map((e, i) => ({ id: 'emote_' + i, slot: 'emote', name: `Emote ${e}`, price: EMOTE_PRICE[i], icon: e, emote: i })),
];
export const COS = Object.fromEntries(COSMETICS.map(c => [c.id, c]));
export const FREE_COSMETICS = COSMETICS.filter(c => c.price === 0).map(c => c.id);
// VIP: one exclusive item per calendar month (UTC), cycling through the 'vip' items
const VIP_ITEMS = COSMETICS.filter(c => c.src === 'vip').map(c => c.id);
export const monthIndex = (ms = Date.now()) => { const d = new Date(ms); return d.getUTCFullYear() * 12 + d.getUTCMonth(); };
export const vipItemFor = month => VIP_ITEMS[month % VIP_ITEMS.length];
// Season pass: one season per calendar month, 30 tiers, XP = the ★ earned by playing (before the VIP bonus)
export const SEASON_TIERS = 30, SEASON_XP_PER_TIER = 250;
const PASS_ITEMS = COSMETICS.filter(c => c.src === 'pass').map(c => c.id);
export const seasonNumber = month => month - (2026 * 12 + 11) + 1;   // Season 1 = December 2026
export const seasonEnds = month => Date.UTC(Math.floor((month + 1) / 12), (month + 1) % 12, 1);
// reward of one tier (1..30): { stars } or { cos }
export function seasonReward(month, tier, premium) {
  if (!premium) return tier % 3 === 0 ? { stars: tier === SEASON_TIERS ? 500 : 100 } : null;
  if (tier % 10 === 0) return { cos: PASS_ITEMS[(month * 3 + tier / 10) % PASS_ITEMS.length] };
  return { stars: tier % 2 ? 100 : 200 };
}

// kill streaks (announced to the killer): kills less than MULTI_KILL_WINDOW s apart chain into a multi-kill
export const MULTI_KILL_WINDOW = 6;
export const SPREE_STEPS = { 5: 'spree', 10: 'dominating', 20: 'godlike', 30: 'legendary' };
export const FEAST_SCALES = 150;            // a fish this big bursts into a feeding frenzy when it dies
// tail shape per species: f = forked, c = crescent, r = round fan, v = long flowing veil
export const TAILS = ['f', 'f', 'c', 'c', 'c', 'f', 'f', 'v', 'r', 'r', 'c', 'r', 'v', 'f', 'f', 'r', 'f', 'r', 'v', 'r', 'r'];
// colours [body, back, fin, belly] for species 9+ (h = the chosen skin hue)
export const PALETTES = {
  9:  h => [`hsl(${h},95%,55%)`, `hsl(${h},90%,38%)`, `hsl(${h},95%,50%)`, `hsl(${h},90%,76%)`],
  10: h => [`hsl(${h},18%,52%)`, `hsl(${h},25%,28%)`, `hsl(${h},20%,40%)`, `hsl(${h},10%,93%)`],
  11: h => [`hsl(${h},55%,68%)`, `hsl(${h},45%,44%)`, `hsl(${h},60%,72%)`, `hsl(${h},40%,93%)`],
  12: h => [`hsl(${h},90%,45%)`, `hsl(${h},85%,27%)`, `hsla(${h + 20},95%,58%,0.85)`, `hsl(${h},80%,66%)`],
  13: h => [`hsl(${h},45%,60%)`, `hsl(${h},55%,30%)`, `hsl(${h},40%,50%)`, `hsl(${h},20%,90%)`],
  14: h => [`hsl(${h},20%,55%)`, `hsl(${h},30%,27%)`, `hsl(${h},25%,40%)`, 'hsl(5,80%,62%)'],
  15: h => [`hsl(${h},40%,24%)`, `hsl(${h},50%,12%)`, `hsl(${h},45%,32%)`, `hsl(${h},30%,32%)`],
  16: h => [`hsl(${h},40%,88%)`, `hsl(${h},30%,70%)`, `hsla(${h},50%,85%,0.5)`, `hsl(${h},30%,97%)`],
  17: h => [`hsl(${h},80%,55%)`, `hsl(${h},75%,34%)`, `hsl(${h + 70},85%,60%)`, `hsl(${h + 40},70%,82%)`],
  18: h => [`hsl(${h},85%,48%)`, `hsl(${h},80%,27%)`, 'hsl(45,95%,58%)', 'hsl(45,90%,76%)'],
  19: h => [`hsl(${h},85%,62%)`, `hsl(${h},70%,42%)`, `hsl(${h},85%,58%)`, 'hsl(50,80%,88%)'],
  20: h => [`hsl(${h},35%,72%)`, `hsl(${h},40%,42%)`, `hsla(${h},55%,55%,0.9)`, `hsl(${h},25%,93%)`],   // arowana: metallic (gold hue = golden, red = red arowana)
};
// belly strikes made easier: a bigger zone (A), a looser angle (B) and, for human players, a light aim assist (C)
export const BELLY_ZONE = { cy: 0.32, rx: 0.55, ry: 0.22 };   // the drawn belly patch (0.5R x 0.2R) + 10% leniency, inside the body   // long, flat strip hugging the belly inside the body outline (was 0.75 x 0.40)
export const BELLY_DOT = -0.08;
// a spear entering a belly may only sink this far (x victim R) into the body: past that its shaft collides again, so a spear
// lying almost flat along a fish (shallow angle, tip under the belly patch but never reaching it) can't sit inside its body
export const BELLY_FLESH = 0.45;      // heading . belly normal must be below this: anything coming in from the belly side, up to ~85 deg off straight
// aim assist: if your stick/cursor points within ASSIST.cone rad of a reachable belly, your heading is pulled ASSIST.pull of the way onto it
export const SPEAR_POINT_MAX = 12;   // px: longest wounding tip (small fish keep their 12%: R 18 ~3.6 px, R 50 ~9 px)
export const ASSIST = { cone: 0.6, pull: 0.65, extra: 120 };
export const SNOUT = 2.75;                               // spear length in R for small fish; also the upper bound used for search radii
// big fish get a relatively shorter spear (small fish keep their reach to nibble bellies):
// snoutK: R=18 2.75 · R=50 2.64 · R=137 2.42 · R=231 2.32 (700 scales: ~535 px instead of ~635) · floor 2.25
export const snoutK = R => SNOUT - 0.5 * (1 - Math.exp(-Math.max(0, R - 18) / 110));
// Unlimited levels from the score: level L starts at 3*(L-1)^2 scales  (L2: 3 · L3: 12 · L5: 48 · L10: 243 · L20: 1083)
export const levelOf = s => 1 + Math.floor(Math.sqrt(Math.max(0, s) / 3));
export const levelMin = L => 3 * (L - 1) * (L - 1);
export const levelHue = L => (190 + L * 23) % 360;
// Stats change smoothly with size instead of jumping per tier
export const BASE_SPEED = 145;                           // px/s cruise for a fresh fish (x swimSizeK as it grows)
export const fishTurn = R => clamp(9.5 / (1 + Math.max(0, R - 18) * 0.005), 6, 9.5);   // rad/s (~35% snappier than 7..4.5, so the fish keeps up with the mouse): R=18 9.5 · R=50 8.2 · R=137 6.4 · R>=200 6.0
// Turning like a real fish (since 2026-12-17). A fish turns by bending its body while it moves through the water, so
// the tightest circle it can swim is a fraction of its body length, and at a standstill it can only pivot slowly with its
// fins (a big, stiff-bodied fish hardly at all). Before, the turn rate ignored speed and size: a fish with the cursor on
// it (throttle 0.18) spun on the spot, a 300-scale giant (~410 px long) a full circle in 1.05 s inside an 8 px circle.
// Rate = fin pivot + swim speed / tightest radius, never above fishTurn(R):
//   pivot  = TURN_PIVOT_K x fishTurn(R) x sqrt(18 / R)     (R 18: 3.3 rad/s · R 50: 1.7 · R 137: 0.8)
//   radius = TURN_RADIUS_K x body length (3R)                (R 18: 13 px · R 50: 37 px · R 137: 77 px · R 231: 119 px)
//   above R 50 only 60% of the extra length counts (since 2026-12-19: before, R 137 needed 103 px and R 231 173 px
//   and big fish felt stiff when boosting)
// v = the speed the fish is swimming for (swimTarget: throttle, boost, size, a towed torpedo), not its measured velocity:
// the client knows all of those exactly for its own fish, so its prediction turns exactly like the server. With the
// measured velocity (which the client can only estimate from snapshots) every snapshot pulled the heading back by
// 0.3-2.7 deg (up to 7.5 deg) while circling hard: the fish visibly shook. Small fish still turn at full rate once they
// swim; giants swing wide.
export const TURN_PIVOT_K = 0.35, TURN_RADIUS_K = 0.25;
export const swimTarget = (R, throttle, boost, isPlayer, towedValue, scales) => {
  const cruise = swimSizeK(R), b = BOOST_MULT * boostSizeK(R);
  let v = BASE_SPEED * (isPlayer ? HUMAN_SPEED_K : 1) * throttle * (cruise + (Math.max(cruise, b) - cruise) * boost);
  if (towedValue) v *= 1 - 0.32 * clamp(towedValue / Math.max(1, scales), 0, 1);
  return v;
};
const turnLenR = R => R > 50 ? 50 + (R - 50) * 0.6 : Math.max(R, 1);
export const turnRate = (R, v) => { const max = fishTurn(R); return Math.min(max, max * TURN_PIVOT_K * Math.sqrt(18 / Math.max(18, R)) + v / (TURN_RADIUS_K * 3 * turnLenR(R))); };
export const fishKB = R => 1 + clamp((R - 12) / 120, 0, 1) * 0.6;                         // knockback multiplier 1 .. 1.6
// remove elements in place (no new array each frame = less garbage-collection stutter)
export function compact(arr, keep) { let j = 0; for (let i = 0; i < arr.length; i++) { const v = arr[i]; if (keep(v)) arr[j++] = v; } arr.length = j; return arr; }
export const SKIN_HUES = [190, 160, 115, 48, 22, 345, 285, 225];
// Bosses: a few colossal bots (400-800 scales) that patrol around the whirlpool. Slow and wide-turning,
// slow to react and they don't turn to guard their belly, so a team of small fish can bring one down;
// their spear still reaches far, and killing one spills a feast.
export const BOSS_COUNT = Math.max(1, Math.round(MAX_FISH / 100));   // 500 fish: 5
export const BOSS_SCALES = [400, 800];
export const BOSS_REGEN = 0.15;                          // scales per second a wounded boss grows back (was 0.5)
export const BOSS_NAMES = ['Megalodon', 'Old Kraken', 'Abyss Lord', 'Behemoth', 'Goliath', 'Colossus', 'Titan', 'Deep King', 'Maw', 'Gargantua'];
export const BOT_NAMES = ['Barracuda', 'Neptune', 'Coralina', 'Spike', 'Riptide', 'Abyss', 'Mako', 'Tsunami', 'Pike', 'Glimmer',
  'Lancer', 'Kraken Jr', 'Reefer', 'Bubbles', 'Saltwater', 'Finnick', 'Jabber', 'Harpoon', 'Deep Blue', 'Ripcurl',
  'Squall', 'Sushi', 'Torpedo Ted', 'Sharpie', 'Tidecaller', 'Sardine', 'Wavebreaker', 'Fishstick', 'Pointy', 'Skewer',
  'Undertow', 'Lumen', 'Brine', 'Captain Fin', 'Darter', 'Swordy', 'Gilly', 'Nautilus', 'Pokey', 'Salty Pete'];


/* =====================================================================
   Spatial hash
   ===================================================================== */
// Uniform grid over the arena (flat array of buckets: much faster than a Map at 500 fish / 40k+ items).
// Two ways to use it:
//   clear() + insert() every tick    (fish: everything moves)
//   add() / remove() / move()        (food: kept between ticks, only items that change cell are re-bucketed;
//                                     ver[cell] counts changes, so the server skips cells a client already has)
export class SpatialHash {
  constructor(cell, w = WORLD.w, h = WORLD.h) {
    this.cell = cell; this.inv = 1 / cell;
    this.cols = Math.ceil(w / cell) + 1; this.rows = Math.ceil(h / cell) + 1;
    this.cells = Array.from({ length: this.cols * this.rows }, () => []);
    this.used = [];
    this.ver = new Uint32Array(this.cols * this.rows);
  }
  idx(x, y) {
    let cx = Math.floor(x * this.inv), cy = Math.floor(y * this.inv);
    if (!(cx >= 0)) cx = 0; else if (cx >= this.cols) cx = this.cols - 1;      // also catches NaN
    if (!(cy >= 0)) cy = 0; else if (cy >= this.rows) cy = this.rows - 1;
    return cx * this.rows + cy;
  }
  clear() { for (const a of this.used) a.length = 0; this.used.length = 0; }
  insert(o) { const a = this.cells[this.idx(o.x, o.y)]; if (!a.length) this.used.push(a); a.push(o); }
  add(o) { const i = this.idx(o.x, o.y), a = this.cells[i]; o._gi = i; o._gb = a.length; a.push(o); this.ver[i]++; }
  remove(o) {
    if (!(o._gi >= 0)) return;
    const a = this.cells[o._gi], last = a.pop();
    if (last !== o) { a[o._gb] = last; last._gb = o._gb; }
    this.ver[o._gi]++; o._gi = -1;
  }
  move(o) {
    if (!(o._gi >= 0)) return;
    if (this.idx(o.x, o.y) !== o._gi) { this.remove(o); this.add(o); } else this.ver[o._gi]++;
  }
  // fills `out` by index and sets its length once: `out.length = 0` + push freed the array's storage on every call (V8 drops
  // the backing store at length 0), so each query allocated it again - the biggest single source of garbage in the sim
  query(x, y, r, out) {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(r)) { out.length = 0; return out; }
    let n = 0;
    const inv = this.inv;
    const x0 = Math.max(0, Math.floor((x - r) * inv)), x1 = Math.min(this.cols - 1, Math.floor((x + r) * inv));
    const y0 = Math.max(0, Math.floor((y - r) * inv)), y1 = Math.min(this.rows - 1, Math.floor((y + r) * inv));
    for (let cx = x0; cx <= x1; cx++) {
      const base = cx * this.rows;
      for (let cy = y0; cy <= y1; cy++) { const a = this.cells[base + cy]; for (let i = 0; i < a.length; i++) out[n++] = a[i]; }
    }
    out.length = n;
    return out;
  }
}


/* =====================================================================
   Plankton (food) and dropped Scale Orbs
   ===================================================================== */
export class Plankton {
  constructor(x, y, rich) {
    this.id = ITEM_ID.n = (ITEM_ID.n + 1) >>> 0 || 1;
    this.x = x; this.y = y; this.kind = 'plankton'; this.dead = false;
    this.rich = rich;
    const big = !rich && Math.random() < 0.18;
    this.value = rich ? 3 * FOOD_MULT : (big ? 2 : 1) * FOOD_MULT * PLANKTON_K;   // spills / trails set their own value and size
    this.h = rich ? rand(38, 55) : pick(PLANKTON_HUES) + rand(-8, 8);
    this.size = rich ? rand(8, 9.5) : big ? rand(10, 11.5) : rand(7.5, 9);
    this.phase = rand(0, TAU);
    this.age = 99; this.spill = false; this.from = 0;   // from = uid of the fish that dropped it (a number, so dead fish can be freed)
    this.vx = 0; this.vy = 0;
    this._gi = -1; this._gb = 0;   // grid bucket (see SpatialHash.add)
    this.ttl = 0;   // 0 = natural plankton; 1 = dropped food (boost trail / death drop). Neither dissolves any more.
    // declared up front, like Fish's fields: set later on only some items, they gave items ~6 hidden classes and made the
    // eating loop, grid queries and snapshot encoding polymorphic
    this.born = undefined; this.active = false; this.trail = false; this.eatenBy = 0;
  }
}
export class ScaleOrb extends Plankton {
  constructor(x, y, value, hue) {
    super(x, y, false);
    this.kind = 'orb'; this.value = value; this.h = hue;
    this.size = 5 + Math.min(10, Math.sqrt(value) * 2.6);
    const a = rand(0, TAU), sp = rand(80, 300);
    this.vx = Math.cos(a) * sp; this.vy = Math.sin(a) * sp;
    this.life = Infinity; this.age = 0; this.spin = rand(-1.6, 1.6); this.rot = rand(0, TAU);
  }
}


/* =====================================================================
   Coral rocks: data only (the client renders the sprite from `seed`)
   ===================================================================== */
export class Rock {
  constructor(x, y, r, seed) { this.x = x; this.y = y; this.r = r; this.hitR = r * 0.93; this.seed = seed; }
}

/* =====================================================================
   Torpedo (simulation only; the exhaust trail is drawn by the client)
   ===================================================================== */
export class Torpedo {
  constructor(id, x, y, value) {
    this.id = id;
    this.x = x; this.y = y; this.value = value; this.state = 'IDLE';
    this.r = torpedoRadius(value);
    this.vx = 0; this.vy = 0; this.angle = rand(0, TAU);
    this.owner = null; this.travelled = 0; this.life = 0; this.dead = false; this.bumpCD = 0;
  }
  update(dt, world) {
    this.bumpCD -= dt;
    if (this.state === 'IDLE') {
      const k = Math.exp(-2 * dt);
      this.vx *= k; this.vy *= k;
      world.applyCurrent(this, dt, 0.5);
      this.x += this.vx * dt; this.y += this.vy * dt;
      this.angle += dt * 0.3;
      const Z = world.zone; this.x = clamp(this.x, Z.x0 + 60, Z.x1 - 60); this.y = clamp(this.y, Z.y0 + 60, Z.y1 - 60);
      // a resting torpedo only drifts: push it out of rocks when it is moving, else every 8th tick
      if (this.vx * this.vx + this.vy * this.vy > 4 || (world.tickN + this.id) % 8 === 0) for (const r of world.rocksNear(this.x, this.y, this.r)) {
        const dx = this.x - r.x, dy = this.y - r.y, d = hyp(dx, dy) || 1, m = r.hitR + this.r;
        if (d < m) { this.x = r.x + dx / d * m; this.y = r.y + dy / d * m; }
      }
    } else if (this.state === 'TOWED') {
      const f = this.owner;
      const R = f.R, c = Math.cos(f.angle), s = Math.sin(f.angle);
      const tx = f.x - c * R * 1.55, ty = f.y - s * R * 1.55;
      const L = 26 + this.r * 1.6;
      let dx = this.x - tx, dy = this.y - ty, d = hyp(dx, dy) || 1;
      if (d > L) { this.x = tx + dx / d * L; this.y = ty + dy / d * L; }
      this.x = lerp(this.x, tx - c * L, Math.min(1, dt * 1.5));
      this.y = lerp(this.y, ty - s * L, Math.min(1, dt * 1.5));
      const want = Math.atan2(ty - this.y, tx - this.x);
      this.angle += angDiff(this.angle, want) * Math.min(1, dt * 8);
    } else if (this.state === 'FIRED') {
      const sp = hyp(this.vx, this.vy);
      this.x += this.vx * dt; this.y += this.vy * dt;
      this.travelled += sp * dt; this.life += dt;
    }
  }
}

/* =====================================================================
   Fish (simulation only: swim / glow / wake visuals live in the client)
   ===================================================================== */
export const BODY_CIRCLES = [[0.75, 0, 0.55], [0, 0, 0.72], [-0.8, 0, 0.5], [-1.35, 0, 0.32]];
// world-space hitboxes from position, rotation and size (shared so the client can draw aim guides etc.)
export function makeHB() {
  return { tip: { x: 0, y: 0 }, base: { x: 0, y: 0 }, mid: { x: 0, y: 0 }, point: { x: 0, y: 0 }, mouth: { x: 0, y: 0 }, belly: { x: 0, y: 0, r: 0 },
    circles: BODY_CIRCLES.map(() => ({ x: 0, y: 0, r: 0 })) };
}
// local (lx, ly) of a fish at (x, y) facing (c, s) -> world, written into o (a plain function: no closure per call)
function hbL(o, x, y, c, s, lx, ly) { o.x = x + lx * c - ly * s; o.y = y + lx * s + ly * c; }
export function computeHB(f) {
  const R = f.R, x = f.x, y = f.y, hb = f.hb;
  // the world calls this twice a tick (before and after collisions): skip it when the fish hasn't moved, turned or grown
  if (hb.kx === x && hb.ky === y && hb.ka === f.angle && hb.kR === R) return;
  hb.kx = x; hb.ky = y; hb.ka = f.angle; hb.kR = R;
  const c = Math.cos(f.angle), s = Math.sin(f.angle);
  const sn = snoutK(R);
  hbL(hb.tip, x, y, c, s, sn * R, 0);
  hbL(hb.base, x, y, c, s, 1.1 * R, 0);
  hbL(hb.mid, x, y, c, s, (1.1 + (sn - 1.1) * 0.45) * R, 0);
  // start of the sharp tip: only the last 12% of the spear wounds, but at most SPEAR_POINT_MAX px - on a big fish 12%
  // was 22-35 px, longer than a small fish's whole belly patch, so a strike counted well before the very tip got there
  hbL(hb.point, x, y, c, s, sn * R - Math.min((sn - 1.1) * 0.12 * R, SPEAR_POINT_MAX), 0);
  hbL(hb.mouth, x, y, c, s, 1.0 * R, 0);
  hbL(hb.belly, x, y, c, s, 0, 0.32 * R); hb.belly.r = 0.3 * R;   // centre of the drawn belly patch (+y side); exact test: World.inBelly
  for (let i = 0; i < BODY_CIRCLES.length; i++) {
    const b = BODY_CIRCLES[i]; hbL(hb.circles[i], x, y, c, s, b[0] * R, b[1] * R); hb.circles[i].r = b[2] * R;
  }
}
// end-of-tick copy of the spear and body circles: next tick's collision test uses it to catch a body that crossed
// a spear shaft between two ticks (a big fish's spear tip sweeps ~25 px per tick when it turns, more than a small body)
export function savePrevHB(f) {
  const h = f.hb, p = f.phb || (f.phb = { bx: 0, by: 0, tx: 0, ty: 0, x: 0, y: 0, a: 0, c: new Float64Array(BODY_CIRCLES.length * 2) });
  p.bx = h.base.x; p.by = h.base.y; p.tx = h.tip.x; p.ty = h.tip.y; p.x = f.x; p.y = f.y; p.a = f.angle;   // + its pose (World.backPass)
  for (let i = 0; i < h.circles.length; i++) { p.c[2 * i] = h.circles[i].x; p.c[2 * i + 1] = h.circles[i].y; }
}
// size spreads out more with growth (exponent 0.66, was 0.62) so a big fish is a much bigger target for small belly-strikers;
// new fish unchanged: 3 scales R 18 · 12 → 27 · 50 → 50 · 300 → 137 · 700 → 231 (was 18 · 27 · 48 · 122 · 198), no cap
export const fishRadius = (scales, progress) => 12 + 2.9 * Math.pow(scales + progress / scaleCost(scales), 0.66);
export const torpedoRadius = v => 9 + Math.sqrt(v) * 2.6;

export class Fish {
  constructor(world, opts) {
    this.game = world;
    this.id = world.newFishId(); this.uid = ++FISH_UID;
    this.name = opts.name; this.hue = opts.hue; this.isPlayer = !!opts.isPlayer;   // isPlayer = controlled by a human
    this.x = opts.x; this.y = opts.y;
    this.scales = opts.scales | 0; this.progress = 0;
    this.style = opts.style !== undefined ? opts.style : randi(0, STYLES.length - 1);   // body look, fixed for life
    this.level = levelOf(this.scales);
    this.angle = rand(0, TAU); this.vx = 0; this.vy = 0; this.kvx = 0; this.kvy = 0;   // swim velocity + knock drift
    // collision memory, declared up front: added later on only SOME fish, these fields gave the fish objects several
    // hidden classes and every property read in the simulation went polymorphic (measured: whole sim +37%)
    this._pokeId = 0; this._pokeT = -1e9; this._bumpId = 0; this._bumpT = -1e9; this._thruId = 0; this._assistTmp = null; this.phb = null;
    this._pbTick = -1; this._pbUsed = 0;   // push budget (World.separate)
    this.R = this.targetR();
    this.dashing = false; this.boostDrop = 0; this.boostAmt = 0; this.stamina = 1; this.tired = false; this.restT = 9;
    this.iframes = 2.0; this.attackCD = 0; this.flash = 0;
    this.towed = null; this.alive = true;
    this.peak = this.scales; this.kills = 0; this.extracted = 0; this.born = world.time;
    this.ctrl = { angle: this.angle, throttle: 1, dash: false, fire: false, aim: this.angle };
    this.bot = null; this.boss = false; this.bossSize = 0; this.needTextCD = 0; this.lastSpeed = 0;
    // set later by the world / the server: declared here, in one fixed order, so every fish has ONE hidden class (they had
    // 29: every fish property read in the simulation went megamorphic). simT -1 = not stepped yet (see markHot)
    this.cos = null; this.fast = false; this.simT = -1; this._tier = 0; this._dt = 0; this._big = false; this._bn = null; this._pushed = false;
    this.trailDist = 0; this.multi = 0; this.lastKillT = -1e9; this.client = null; this.emoteT = -9; this.hunters = 0; this.bounty = 0; this.god = false;
    this.hb = makeHB();
    this.computeHB();
  }
  targetR() { return fishRadius(this.scales, this.progress); }
  get body() { return this.R * this.R; }
  computeHB() { computeHB(this); }
  // one object per fish, rewritten on each call (called for many fish pairs every tick: no garbage); read it at once
  bellyNormal() { const n = this._bn || (this._bn = { x: 0, y: 0 }); n.x = -Math.sin(this.angle); n.y = Math.cos(this.angle); return n; }
  // light aim assist (human players only): when you steer roughly at a fish's belly that your spear can reach from the
  // belly side, the heading is nudged onto the belly centre. You still have to get round to the belly and point at it.
  aimAssist() {
    const g = this.game, want = this.ctrl.angle;
    if (!g.fishGrid) return want;
    const reachBase = this.R * snoutK(this.R) + ASSIST.extra;
    const near = g.fishGrid.query(this.x, this.y, reachBase + g.maxR * 1.2, this._assistTmp || (this._assistTmp = []));
    let best = null, bestS = 1e9;
    for (const B of near) {
      if (B === this || !B.alive) continue;
      const nx = -Math.sin(B.angle), ny = Math.cos(B.angle);
      if ((this.x - B.x) * nx + (this.y - B.y) * ny < 0.2 * B.R) continue;          // must be on its belly side
      const bx = B.x + nx * BELLY_ZONE.cy * B.R, by = B.y + ny * BELLY_ZONE.cy * B.R;
      const dx = bx - this.x, dy = by - this.y, dist = hyp(dx, dy), reach = reachBase + B.R * 0.9;
      if (dist > reach) continue;
      const a = Math.atan2(dy, dx), off = Math.abs(angDiff(want, a));
      if (off > ASSIST.cone || Math.cos(a) * nx + Math.sin(a) * ny >= BELLY_DOT) continue;
      const s = off + dist / reach * 0.3;
      if (s < bestS) { bestS = s; best = a; }
    }
    return best === null ? want : want + angDiff(want, best) * ASSIST.pull;
  }

  update(dt) {
    const g = this.game;
    this.iframes -= dt; this.attackCD -= dt; this.flash -= dt; this.needTextCD -= dt;
    // head follows the cursor: turn rate falls smoothly with size (a little slower while boosting)
    const steer = this.isPlayer ? this.aimAssist() : this.ctrl.angle;
    const d = angDiff(this.angle, steer);
    // turn rate from the speed it swims for (last tick's boost state, as the client sees it in the snapshot)
    const vTurn = swimTarget(this.R, this.ctrl.throttle, this.dashing ? 1 : 0, this.isPlayer, this.towed ? this.towed.value : 0, this.scales);
    const maxTurn = turnRate(this.R, vTurn) * dt * (this.dashing ? 0.9 : 1);
    this.angle += clamp(d, -maxTurn, maxTurn);
    // boost: no time limit, only possible with mass above the floor. Starting needs a little more than
    // keeping it going, so a fish at the floor that eats a pellet doesn't stutter on and off
    this.dashing = this.ctrl.dash && this.ctrl.throttle > 0.1 && this.canBoost();
    if (this.dashing) {
      this.burnForBoost(dt);
      this.stamina -= dt / boostTime(this.R); this.restT = 0;
      if (this.stamina <= 0) { this.stamina = 0; this.tired = true; }
    } else {
      this.restT += dt;
      if (this.restT > BOOST_REGEN_DELAY) this.stamina = Math.min(1, this.stamina + dt / BOOST_REGEN);
      if (this.stamina >= BOOST_RESTART) this.tired = false;
    }
    // boostAmt eases the boost in fast and out over ~BOOST_FADE s, so stopping never feels like a lag spike
    const want = this.dashing ? 1 : 0;
    this.boostAmt += want > this.boostAmt ? Math.min(want - this.boostAmt, dt * 8) : Math.max(want - this.boostAmt, -dt / BOOST_FADE);
    const speed = swimTarget(this.R, this.ctrl.throttle, this.boostAmt, this.isPlayer, this.towed ? this.towed.value : 0, this.scales);
    const k = Math.min(1, dt * (this.dashing ? 7 : 5));     // follows the (already smoothed) target speed closely
    // split velocity into along-heading and sideways parts; while shoved, the sideways slide is damped ~3x harder
    const hx = Math.cos(this.angle), hy = Math.sin(this.angle);
    let vf = this.vx * hx + this.vy * hy, vl = -this.vx * hy + this.vy * hx;
    const shoved = hyp(this.vx, this.vy) > speed * 1.15 + 40 && this.boostAmt < 0.05;
    vf += (speed - vf) * k;
    vl -= vl * Math.min(1, dt * (shoved ? 10 : this.dashing ? 7 : 3.2));
    this.vx = hx * vf - hy * vl; this.vy = hy * vf + hx * vl;
    g.applyCurrent(this, dt, 1);
    // knock drift: moves the fish on top of its swimming, fading smoothly (exact average over the step)
    let kx = 0, ky = 0;
    if (this.kvx || this.kvy) {
      const kd = Math.exp(-dt * KNOCK_DECAY), avg = (1 - kd) / (KNOCK_DECAY * dt);
      kx = this.kvx * avg; ky = this.kvy * avg; this.kvx *= kd; this.kvy *= kd;
      if (Math.abs(this.kvx) + Math.abs(this.kvy) < 2) this.kvx = this.kvy = 0;
    }
    this.x += (this.vx + kx) * dt; this.y += (this.vy + ky) * dt;
    if (!Number.isFinite(this.x) || !Number.isFinite(this.y)) { this.x = WORLD.w / 2; this.y = WORLD.h / 2; this.vx = this.vy = this.kvx = this.kvy = 0; }
    // arena bounds
    const m = this.R, Z = g.zone;   // the playable zone (see ZONE_MIN): it can creep in, pushing everyone along
    if (this.x < Z.x0 + m) { this.x = Z.x0 + m; this.vx = Math.abs(this.vx) * 0.5; this.kvx = Math.abs(this.kvx) * 0.5; }
    if (this.x > Z.x1 - m) { this.x = Z.x1 - m; this.vx = -Math.abs(this.vx) * 0.5; this.kvx = -Math.abs(this.kvx) * 0.5; }
    if (this.y < Z.y0 + m) { this.y = Z.y0 + m; this.vy = Math.abs(this.vy) * 0.5; this.kvy = Math.abs(this.kvy) * 0.5; }
    if (this.y > Z.y1 - m) { this.y = Z.y1 - m; this.vy = -Math.abs(this.vy) * 0.5; this.kvy = -Math.abs(this.kvy) * 0.5; }
    // smooth growth / shrink
    this.R = lerp(this.R, this.targetR(), Math.min(1, dt * 4));
    this.lastSpeed = hyp(this.vx + kx, this.vy + ky);
    if (this.ctrl.fire) { this.ctrl.fire = false; g.fireTorpedo(this); }
  }

  get mass() { return this.scales + this.progress / scaleCost(this.scales); }
  canBoost() { return this.mass > BOOST_FLOOR + (this.dashing ? 0.02 : 0.15) && !this.tired && this.stamina > 0; }
  // how much mass reserve a fish has for boosting (0..1); used by bots and the HUD
  get fuel() { return Math.min(this.tired ? 0 : this.stamina, clamp((this.mass - BOOST_FLOOR) / 12, 0, 1)); }   // stamina stays 1 while boostTime is Infinity
  // boosting burns progress first, then whole scales; all of it trickles out behind as small pellets
  burnForBoost(dt) {
    let burnt = boostBurn(this.R, this.scales) * dt;
    this.progress -= burnt;
    while (this.progress < 0 && this.scales > BOOST_FLOOR) {
      this.scales -= 1; this.checkLevel();
      this.progress += scaleCost(this.scales);
      if (this.towed && this.towed.value > this.scales) this.game.detachTorpedo(this, true);
    }
    if (this.progress < 0) { burnt += this.progress; this.progress = 0; }
    if (this.level < BOOST_TRAIL_LEVEL) { this.boostDrop = 0; this.trailDist = 0; return; }   // small fish: the burnt mass just dissolves
    this.boostDrop += Math.max(0, burnt);
    // trail: ordinary plankton pellets dropped by DISTANCE, a fixed gap apart straight behind the tail,
    // so they line up into one dotted line others can follow (one pellet per gap, if anything was burnt since the last).
    const g = this.game, c = Math.cos(this.angle), s = Math.sin(this.angle);
    const gap = boostTrailGap(this.R);
    this.trailDist = (this.trailDist || 0) + this.lastSpeed * dt;
    if (this.trailDist < gap) return;
    this.trailDist %= gap;
    const v = this.boostDrop; this.boostDrop = 0;
    if (v <= 0 || g.itemCount > FOOD_HARD) return;                    // far too much food already: this bit just dissolves
    const p = new Plankton(this.x - c * this.R * 1.35 + rand(-1.5, 1.5), this.y - s * this.R * 1.35 + rand(-1.5, 1.5), false);
    p.ttl = 1; p.trail = true;                                         // value, colour and size: a natural pellet's (Plankton)
    p.spill = true; p.born = g.time; p.from = this.uid;                  // like any dropped food: nobody can eat it for its first 0.55 s
    p.vx = -c * 12; p.vy = -s * 12;                                    // barely drifts: the stripe stays where the fish swam
    g.addItem(p);
  }  addProgress(v) {
    this.progress += v;
    let c; while (this.progress >= (c = scaleCost(this.scales))) { this.progress -= c; this.gainScales(1); }
  }
  gainScales(n) {
    this.scales += n;
    if (this.scales > this.peak) this.peak = this.scales;
    this.checkLevel();
    this.game.tell(this, 'gain', { n });
  }
  loseScales(n) {
    this.scales = Math.max(0, this.scales - n);
    this.checkLevel();
    if (this.towed && this.towed.value > this.scales) this.game.detachTorpedo(this, true);
  }
  checkLevel() {
    const L = levelOf(this.scales);
    if (L !== this.level) { const up = L > this.level; this.level = L; this.game.onLevelChange(this, up); }
  }
}


/* =====================================================================
   Bot AI
   ===================================================================== */
export class BotController {
  constructor(fish, game) {
    this.f = fish; this.g = game; fish.bot = this;
    // every field, in one fixed order (harmless bots used to skip half of them, and avT/avA/mark/hold came later): one hidden class
    this.harmless = false; this.tier = 2; this.dumb = false; this.genius = false; this.skilled = false; this.aggro = 0; this.reaction = 0; this.aimErr = 0;
    this.sight = 0; this.wanderA = 0; this.retreatT = 0; this.fleeFrom = null; this.near = null; this.items = null; this.mode = 'forage';
    this.avT = 0; this.avA = 0; this.mark = null; this.hold = null;
    this.t = rand(0, 0.3); this.goalX = fish.x; this.goalY = fish.y; this.dash = false;
    // a few bots are "dumb" (easy prey for the player): slow to react, short-sighted, timid,
    // bad aim, never dodge torpedoes or guard their belly, and don't sprint away
    // and a rare "genius" bot is the opposite: near-instant reactions, perfect aim, sees far, hunts the
    // player first, leads its target and circles to the belly side, boosts in for the kill
    // and "harmless" bots (never bosses) are dumber still: they only eat and run away; their spear and
    // torpedoes can't hurt anyone (a belly hit from one just bounces off, and they never tow a torpedo)
    const roll = Math.random();
    this.harmless = !fish.boss && roll < HARMLESS_BOT_CHANCE;
    if (this.harmless) {
      this.tier = 1; this.dumb = true; this.genius = false; this.aggro = 0; this.reaction = rand(0.6, 1.0); this.aimErr = 0.5; this.sight = 300;
      this.wanderA = rand(0, TAU); this.retreatT = 0; this.fleeFrom = null; this.near = []; this.items = []; this.mode = 'forage';
      return;
    }
    this.dumb = roll < HARMLESS_BOT_CHANCE + DUMB_BOT_CHANCE;
    this.genius = !this.dumb && roll >= 1 - GENIUS_BOT_CHANCE;
    this.skilled = !this.dumb && !this.genius && roll >= 1 - GENIUS_BOT_CHANCE - SKILLED_BOT_CHANCE;
    this.tier = this.dumb ? 1 : this.genius ? 4 : this.skilled ? 3 : 2;
    if (this.dumb) { this.aggro = rand(0.15, 0.4); this.reaction = rand(0.5, 0.9); this.aimErr = rand(0.3, 0.5); }
    else if (this.genius) { this.aggro = rand(1.4, 1.8); this.reaction = rand(0.08, 0.12); this.aimErr = 0.05; }
    else if (this.skilled) { this.aggro = rand(0.9, 1.3); this.reaction = rand(0.12, 0.17); this.aimErr = rand(0.03, 0.08); }
    else { this.aggro = rand(0.45, 0.95); this.reaction = rand(0.18, 0.3); this.aimErr = rand(0.06, 0.16); }
    this.sight = this.dumb ? 360 : this.genius ? 1100 : this.skilled ? 920 : 720;   // how far it notices other fish
    if (fish.boss) { this.genius = false; this.skilled = false; this.tier = 2; this.reaction = rand(0.35, 0.55); this.aimErr = rand(0.1, 0.2); this.aggro = rand(0.5, 0.8); }   // beatable
    fish.fast = this.genius;   // fights players at full precision: 60 Hz near them (markHot)
    this.wanderA = rand(0, TAU); this.retreatT = 0; this.fleeFrom = null; this.near = []; this.items = [];
    this.mode = 'forage';
  }
  setGoal(x, y) { this.goalX = x; this.goalY = y; }
  // a dead bot drops its references: its last query buffers (fish and food it saw) and targets.
  // Without this, dead bot -> old food -> item.from -> another dead fish -> its bot -> ... formed an endless chain
  // that the GC could never free (~100 MB/hour per room).
  release() { this.near.length = 0; this.items.length = 0; this.fleeFrom = null; this.mark = null; this.hold = null; }
  onStrike(victim) { if (this.f.scales < victim.scales) { this.retreatT = this.genius ? rand(0.3, 0.5) : rand(1.2, 2.0); this.fleeFrom = victim; } }
  update(dt) {
    const f = this.f; if (!f.alive) return;
    if (this.hold) {   // demo director (DEMO=1 only): swim slowly on a fixed heading, no thinking
      f.ctrl.angle = this.hold.a ?? f.angle; f.ctrl.throttle = this.hold.th ?? 0; f.ctrl.dash = false; f.ctrl.aim = f.angle; return;
    }
    this.t -= dt; this.retreatT -= dt; this.avT -= dt;
    let thought = false;
    if (this.t <= 0) { this.t = this.reaction * (this.genius ? 1 : reactSizeK(f.R)); this.think(); thought = true; }   // a genius doesn't get sluggish with size
    // steering (goal + rock / wall avoidance) is refreshed every 0.1 s or after a new decision, not every tick:
    // the rock search was ~10% of the whole simulation
    if (thought || !(this.avT > 0)) { this.avT = 0.1; this.avA = this.avoid(Math.atan2(this.goalY - f.y, this.goalX - f.x)); }
    f.ctrl.angle = this.avA; f.ctrl.throttle = 1; f.ctrl.dash = this.dash; f.ctrl.aim = f.angle;
    if (this.genius && !f.boss) this.reflex();
  }
  // genius only, every tick: a bigger fish's spear tip closing in on my belly -> slip sideways out of its line at full boost
  reflex() {
    const f = this.f, bl = f.hb.belly;
    for (const o of this.near) {
      if (o === f || !o.alive || o.scales <= f.scales) continue;
      const reach = o.R * snoutK(o.R) + f.R * 2 + 160;
      if (dist2(o.x, o.y, f.x, f.y) > reach * reach) continue;
      const tip = o.hb.tip, dx = bl.x - tip.x, dy = bl.y - tip.y, d = hyp(dx, dy) || 1;
      const closing = Math.max(0, ((o.vx - f.vx) * dx + (o.vy - f.vy) * dy) / d);   // how fast the tip comes at my belly
      if (d > f.R * 1.3 + 120 + closing * 0.6) continue;   // early: ~0.6 s ahead (tuned in a bot-only sim, see GENIUS_BOT_CHANCE)
      const ox = Math.cos(o.angle), oy = Math.sin(o.angle);
      const side = (f.x - o.x) * -oy + (f.y - o.y) * ox >= 0 ? 1 : -1;               // which side of its spear line I am on
      const a = Math.atan2(oy, ox) + side * Math.PI * 0.3;                             // out of its line, swimming the way it swims (54 deg off)
      f.ctrl.angle = this.avoid(a); f.ctrl.dash = f.canBoost(); this.t = Math.min(this.t, 0.05);
      return;
    }
  }
  // where to steer to stab o's belly: straight at it when already on the belly side,
  // otherwise to a point out past the belly side first (a stab through the back no longer counts)
  bellyApproach(o) {
    const f = this.f, b = o.hb.belly, n = o.bellyNormal();
    const side = (f.x - o.x) * n.x + (f.y - o.y) * n.y;
    if (side > o.R * 0.3) return b;
    const k = o.R * 1.6 + f.R * snoutK(f.R);
    return { x: b.x + n.x * k, y: b.y + n.y * k };
  }
  avoid(a) {
    const f = this.f, g = this.g, look = f.R * 3 + 110;
    const px = f.x + Math.cos(a) * look, py = f.y + Math.sin(a) * look;
    for (const r of g.rocksNear(f.x, f.y, look + f.R * 1.3 + 30)) {
      const rr = r.hitR + f.R * 1.3 + 30;
      if (dist2(px, py, r.x, r.y) < rr * rr || dist2(f.x, f.y, r.x, r.y) < rr * rr) {
        const toR = Math.atan2(r.y - f.y, r.x - f.x);
        const side = angDiff(toR, a) > 0 ? 1 : -1;
        a = toR + side * Math.PI * 0.58;
        break;
      }
    }
    let vx = Math.cos(a), vy = Math.sin(a); const m = 260, Z = g.zone;
    const lx = f.x - Z.x0, hx = Z.x1 - f.x, ly = f.y - Z.y0, hy = Z.y1 - f.y;
    if (lx < m) vx += (m - lx) / m * 2.2; if (hx < m) vx -= (m - hx) / m * 2.2;
    if (ly < m) vy += (m - ly) / m * 2.2; if (hy < m) vy -= (m - hy) / m * 2.2;
    return Math.atan2(vy, vx);
  }
  // the big human this genius goes after: the current one while still valid (no flip-flopping), else the nearest free one
  pickMark() {
    const f = this.f, list = this.g.bigHumans || [], R2 = (this.sight * 1.2) ** 2;
    let m = this.mark;
    if (m && (!m.alive || m.scales < MARK_SCALES || dist2(f.x, f.y, m.x, m.y) > R2)) m = null;
    if (!m) {
      let bd = this.sight * this.sight;
      for (const h of list) {
        if (h.hunters >= MARK_MAX) continue;
        const d = dist2(f.x, f.y, h.x, h.y); if (d < bd) { bd = d; m = h; }
      }
      if (m) m.hunters++;
    }
    return (this.mark = m);
  }
  think() {
    const f = this.f, g = this.g;
    const dumb = this.dumb, genius = this.genius, sight = this.sight;
    const near = g.fishGrid.query(f.x, f.y, sight, this.near);
    let threat = null, threatD = 1e9, prey = null, preyS = 0, belly = null, bellyS = 0, bellyThreat = null, shooter = null;
    // genius: keep (or pick) a big human to go after; it outranks every other target below
    const mark = genius && !f.boss ? this.pickMark() : null;
    for (const o of near) {
      if (o === f || !o.alive) continue;
      const dx = o.x - f.x, dy = o.y - f.y, d = hyp(dx, dy) || 1;
      if (d > sight) continue;
      const ox = Math.cos(o.angle), oy = Math.sin(o.angle);
      const oFacing = (-dx * ox - dy * oy) / d; // how much o points at me
      // bigger fish hunting me
      if (o.scales > f.scales && f.iframes < 0.3) {
        // vs the player, a genius only backs off when it is really inside the spear reach and in its line
        // a player has to get a bit closer than a bot before it runs (BOT_VS_HUMAN.danger)
        const dk = o.isPlayer ? BOT_VS_HUMAN.danger : 1;
        // a genius (since 2026-12-19) runs early from anyone, players included: wider than the others, no softness vs players
        const danger = genius ? (d < 300 + o.R * (snoutK(o.R) + 1.5) && oFacing > 0.3) || d < o.R * 2.6 + f.R * 2 + 90
                              : (d < (200 + o.R * 3) * dk && oFacing > 0.45) || d < (o.R * 2 + f.R * 2 + 50) * dk;
        if (danger && d < threatD) { threat = o; threatD = d; }
      }
      // anyone towing a torpedo pointed at me
      if (o.towed && d < 620 && oFacing > 0.9 && o.towed.value >= f.scales * 0.4) shooter = o;
      if (this.harmless) continue;   // only notices threats
      // I'm bigger: hunt
      if (f.scales > o.scales && o.iframes <= 0.2) {
        const s = (o.scales + 2) / (d + 60) * this.aggro * (o.isPlayer ? (genius ? BOT_VS_HUMAN.geniusFocus : BOT_VS_HUMAN.hunt) : 1);
        if (s > preyS) { preyS = s; prey = o; }
      }
      // I'm smaller: opportunistic belly strike
      if (f.scales >= 1 && f.scales < o.scales && o.iframes <= 0.2 && d < (genius ? 900 : 520)) {
        const bn = o.bellyNormal();
        const exposed = ((f.x - o.x) * bn.x + (f.y - o.y) * bn.y) / d;
        // a genius does not wait for the player to open up: it circles round to the belly (bellyApproach)
        if ((genius && o.isPlayer) || (exposed > 0.15 && oFacing < (genius ? 0.6 : 0.35))) {
          const s = Math.min(f.scales, o.scales) / (d + 60) * this.aggro * (1 + Math.max(0, exposed)) * (o.isPlayer ? (genius ? BOT_VS_HUMAN.geniusFocus : BOT_VS_HUMAN.hunt) : 1);
          if (s > bellyS) { bellyS = s; belly = o; }
        }
      }
      // big fish: a small striker is lining up on my belly -> turn and face it
      if (o.scales < f.scales && o.scales >= 1 && d < (genius ? 450 : 320)) {
        const bn = f.bellyNormal();
        const onBellySide = (dx * bn.x + dy * bn.y) / d;
        // vs a player it only notices in time some of the time (checked again on each think)
        // and the bigger it is, the more often it misses the striker (guard chance / reactSizeK: a 300-scale bot guards ~70% as often)
        if (onBellySide > 0.2 && oFacing > 0.5 && (genius || Math.random() < (o.isPlayer ? BOT_VS_HUMAN.guard : 1) / reactSizeK(f.R))) bellyThreat = o;   // a genius always guards
      }
    }
    if (mark) {   // set here so it outranks every other target found in the loop above
      if (f.scales > mark.scales) { if (mark.iframes <= 0.2) { prey = mark; preyS = 1e9; } }
      else if (f.scales >= 1 && mark.iframes <= 0.2) { belly = mark; bellyS = 1e9; }
    }
    this.dash = false;
    // 1) dodge incoming torpedoes (dumb bots don't)
    if (!dumb) for (const t of g.firedTorps) {
      if (t.state !== 'FIRED' || t.owner === f) continue;
      const dx = f.x - t.x, dy = f.y - t.y, tr = genius ? 700 : 480; if (dx * dx + dy * dy > tr * tr) continue;
      const sp = hyp(t.vx, t.vy) || 1;
      if ((dx * t.vx + dy * t.vy) / sp < 0) continue;
      const nx = -t.vy / sp, ny = t.vx / sp, side = (dx * nx + dy * ny);
      if (Math.abs(side) < f.R * 2 + t.r + 24) {
        const sg = side >= 0 ? 1 : -1;
        this.setGoal(f.x + nx * sg * 320, f.y + ny * sg * 320); this.dash = genius ? f.canBoost() : f.fuel > 0.12; return;
      }
    }
    // 2) fire if an enemy is lined up in front
    if (f.towed) {
      for (const o of near) {
        if (o === f || !o.alive || o.iframes > 0.3) continue;
        const d = hyp(o.x - f.x, o.y - f.y);
        if (d > TORPEDO_RANGE - 20 || d < 30) continue;
        const tol = Math.atan2(o.R * 0.85, d) + 0.04;
        if (Math.abs(angDiff(f.angle, Math.atan2(o.y - f.y, o.x - f.x))) < tol) { f.ctrl.fire = true; break; }
      }
    }
    // 3) flee from bigger threats / torpedo shooters
    const runFrom = threat || shooter;
    if (runFrom && (genius || !(bellyS > 0 && belly === runFrom && runFrom !== shooter))) {   // a genius never gambles on a belly strike
      const ax = f.x - runFrom.x, ay = f.y - runFrom.y, d = hyp(ax, ay) || 1;
      // run away, slightly sideways so we leave its spear line
      const side = angDiff(runFrom.angle, Math.atan2(-ay, -ax)) > 0 ? 1 : -1;
      const a = Math.atan2(ay, ax) + side * (genius ? 1.25 : 0.5);   // genius: slips sideways out of the spear line
      this.setGoal(f.x + Math.cos(a) * 400, f.y + Math.sin(a) * 400);
      this.dash = genius ? d < 500 && f.canBoost() : !dumb && d < 280 && f.fuel > 0.15;
      return;
    }
    if (this.retreatT > 0 && this.fleeFrom && this.fleeFrom.alive) {
      const ax = f.x - this.fleeFrom.x, ay = f.y - this.fleeFrom.y, d = hyp(ax, ay) || 1;
      this.setGoal(f.x + ax / d * 400, f.y + ay / d * 400); this.dash = !dumb && f.fuel > 0.2; return;
    }
    this.fleeFrom = null;   // done fleeing (or it died): let it go
    // 4) big fish turns its spear to face a belly-striker (dumb bots leave their belly open)
    if (bellyThreat && !dumb && !f.boss) { this.setGoal(bellyThreat.x, bellyThreat.y); this.dash = false; return; }
    // 5) torpedo in tow: line up on the most valuable target in range
    if (f.towed) {
      let best = null, bs = 0;
      for (const o of near) {
        if (o === f || !o.alive) continue;
        const d = hyp(o.x - f.x, o.y - f.y); if (d > 720) continue;
        const s = (Math.min(o.scales, f.towed.value) + 1) / (d + 100) * (o === mark ? 3 : 1);
        if (s > bs) { bs = s; best = o; }
      }
      if (best) {
        const lead = hyp(best.x - f.x, best.y - f.y) / TORPEDO_SPEED;
        this.setGoal(best.x + best.vx * lead + rand(-1, 1) * this.aimErr * 200, best.y + best.vy * lead + rand(-1, 1) * this.aimErr * 200);
        return;
      }
    }
    // 6) small fish: dash into an exposed belly
    if (belly && bellyS * 1.4 > preyS) {
      const b = this.bellyApproach(belly);
      const d = hyp(b.x - f.x, b.y - f.y);
      const lead = genius ? Math.min(0.7, d / Math.max(150, f.lastSpeed || 150)) : 0.2;   // genius: intercept where it will be
      this.setGoal(b.x + belly.vx * lead, b.y + belly.vy * lead);
      this.dash = genius ? d < 520 + f.R * 2 && f.fuel > 0.08 : d < 240 + f.R * 2 && f.fuel > 0.25;
      return;
    }
    // 7) big fish: hunt smaller fish (aim at their belly)
    if (prey && preyS > (genius ? 0.0008 : 0.0035)) {
      const b = this.bellyApproach(prey);
      const d = hyp(b.x - f.x, b.y - f.y);
      if (d < (genius ? (prey === mark ? this.sight * 1.2 : 1100) : 650)) {
        const lead = genius ? Math.min(0.7, d / Math.max(150, f.lastSpeed || 150)) : 0.25;
        this.setGoal(b.x + prey.vx * lead, b.y + prey.vy * lead);
        this.dash = genius ? d < 520 + f.R * 2 && f.fuel > 0.08 : d < 230 + f.R * 2 && f.fuel > 0.3;
        return;
      }
    }
    // 8) grab a torpedo we can tow
    if (!f.towed && f.scales >= 2 && !this.harmless) {
      let best = null, bs = 0;
      for (const t of g.torpGrid.query(f.x, f.y, 950, g.tmpT)) {
        if (t.dead || t.state !== 'IDLE' || t.value > f.scales) continue;
        const d = hyp(t.x - f.x, t.y - f.y); if (d > 950) continue;
        const s = (t.value + 4) / (d + 120);
        if (s > bs) { bs = s; best = t; }
      }
      if (best && bs > 0.012) { this.setGoal(best.x, best.y); return; }
    }
    // 8b) bosses patrol the ring around the whirlpool (where players gather) instead of drifting off
    if (f.boss) {
      const w = g.whirl, dx = f.x - w.x, dy = f.y - w.y, d = hyp(dx, dy) || 1;
      if (d > w.r * 2.6 || d < w.r * 0.9) { const a = Math.atan2(dy, dx) + 0.5; this.setGoal(w.x + Math.cos(a) * w.r * 1.7, w.y + Math.sin(a) * w.r * 1.7); return; }
    }
    // 9) forage: scale orbs > rich plankton > plankton
    const items = g.itemGrid.query(f.x, f.y, 480, this.items);
    let best = null, bs = 0;
    for (const it of items) {
      if (it.dead) continue;
      const d = hyp(it.x - f.x, it.y - f.y);
      const s = (it.kind === 'orb' ? it.value * 12 : it.value) / (d + 40);
      if (s > bs) { bs = s; best = it; }
    }
    if (best) { this.setGoal(best.x, best.y); return; }
    // 10) wander, with a pull towards the rich whirlpool
    this.wanderA += rand(-0.6, 0.6);
    if (Math.random() < 0.25) { const w = g.whirl; this.setGoal(w.x + rand(-300, 300), w.y + rand(-300, 300)); }
    else this.setGoal(f.x + Math.cos(this.wanderA) * 400, f.y + Math.sin(this.wanderA) * 400);
  }
}


/* =====================================================================
   World: the authoritative simulation of one room (runs on the server).
   Visual / audio side effects are not drawn here: they are queued as events
   ({t: type, x, y, ...}) and the server forwards each one to the clients that
   can see (x, y), or only to one player when the event has `to: fishId`.
   ===================================================================== */
export class World {
  constructor() {
    this.time = 0;
    this.fish = []; this.bots = []; this.items = []; this.torpedoes = []; this.rocks = []; this.respawns = [];
    this.views = [];   // players' view rectangles {x0, y0, x1, y1}, set by the server room each tick (freeSpot hides new bots)
    this.rareQueue = []; this.rareT = RARE_RESEED_EVERY;   // scarce species waiting for the next spawning bots
    this.fishGrid = new SpatialHash(256); this.itemGrid = new SpatialHash(128);
    this.tmp = []; this.tmp2 = []; this.rockTmp = []; this.deadItems = 0; this.itemCount = 0; this.planktonCount = 0; this.foodValue = 0;
    this.maxR = 0; this.maxReach = 0;
    this.whirl = { x: WORLD.w / 2, y: WORLD.h / 2, r: 1300, rot: 0 };
    this.torpedoTimer = 0; this.tickN = 0; this.firedTorps = []; this.torpGrid = new SpatialHash(512); this.tmpT = [];
    this.events = [];       // visual / audio events produced this tick (cleared by the server after sending)
    this.feed = [];         // kill feed entries produced this tick (broadcast to the whole room)
    this.deaths = [];       // humans that died this tick: { fish, killer, how }
    this._fid = 0; this._tid = 0;
    this.zone = { side: 0, target: 0 }; this.setZone(zoneSide(0)); this.zone.target = this.zone.side;
    this.zoneWait = 0; this.sweepI = 0;
    this.frenzy = null; this.frenzyT = FRENZY_FIRST;   // food rain: current one, and seconds (with players) to the next
    this.king = null;                                   // the #1 fish (set by the room with the leaderboard): carries the bounty
    this.buildWorld();
  }

  /* ---------- ids (u16 on the wire, never 0, never reused while alive) ---------- */
  newFishId() {
    for (;;) { this._fid = this._fid % 65000 + 1; const id = this._fid; if (!this.fish.some(f => f.id === id)) return id; }
  }
  newTorpedoId() {
    for (;;) { this._tid = this._tid % 65000 + 1; const id = this._tid; if (!this.torpedoes.some(t => t.id === id)) return id; }
  }

  /* ---------- rocks never move: one static grid, built the first time it is needed ---------- */
  // rocks whose centre is within reach + the biggest rock radius of (x, y): callers still test the exact distance
  rocksNear(x, y, reach) {
    if (!this.rockGrid || this.rockGrid.n !== this.rocks.length) {
      this.rockGrid = new SpatialHash(512); this.rockGrid.n = this.rocks.length; this.rockMaxR = 0;
      for (const r of this.rocks) { this.rockGrid.insert(r); this.rockMaxR = Math.max(this.rockMaxR, r.hitR); }
      // clearance map: for every 256 px cell, a lower bound of (distance to a rock's centre - its hitR) anywhere in the cell.
      // Most of the sea is far from every rock, so most calls (every fish, every tick) return at once without a grid query.
      const C = 256, cols = Math.ceil(WORLD.w / C), rows = Math.ceil(WORLD.h / C), half = C * Math.SQRT1_2;
      const cl = this.rockClear = new Float32Array(cols * rows); this.rockClearCols = cols; this.rockClearRows = rows;
      for (let gx = 0; gx < cols; gx++) for (let gy = 0; gy < rows; gy++) {
        const px = (gx + 0.5) * C, py = (gy + 0.5) * C; let m = Infinity;
        for (const r of this.rocks) { const d = hyp(px - r.x, py - r.y) - r.hitR - half; if (d < m) m = d; }
        cl[gx * rows + gy] = m - 1;                                    // -1: float32 rounding can never make it too generous
      }
    }
    const out = this.rockTmp;
    if (x >= 0 && y >= 0 && x < WORLD.w && y < WORLD.h && this.rockClear[((x / 256) | 0) * this.rockClearRows + ((y / 256) | 0)] >= reach) { out.length = 0; return out; }
    return this.rockGrid.query(x, y, reach + this.rockMaxR + 1, out);
  }

  /* ---------- food bookkeeping (items stay in itemGrid between ticks) ---------- */
  // this.items holds only the items that need a per-tick update (drifting, dissolving, spinning in the whirlpool).
  // Resting plankton (most of the 40k+) live only in itemGrid and cost nothing per tick.
  addItem(it) {
    this.itemGrid.add(it); this.itemCount++; this.foodValue += foodWorth(it);
    if ((it.kind === 'orb' || it.spill) && it.born === undefined) it.born = this.time;
    if (it.kind !== 'orb' && !it.ttl) this.planktonCount++;
    const dx = it.x - this.whirl.x, dy = it.y - this.whirl.y, wr = this.whirl.r + 50;
    if (it.kind === 'orb' || it.ttl || it.vx || it.vy || dx * dx + dy * dy < wr * wr) { it.active = true; this.items.push(it); }
  }
  killItem(it) {
    it.dead = true; this.itemGrid.remove(it); this.itemCount--; this.foodValue -= foodWorth(it);
    if (it.kind !== 'orb' && !it.ttl) this.planktonCount--;
    if (it.active) this.deadItems++;
  }

  /* ---------- events ---------- */
  fx(t, x, y, data) { const e = { t, x: Math.round(x), y: Math.round(y) }; if (data) Object.assign(e, data); this.events.push(e); }
  tell(f, t, data) { if (!f.isPlayer) return; const e = { t, to: f.id }; if (data) Object.assign(e, data); this.events.push(e); }

  /* ---------- the playable zone (grows / shrinks with the players, see ZONE_MIN) ---------- */
  setZone(side) {
    const Z = this.zone, h = side / 2;
    Z.side = side; Z.x0 = this.whirl.x - h; Z.x1 = this.whirl.x + h; Z.y0 = this.whirl.y - h; Z.y1 = this.whirl.y + h;
  }
  zoneFrac() { return (this.zone.side / WORLD.w) ** 2; }
  fishCap() { return MAX_FISH; }            // always a full room, whatever the zone size
  bossCap() { return BOSS_COUNT; }
  torpTarget() { return TORPEDO_TARGET; }
  inZone(x, y, m = 0) { const Z = this.zone; return x > Z.x0 + m && x < Z.x1 - m && y > Z.y0 + m && y < Z.y1 - m; }
  updateZone(dt) {
    const Z = this.zone;
    if (this.tickN % 60 === 0) Z.target = zoneSide(this.humanCount());
    if (Z.target > Z.side) { this.zoneWait = 0; this.setZone(Math.min(Z.target, Z.side + ZONE_GROW * dt)); }
    else if (Z.target < Z.side) { this.zoneWait += dt; if (this.zoneWait > ZONE_SHRINK_WAIT) this.setZone(Math.max(Z.target, Z.side - ZONE_SHRINK * dt)); }
    else this.zoneWait = 0;
    // food left outside the zone after it shrinks: swept away a few grid cells per tick (a full pass takes ~20 s)
    if (Z.side < WORLD.w) {
      const g = this.itemGrid, n = g.cells.length;
      for (let k = 0; k < 48; k++) {
        const a = g.cells[this.sweepI = (this.sweepI + 1) % n];
        for (let j = a.length - 1; j >= 0; j--) { const it = a[j]; if (!this.inZone(it.x, it.y)) this.killItem(it); }
      }
    }
    const cap = this.fishCap();
    // too many fish for the zone: a bot far from every player quietly leaves (4 per second)
    if (this.tickN % 15 === 0 && this.fish.length > cap) {
      const humans = this.fish.filter(f => f.isPlayer && f.alive), bossOK = this.bossCount() > this.bossCap();
      let best = null, bestD = 2600 * 2600;
      for (const b of this.bots) {
        const f = b.f; if (!f.alive || (f.boss && !bossOK)) continue;
        let d = Infinity; for (const h of humans) d = Math.min(d, dist2(f.x, f.y, h.x, h.y));
        if (d > bestD) { bestD = d; best = f; }
      }
      if (best) { if (best.towed) this.detachTorpedo(best, false); best.alive = false; }
    }
    // more room: queue bots to fill it
    if (this.tickN % 60 === 30) {
      const need = cap - this.fish.length - this.respawns.length;
      for (let i = 0; i < Math.min(need, 40); i++) this.respawns.push({ t: rand(0.2, 3) });
    }
  }
  /* ---------- food rain (FRENZY_*): a circle near the players rains gold pellets ---------- */
  updateFrenzy(dt) {
    if (this.noFrenzy) return;   // demo director server (DEMO=1): no food rain in the middle of a trailer
    if (!this.frenzy) {
      if (!this.fish.some(f => f.isPlayer && f.alive) || (this.frenzyT -= dt) > 0) return;   // no array per tick
      const humans = this.fish.filter(f => f.isPlayer && f.alive);
      // between the players (their average position), and a swim away from a lone player
      let mx = 0, my = 0; for (const h of humans) { mx += h.x; my += h.y; } mx /= humans.length; my /= humans.length;
      let spot = null;
      for (let tries = 0; tries < 30 && !spot; tries++) {
        const a = rand(0, TAU), d = humans.length > 1 ? rand(0, 900) : rand(1800, 2800);
        const x = mx + Math.cos(a) * d, y = my + Math.sin(a) * d;
        if (!this.inZone(x, y, FRENZY_R + 300)) continue;
        if (this.rocksNear(x, y, 200).some(r => dist2(x, y, r.x, r.y) < (r.hitR + 200) ** 2)) continue;
        spot = { x, y };
      }
      if (!spot) { this.frenzyT = 10; return; }
      this.frenzy = { x: Math.round(spot.x), y: Math.round(spot.y), r: FRENZY_R, t: -FRENZY_WARN, acc: 0 };
      return;
    }
    const fz = this.frenzy;
    fz.t += dt;
    if (fz.t >= FRENZY_DUR) { this.frenzy = null; this.frenzyT = FRENZY_EVERY; return; }
    if (fz.t < 0) return;
    for (fz.acc += FRENZY_RATE * dt; fz.acc >= 1; fz.acc--) {
      const a = rand(0, TAU), d = Math.sqrt(Math.random()) * fz.r, x = fz.x + Math.cos(a) * d, y = fz.y + Math.sin(a) * d;
      if (this.itemCount >= FOOD_HARD || this.rocksNear(x, y, 0).some(r => dist2(x, y, r.x, r.y) < r.hitR * r.hitR)) continue;
      this.addItem(new Plankton(x, y, true));
    }
  }
  // a new player: near another player (a short swim away, facing them) so friends meet; null when alone
  spotNearPlayers() {
    const others = this.fish.filter(f => f.isPlayer && f.alive);
    if (!others.length) return null;
    for (let tries = 0; tries < 40; tries++) {
      const o = pick(others), a = rand(0, TAU), d = rand(1500, 2600);
      const x = o.x + Math.cos(a) * d, y = o.y + Math.sin(a) * d;
      if (!this.inZone(x, y, 400) || others.some(h => dist2(x, y, h.x, h.y) < 1200 * 1200)) continue;
      if (this.rocksNear(x, y, 120).some(r => dist2(x, y, r.x, r.y) < (r.hitR + 120) ** 2)) continue;
      if (this.fish.some(f => f.alive && !f.isPlayer && f.scales > 8 && dist2(x, y, f.x, f.y) < 600 * 600)) continue;
      return { x, y, face: Math.atan2(o.y - y, o.x - x) };
    }
    return null;
  }
  // a little clump of food right in front of a new fish: a few seconds of eating unlock boost and the smallest torpedo
  starterFood(f) {
    const cx = f.x + Math.cos(f.angle) * 190, cy = f.y + Math.sin(f.angle) * 190, hue = pick(PLANKTON_HUES);
    for (let i = 0; i < 8; i++) {
      const a = rand(0, TAU), d = i === 0 ? 0 : rand(12, 60), x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d;
      if (!this.inZone(x, y, 20) || this.rocksNear(x, y, 0).some(r => dist2(x, y, r.x, r.y) < r.hitR * r.hitR)) continue;
      const p = new Plankton(x, y, false); p.h = hue + rand(-10, 10); this.addItem(p);
    }
  }

  /* ---------- world setup ---------- */
  buildWorld() {
    const W = WORLD.w, H = WORLD.h, cx = W / 2, cy = H / 2;
    // coral rocks: a ring around the whirlpool, plus more scattered over the arena
    const n = 7, off = rand(0, TAU);
    for (let i = 0; i < n; i++) {
      const a = off + i / n * TAU + rand(-0.25, 0.25), d = rand(1900, 2900);
      this.rocks.push(new Rock(cx + Math.cos(a) * d, cy + Math.sin(a) * d, rand(140, 260), randi(1, 1e9)));
    }
    for (let tries = 0, extra = Math.round(7 * (AREA_K - 1)); tries < 8000 && extra > 0; tries++) {
      const x = rand(500, W - 500), y = rand(500, H - 500);
      if (dist2(x, y, cx, cy) < 3200 * 3200) continue;
      if (this.rocks.some(r => dist2(x, y, r.x, r.y) < 1100 * 1100)) continue;
      this.rocks.push(new Rock(x, y, rand(140, 280), randi(1, 1e9))); extra--;
    }
    // the zone starts small (no players yet) but holds the full room: all the food, torpedoes and fish
    const target = PLANKTON_TARGET;
    for (let tries = 0; this.planktonCount < target && tries < target * 2; tries++) this.spawnPlankton();
    this.foodGoal = this.foodValue;                                   // the amount of food the sea keeps from now on
    for (let i = 0, n = this.torpTarget(); i < n; i++) this.spawnTorpedo();
    // bots with a spread of starting sizes so the world feels alive immediately
    const nBoss = this.bossCap(), nBots = this.fishCap() - 1;
    for (let i = 0; i < nBoss; i++) this.spawnBoss();
    const dist = [];
    for (let i = 0; i < nBots - nBoss; i++) {
      const r = i / nBots;
      dist.push(r < 0.4 ? randi(0, 9) : r < 0.68 ? randi(10, 24) : r < 0.83 ? randi(25, 49) : r < 0.9 ? randi(50, 110) : randi(160, 340));
    }
    const names = BOT_NAMES.slice().sort(() => Math.random() - 0.5);
    dist.forEach((s, i) => this.spawnBot(s, names[i % names.length]));
    // one bot (never a boss) of each scarce species, once: when it dies, a common bot takes its place
    const pool = this.bots.filter(b => !b.f.boss).sort(() => Math.random() - 0.5);
    BOT_RARE.forEach((st, i) => { if (pool[i]) pool[i].f.style = st; });
  }
  // hide > 0: also at least `hide` px outside every player's view (this.views, set by the server room each tick), so
  // nobody sees a bot appear out of nowhere; if no such spot turns up, the one farthest from all views
  freeSpot(margin = 150, avoidBig = 0, hide = 0) {
    let best = null, bestGap = -1;
    for (let tries = 0; tries < (hide ? 80 : 40); tries++) {
      const Z = this.zone, x = rand(Z.x0 + margin, Z.x1 - margin), y = rand(Z.y0 + margin, Z.y1 - margin);
      if (this.rocksNear(x, y, 80).some(r => dist2(x, y, r.x, r.y) < (r.hitR + 80) ** 2)) continue;
      if (avoidBig && this.fish.some(f => f.scales > avoidBig && dist2(x, y, f.x, f.y) < 500 * 500)) continue;
      if (avoidBig && dist2(x, y, this.whirl.x, this.whirl.y) < 600 * 600) continue;
      if (hide) { const gap = this.viewGap(x, y); if (gap < hide) { if (gap > bestGap) { bestGap = gap; best = { x, y }; } continue; } }
      return { x, y };
    }
    if (best) return best;
    const Z = this.zone; return { x: rand(Z.x0 + margin, Z.x1 - margin), y: rand(Z.y0 + margin, Z.y1 - margin) };
  }
  // distance from (x, y) to the nearest player's view rectangle (0 inside one; Infinity with no players)
  viewGap(x, y) {
    let g = Infinity;
    for (const v of this.views || []) {
      const dx = Math.max(v.x0 - x, 0, x - v.x1), dy = Math.max(v.y0 - y, 0, y - v.y1), d = Math.hypot(dx, dy);
      if (d < g) g = d;
    }
    return g;
  }
  // one gold pellet in the whirlpool, or a clump of 2-5 big pellets touching each other; returns how many were added
  spawnPlankton() {
    const inRock = (x, y) => this.rocksNear(x, y, 0).some(r => dist2(x, y, r.x, r.y) < r.hitR * r.hitR);
    if (Math.random() < RICH_CHANCE) {
      const a = rand(0, TAU), d = Math.sqrt(Math.random()) * this.whirl.r * 0.95, x = this.whirl.x + Math.cos(a) * d, y = this.whirl.y + Math.sin(a) * d;
      if (inRock(x, y)) return 0;
      this.addItem(new Plankton(x, y, true)); return 1;
    }
    const Z = this.zone, cx = rand(Z.x0 + 80, Z.x1 - 80), cy = rand(Z.y0 + 80, Z.y1 - 80);
    if (inRock(cx, cy)) return 0;
    const n = randi(2, 5), spread = 8 + n * 4, hue = pick(PLANKTON_HUES);
    let added = 0;
    for (let i = 0; i < n; i++) {
      const a = rand(0, TAU), d = i === 0 ? 0 : Math.sqrt(Math.random()) * spread;
      const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d;
      if (inRock(x, y)) continue;
      const p = new Plankton(x, y, false); p.h = hue + rand(-10, 10);   // a clump shares a colour
      this.addItem(p); added++;
    }
    return added;
  }
  spawnTorpedo() {
    const tot = TORPEDO_VALUES.reduce((s, v) => s + v[1], 0);
    let r = Math.random() * tot, val = TORPEDO_VALUES[0][0];
    for (const [v, w] of TORPEDO_VALUES) { if ((r -= w) <= 0) { val = v; break; } }
    const p = this.freeSpot(120);
    this.torpedoes.push(new Torpedo(this.newTorpedoId(), p.x, p.y, val));
  }
  spawnBoss() {
    const used = new Set(this.fish.map(f => f.name));
    const name = BOSS_NAMES.find(n => !used.has(n)) || pick(BOSS_NAMES);
    const f = this.spawnBot(randi(BOSS_SCALES[0], BOSS_SCALES[1]), name, true);
    f.bossSize = f.scales;                              // it slowly heals back to this size (see update)
    // start on the ring around the whirlpool, away from players
    for (let tries = 0; tries < 20; tries++) {
      const a = rand(0, TAU), d = this.whirl.r * rand(1.3, 2.4);
      const x = this.whirl.x + Math.cos(a) * d, y = this.whirl.y + Math.sin(a) * d;
      if (this.fish.some(o => o.isPlayer && dist2(o.x, o.y, x, y) < 1500 * 1500)) continue;
      f.x = x; f.y = y; f.computeHB(); break;
    }
    return f;
  }
  bossCount() { let n = 0; for (const f of this.fish) if (f.alive && f.boss) n++; return n; }
  reseedRare() {
    const worn = new Set(this.rareQueue);
    for (const f of this.fish) if (f.alive) worn.add(f.style);   // bots and players alike: a player's species stays unique
    const missing = BOT_RARE.filter(s => !worn.has(s));
    for (let i = 0; i < RARE_RESEED_N && missing.length; i++) this.rareQueue.push(missing.splice(randi(0, missing.length - 1), 1)[0]);
  }
  spawnBot(scales, name, boss = false) {
    const hue = pick(SKIN_HUES) + rand(-12, 12);
    // a scarce species only if one is queued (room creation / reseedRare), else one of the 5 common ones;
    // a scarce fish starts mid-sized, so it lives long enough to be seen
    const rare = !boss && this.rareQueue.length > 0, style = rare ? this.rareQueue.pop() : pick(BOT_COMMON);
    if (rare) scales = Math.max(scales, randi(30, 80));
    // born out of every player's sight, by its own spear reach + a margin (the camera eases, views lag a little)
    const p = this.freeSpot(200, this.humanCount() ? Math.max(scales, 5) : 0, 500 + fishRadius(scales, 0) * 4);
    const f = new Fish(this, { name, hue, scales, x: p.x, y: p.y, style });
    f.boss = boss;
    if (boss) f.cos = { hat: 'hat_crown', spear: 'spear_gold', name: 'name_gold' };
    else if (Math.random() < 0.18) {        // some bots wear a store item or two
      f.cos = {};
      for (const slot of ['hat', 'trail', 'spear', 'kill']) if (Math.random() < 0.5) {
        const list = COSMETICS.filter(c => c.slot === slot && c.price > 0);
        f.cos[slot] = pick(list).id;
      }
    }
    f.progress = rand(0, scaleCost(scales) - 1);
    this.fish.push(f);
    this.bots.push(new BotController(f, this));
    return f;
  }

  /* ---------- humans joining / leaving ---------- */
  humanCount() { let n = 0; for (const f of this.fish) if (f.isPlayer && f.alive) n++; return n; }
  // a human takes a bot's slot when the room is full (the smallest bot quietly leaves)
  addHuman(name, hue, style) {
    if (this.fish.length >= this.fishCap()) {
      // the smallest bot nobody is looking at (a fish vanishing on screen would give the bots away), else the smallest
      let worst = null, unseen = null;
      for (const b of this.bots) {
        if (!b.f.alive) continue;
        if (!worst || b.f.scales < worst.f.scales) worst = b;
        if (this.viewGap(b.f.x, b.f.y) > 300 && (!unseen || b.f.scales < unseen.f.scales)) unseen = b;
      }
      if (unseen) worst = unseen;
      if (worst) { worst.f.alive = false; worst.release(); this.fish = this.fish.filter(f => f !== worst.f); this.bots = this.bots.filter(b => b !== worst); this.respawns.push({ t: rand(2, 4.5) }); }
    }
    const near = this.spotNearPlayers(), p = near || this.freeSpot(400, 3);
    const f = new Fish(this, { name, hue, style, scales: 3, x: p.x, y: p.y, isPlayer: true });
    // the player's rare fish stays unique: a bot wearing the same species turns into a Normal fish
    if (SPECIES_PRICE[f.style]) for (const b of this.bots) if (b.f.style === f.style) b.f.style = 0;
    f.angle = f.ctrl.angle = f.ctrl.aim = near ? near.face : Math.atan2(this.whirl.y - f.y, this.whirl.x - f.x);
    this.fish.push(f);
    this.starterFood(f);
    return f;
  }
  // a human disconnected: their fish dissolves into food, nobody gets the kill
  removeHuman(f) {
    if (f.alive) {
      this.dropOrbs(f.x, f.y, f.scales, f.hue, { R: f.R, flesh: Math.max(4, f.scales * 1.5 + f.progress / 2), along: { x: f.x, y: f.y, a: f.angle, len: f.R * (SNOUT + 1.3) } });
      if (f.towed) this.detachTorpedo(f, false);
      f.alive = false;
      this.fx('vanish', f.x, f.y, { R: Math.round(f.R), h: Math.round(f.hue) });
    }
    this.fish = this.fish.filter(o => o !== f);
  }

  /* ---------- helpers ---------- */
  applyCurrent(o, dt, strength) {
    const w = this.whirl, dx = o.x - w.x, dy = o.y - w.y, d2 = dx * dx + dy * dy;
    if (d2 > w.r * w.r) return;
    const d = Math.sqrt(d2) || 1, f = 1 - d / w.r;
    const nx = dx / d, ny = dy / d;
    o.vx += (-ny * 105 - nx * 50) * f * dt * strength;
    o.vy += (nx * 105 - ny * 50) * f * dt * strength;
  }
  onLevelChange(f, up) {
    if (up) this.fx('lvl', f.x, f.y, { id: f.id, R: Math.round(f.R) });
    this.tell(f, up ? 'lvlup' : 'lvldown', { L: f.level });
  }
  // Spill scales as food for everyone (slither-style). opts: from, dir, cone, R, along {x,y,a,len}, flesh
  dropOrbs(x, y, count, hue, opts = {}) {
    const R = opts.R || 16, Z = this.zone;
    const big = count >= 60 ? Math.min(4, 1 + (count - 60) / 250) : 1;      // 1 (small fish) .. 4 (a boss): a sea of food
    const launch = (o, speedK) => {
      let px = x + rand(-8, 8), py = y + rand(-8, 8);
      if (opts.jackpot) {
        // death "jackpot": everything blasts out of the body in every direction, far enough to start a scramble
        const a = rand(0, TAU), sp = (rand(180, 520) + R * 2.8) * speedK * rand(0.7, 1.15), r0 = rand(0, R * 0.8);
        o.x = clamp(x + Math.cos(a) * r0, Z.x0 + 10, Z.x1 - 10); o.y = clamp(y + Math.sin(a) * r0, Z.y0 + 10, Z.y1 - 10);
        o.vx = Math.cos(a) * sp; o.vy = Math.sin(a) * sp; o.from = opts.from ? opts.from.uid : 0;
        this.addItem(o); return;
      }
      if (opts.along) { const L = opts.along, k = rand(-0.5, 0.5) * L.len; px = L.x + Math.cos(L.a) * k + rand(-R, R) * 0.5; py = L.y + Math.sin(L.a) * k + rand(-R, R) * 0.5; }
      const a = opts.dir === undefined ? rand(0, TAU) : opts.dir + rand(-1, 1) * (opts.cone || 0.9);
      const sp = (rand(120, 340) + R * 2.2) * speedK * (big > 1 ? rand(0.6, Math.sqrt(big) * 1.25) : 1);
      o.x = clamp(px, Z.x0 + 10, Z.x1 - 10); o.y = clamp(py, Z.y0 + 10, Z.y1 - 10); o.vx = Math.cos(a) * sp; o.vy = Math.sin(a) * sp;
      o.from = opts.from ? opts.from.uid : 0;
      this.addItem(o);
    };
    // fewer, bigger pieces (each orb worth ~3 scales, each flesh pellet ~3 pellets) for the same total value:
    // fewer items to simulate, send and draw
    if (count > 0) {
      const n = opts.jackpot ? Math.min(count, JACKPOT_PIECES) : Math.min(Math.ceil(count / 3), Math.round(DROP_PIECES * big));
      const base = Math.floor(count / n); let rem = count - base * n;
      for (let i = 0; i < n; i++) {
        const v = base + (rem > 0 ? 1 : 0); if (rem > 0) rem--;
        launch(new ScaleOrb(x, y, v, hue), 1);
      }
    }
    const fleshTotal = Math.min(160 * big, Math.round(opts.flesh || 0));
    const nf = Math.min(Math.round(DROP_PIECES * big), Math.ceil(fleshTotal / (FOOD_MULT * 3)));
    for (let i = 0; i < nf; i++) {
      const p = new Plankton(x, y, false);
      p.value = Math.max(1, Math.round(fleshTotal / nf)); p.h = hue + rand(-15, 15); p.size = rand(6, 8) + Math.min(6, Math.sqrt(p.value) * 1.2); p.spill = true; p.born = this.time; p.ttl = 1;
      launch(p, rand(0.5, 1.05));
    }
  }
  kill(victim, killer, how, extra) {
    if (!victim.alive || victim.god) return;
    const lost = victim.scales;
    victim.alive = false;
    this.dropOrbs(victim.x, victim.y, lost, victim.hue, { R: victim.R, flesh: Math.max(4, lost * 1.5 + victim.progress / 2), jackpot: true });
    victim.scales = 0;
    if (victim.towed) this.detachTorpedo(victim, false);
    if (killer && killer !== victim) {
      killer.kills++; killer.extracted += lost;
      if (killer.isPlayer) {
        killer.multi = this.time - (killer.lastKillT ?? -1e9) <= MULTI_KILL_WINDOW ? (killer.multi || 1) + 1 : 1;
        killer.lastKillT = this.time;
        // the most impressive thing about this kill
        const k = victim.boss ? 'boss'
          : killer.multi >= 5 ? 'unstoppable' : killer.multi === 4 ? 'rampage' : killer.multi === 3 ? 'triple'
          : SPREE_STEPS[killer.kills] || (killer.multi === 2 ? 'double'
          : lost >= 100 && lost >= killer.scales * 2 ? 'giant' : null);
        if (k) this.tell(killer, 'streak', { k, n: killer.multi, kills: killer.kills, v: victim.name });
      }
    }
    this.fx('kill', victim.x, victim.y, { v: victim.id, k: killer ? killer.id : 0, R: Math.round(victim.R), h: Math.round(victim.hue), n: lost });
    if (lost >= FEAST_SCALES) this.fx('feast', victim.x, victim.y, { R: Math.round(victim.R), n: lost });
    // kill feed for the whole room: with hundreds of fish only kills that matter (a player involved, or a big fish down)
    if (victim.isPlayer || (killer && killer.isPlayer) || lost >= FEED_MIN_SCALES)
      this.feed.push({ k: killer ? killer.name : 'the deep', how, v: victim.name, ki: killer ? killer.id : 0, vi: victim.id });
    if (killer) this.tell(killer, 'elim', { x: Math.round(victim.x), y: Math.round(victim.y) });
    // bounty: a player took down the #1 fish
    if (victim === this.king) {
      this.king = null;
      if (killer && killer.isPlayer && killer !== victim && lost >= BOUNTY_MIN) {
        const n = bountyStars(lost); killer.bounty = (killer.bounty || 0) + n;
        this.tell(killer, 'bounty', { n, v: victim.name });
      }
    }
    if (victim.isPlayer) {
      // why you died, for the death screen: where the killer came from (relative to your heading) and how big it was
      let why = null;
      if (killer && killer !== victim) {
        const rel = Math.abs(angDiff(victim.angle, Math.atan2(killer.y - victim.y, killer.x - victim.x)));
        why = { dir: rel < 0.9 ? 'front' : rel > 2.2 ? 'behind' : 'side', ks: killer.scales, vs: lost, boost: victim.dashing ? 1 : 0, ...(extra || {}) };
      }
      this.deaths.push({ fish: victim, killer, how, why });
    }
    else this.respawns.push({ t: rand(2, 4.5) });
  }
  detachTorpedo(f, notify) {
    const t = f.towed; if (!t) return;
    t.state = 'IDLE'; t.owner = null; f.towed = null; t.bumpCD = 1;
    if (notify) this.tell(f, 'slip', { x: Math.round(t.x), y: Math.round(t.y) });
  }
  fireTorpedo(f) {
    const t = f.towed;
    if (!t) { if (f.needTextCD <= 0) { this.tell(f, 'notorp'); f.needTextCD = 0.8; } return; }
    const a = f.isPlayer ? f.ctrl.aim : f.angle;
    const c = Math.cos(a), s = Math.sin(a);
    f.towed = null;
    t.state = 'FIRED'; t.owner = f; t.angle = a; t.life = 0; t.travelled = 0;
    t.x = f.x + c * f.R * 1.2; t.y = f.y + s * f.R * 1.2;
    t.vx = c * TORPEDO_SPEED + f.vx * 0.3; t.vy = s * TORPEDO_SPEED + f.vy * 0.3;
    f.vx -= c * 70; f.vy -= s * 70;
    this.fx('fire', t.x, t.y, { a: +a.toFixed(3), id: f.id });
  }
  explode(t, target) {
    t.dead = true;
    const e = { v: t.value };
    if (target) {
      e.tx = Math.round(target.x); e.ty = Math.round(target.y - target.R * 2);
      if (target.iframes > 0) e.blocked = 1;
    }
    this.fx('boom', t.x, t.y, e);
    if (!target || target.iframes > 0 || target.god) return;
    const owner = t.owner;
    const loss = Math.min(t.value, target.scales);
    target.flash = 0.25;
    const sp = hyp(t.vx, t.vy) || 1;
    target.kvx += t.vx / sp * 320; target.kvy += t.vy / sp * 320;
    if (target.scales - t.value <= 0) { this.kill(target, owner, 'torpedoed', { tv: t.value }); return; }
    target.loseScales(t.value);
    this.dropOrbs(t.x, t.y, loss, target.hue, { from: target, R: target.R, dir: Math.atan2(t.vy, t.vx), cone: 1.3, flesh: loss });
    target.iframes = 0.8;
    if (owner) owner.extracted += loss;
  }

  /* ---------- combat & collisions ---------- */
  // cap: the most either fish may get. Without it the mass split x fishKB gives a small fish ~3.2x base against a big
  // one (a 250 poke -> ~800), so a small fish boosting next to a turning giant was flung away by its sweeping spear.
  // (nx, ny): the contact normal, pointing from A into B (a sweeping spear shoves sideways, a stab along the spear);
  // without it, centre to centre. The bounce goes into the knock drift (kvx, kvy): see KNOCK_DECAY.
  knock(A, B, base, hx, hy, cap = Infinity, nx, ny) {
    if (nx === undefined) {
      let dx = B.x - A.x, dy = B.y - A.y, d = hyp(dx, dy);
      if (d < 0.001) { dx = Math.cos(A.angle); dy = Math.sin(A.angle); d = 1; }
      nx = dx / d; ny = dy / d;
    }
    const mA = A.body, mB = B.body, tot = mA + mB;
    const iB = Math.min(cap, base * (2 * mA / tot) * fishKB(A.R)), iA = Math.min(cap, base * (2 * mB / tot) * fishKB(B.R));
    // a bounce, not a stacking push: each fish is brought up to at least its bounce speed away from the other, so knocks
    // repeating every 0.22 s (a giant's spear sweeping over a small fish) don't add up into a fling
    const vB = B.kvx * nx + B.kvy * ny, vA = -(A.kvx * nx + A.kvy * ny);
    if (vB < iB) { const k = iB - Math.max(0, vB); B.kvx += nx * k; B.kvy += ny * k; }
    if (vA < iA) { const k = iA - Math.max(0, vA); A.kvx -= nx * k; A.kvy -= ny * k; }
    if (hx !== undefined) this.fx('bump', hx, hy);
  }
  // world point -> B's local frame (+x = forward, +y = belly side)
  toLocal(B, x, y) {
    const c = Math.cos(B.angle), s = Math.sin(B.angle), dx = x - B.x, dy = y - B.y;
    const o = this._tl || (this._tl = [0, 0]); o[0] = dx * c + dy * s; o[1] = -dx * s + dy * c;   // reused: destructure at once
    return o;
  }
  // inside B's belly zone? (ellipse BELLY_ZONE: centre (0, 0.32R), radii 0.55R x 0.22R: the drawn
  // patch + 10%, about 20% longer and flatter than the original 0.46R x 0.27R, and it never sticks out of the body)
  inBelly(B, x, y) {
    const R = B.R, [lx, ly] = this.toLocal(B, x, y), ex = lx / (BELLY_ZONE.rx * R), ey = (ly - BELLY_ZONE.cy * R) / (BELLY_ZONE.ry * R);
    return ex * ex + ey * ey <= 1;
  }
  // true while A's spear point is legitimately on its way into B's belly patch: only then may it enter B's outline
  // geometry only, no cooldowns: the client tests the same (it can't know them). With the cooldowns here, a spear resting in
  // a belly turned solid for the 0.35 s after each nibble (attackCD / iframes) and was shoved out, then slid back in: the
  // fish jerked ~3x a second while the client kept it in. Wounding still waits for the cooldowns (checkStrike's canWound);
  // how deep it may sit is capped by BELLY_FLESH.
  spearMayEnter(A, B) {
    if (A._thruId === B.id) return false;   // came through its back: solid until it is out again (backPass)
    const n = B.bellyNormal();
    if (Math.cos(A.angle) * n.x + Math.sin(A.angle) * n.y >= BELLY_DOT) return false;
    const [tlx, tly] = this.toLocal(B, A.hb.tip.x, A.hb.tip.y);
    return tly > 0.0 && Math.abs(tlx) < (BELLY_ZONE.rx + 0.05) * B.R;
  }
  // Push budget (2026-12-19): in one tick a fish is shoved at most as fast as the other one's centre really comes at it,
  // plus PUSH_MAX px/s. A giant turning its head sweeps its spear tip at ~1000 px/s and its tail at ~600: before, a small
  // fish lying next to it took the whole overlap every tick and was dragged along at the sweep speed (measured: thrown
  // 518 px at up to 1300 px/s). A straight ram still pushes as before; a faster sweep now slides over the small fish
  // (a spear coming through from its back can't wound it: backPass).
  pushBudget(f, lim) {
    if (f._pbTick !== this.tickN) { f._pbTick = this.tickN; f._pbUsed = 0; }
    return Math.max(0, lim - f._pbUsed);
  }
  separate(A, B, nx, ny, depth) {
    const mA = A.body, mB = B.body, tot = mA + mB;
    let dA = depth * (mB / tot), dB = depth * (mA / tot);
    const dt = Math.max(A._dt || 0, B._dt || 0) || 1 / 60, close = (A.vx - B.vx) * nx + (A.vy - B.vy) * ny;   // > 0: A comes at B
    const lim = (Math.abs(close) + PUSH_MAX) * dt;
    dA = Math.min(dA, this.pushBudget(A, lim)); dB = Math.min(dB, this.pushBudget(B, lim));
    A._pbUsed += dA; B._pbUsed += dB;
    A.x -= nx * dA; A.y -= ny * dA;
    B.x += nx * dB; B.y += ny * dB;
    A._pushed = B._pushed = true;   // its hitbox must be recomputed even if it rests this tick
    const vr = (B.vx - A.vx) * nx + (B.vy - A.vy) * ny;
    if (vr < 0) {
      const J = -(1 + 0.2) * vr / (1 / mA + 1 / mB);
      A.vx -= nx * J / mA; A.vy -= ny * J / mA;
      B.vx += nx * J / mB; B.vy += ny * J / mB;
    }
    // knock drift can't carry a fish into another: the part heading into it stops (it slides along instead)
    const ka = A.kvx * nx + A.kvy * ny, kb = B.kvx * nx + B.kvy * ny;
    if (ka > 0) { A.kvx -= nx * ka; A.kvy -= ny * ka; }
    if (kb < 0) { B.kvx -= nx * kb; B.kvy -= ny * kb; }
  }
  spearVsBody(A, B) {
    const a = A.hb.base, entering = this.spearMayEnter(A, B);
    let b = A.hb.tip, ex = b.x - a.x, ey = b.y - a.y, L2 = ex * ex + ey * ey || 1;
    if (entering) {   // going into the belly: only the last BELLY_FLESH x B.R of the spear may be inside B
      const L = Math.sqrt(L2), keep = L - BELLY_FLESH * B.R;
      if (keep <= 0) return false;
      const k = keep / L; b = this._cutTip || (this._cutTip = { x: 0, y: 0 });
      b.x = a.x + ex * k; b.y = a.y + ey * k; ex *= k; ey *= k; L2 = ex * ex + ey * ey || 1;
    }
    let best = 0, bnx = 0, bny = 0;
    for (const c of B.hb.circles) {
      const t = clamp(((c.x - a.x) * ex + (c.y - a.y) * ey) / L2, 0, 1);
      const px = a.x + ex * t, py = a.y + ey * t, dx = c.x - px, dy = c.y - py, d = hyp(dx, dy);
      const pen = c.r + 1.5 - d;
      if (pen > best) {
        best = pen;
        if (d > 0.001) { bnx = dx / d; bny = dy / d; }
        else { bnx = -ey / Math.sqrt(L2); bny = ex / Math.sqrt(L2); }
      }
    }
    // Did a body circle's centre cross the shaft since last tick? (a fast turn or a fast fish moves further in one
    // step than a small body is thick). Then push it back to the side it came from: resolving by the nearest point
    // instead would shove a deeply overlapped body out through the far side, i.e. let it pass through the spear.
    const pa = A.phb, pb = B.phb;
    if (pa && pb && !entering) {
      const L = Math.sqrt(L2), pex = pa.tx - pa.bx, pey = pa.ty - pa.by, pL2 = pex * pex + pey * pey || 1;
      let cross = 0, cnx = 0, cny = 0;
      for (let i = 0; i < B.hb.circles.length; i++) {
        const c = B.hb.circles[i], px = pb.c[2 * i], py = pb.c[2 * i + 1];
        if (Math.abs(px - c.x) + Math.abs(py - c.y) > 300) continue;     // respawned / teleported: no history
        // signed distances from the shaft's line, now and last tick (each in its own tick's spear frame)
        const sNow = (ex * (c.y - a.y) - ey * (c.x - a.x)) / L, sPrev = (pex * (py - pa.by) - pey * (px - pa.bx)) / Math.sqrt(pL2);
        if (sNow * sPrev >= 0) continue;                                   // still on the same side
        if (Math.abs(sPrev) < c.r * 0.5) continue;    // it was already straddling the shaft: the nearest-point push below handles it
        // where along the shaft did it cross? (interpolated between the two ticks) - only a crossing ON the shaft counts:
        // a wiggling spear sweeps ~30 px a tick at the tip, more than a small fish's tail is thick, so the circle may be
        // clear of the shaft on both ticks and still have gone right through it
        const tNow = ((c.x - a.x) * ex + (c.y - a.y) * ey) / L2, tPrev = ((px - pa.bx) * pex + (py - pa.by) * pey) / pL2;
        const tX = tPrev + (tNow - tPrev) * (sPrev / (sPrev - sNow)), slack = c.r / L;
        if (tX < -slack || tX > 1 + slack) continue;                       // went round the tip or behind the base
        const depth = Math.abs(sNow) + c.r + 1.5;
        if (depth > cross) { cross = depth; const sg = sPrev > 0 ? 1 : -1; cnx = -ey / L * sg; cny = ex / L * sg; }
      }
      if (cross > 0) { this.separate(A, B, cnx, cny, cross); return true; }
    }
    if (best <= 0) return false;
    this.separate(A, B, bnx, bny, best);
    return true;
  }
  bodyVsBody(A, B) {
    let best = 0, bnx = 0, bny = 0;
    for (const ca of A.hb.circles) for (const cb of B.hb.circles) {
      const dx = cb.x - ca.x, dy = cb.y - ca.y, d = hyp(dx, dy), pen = ca.r + cb.r - d;
      if (pen > best) { best = pen; if (d > 0.001) { bnx = dx / d; bny = dy / d; } else { bnx = Math.cos(A.angle + Math.PI / 2); bny = Math.sin(A.angle + Math.PI / 2); } }
    }
    if (best <= 0) return false;
    const vr = (A.vx + A.kvx - B.vx - B.kvx) * bnx + (A.vy + A.kvy - B.vy - B.kvy) * bny;   // closing speed along the contact normal (before separate kills it)
    this.separate(A, B, bnx, bny, best);
    // only a real ram bounces both fish apart a little (closing faster than 100 px/s, and not touching for the last
    // second); grazing or resting against each other stays quiet, else two fish swimming side by side jittered
    const quiet = (A._bumpId === B.id && this.time - A._bumpT < 1) || (B._bumpId === A.id && this.time - B._bumpT < 1);
    if (vr > 100 && !quiet) this.knock(A, B, Math.min(90, vr * 0.5), undefined, undefined, 110, bnx, bny);
    A._bumpId = B.id; A._bumpT = this.time; B._bumpId = A.id; B._bumpT = this.time;
    return true;
  }
  collideFish(A, B) {
    for (let it = 0; it < 4; it++) {          // a few rounds: body, spear A, spear B can push each other back in
      let hit = this.bodyVsBody(A, B);
      if (hit) { A.computeHB(); B.computeHB(); }
      if (this.spearVsBody(A, B)) { hit = true; A.computeHB(); B.computeHB(); }
      if (this.spearVsBody(B, A)) { hit = true; A.computeHB(); B.computeHB(); }
      if (!hit) break;
    }
  }
  // Did A's spear come at B from its BACK? A tip moves 5-55 px a tick (a giant swinging its head), a small body is
  // ~12 px thick: in one step the tip could jump from the back side into the belly, or the shaft could sweep right
  // through the body leaving the sharp point in the belly zone - both counted as a belly stab and the spear was even
  // allowed to stay in (spearMayEnter). Measured in back-side encounters: 15 of 84 kills (34 of 90 with knock drift).
  // Rule: a tip that was on B's back side last tick (in B's own frame then) can't wound this tick; if it is now inside
  // B's body, the pair is marked: no belly wound and a solid spear (spearVsBody's swept test pushes B back to the side
  // it came from) until the tip is out of B's body again. Going round the head or tail costs just that one tick.
  backPass(A, B) {
    const tip = A.hb.tip;
    let inside = false;
    for (const c of B.hb.circles) if (dist2(tip.x, tip.y, c.x, c.y) < c.r * c.r) { inside = true; break; }
    if (A._thruId === B.id) { if (inside) return true; A._thruId = 0; }
    const pa = A.phb, pb = B.phb;
    if (!pa || !pb || pb.a === undefined || Math.abs(pa.tx - tip.x) + Math.abs(pa.ty - tip.y) > 600 || Math.abs(pb.x - B.x) + Math.abs(pb.y - B.y) > 300) return false;
    const dx0 = pa.tx - pb.x, dy0 = pa.ty - pb.y;
    if ((-dx0 * Math.sin(pb.a) + dy0 * Math.cos(pb.a)) / B.R > -0.05) return false;   // was not on its back side
    if (inside) A._thruId = B.id;
    return true;
  }
  checkStrike(A, B) {
    const ha = A.hb, hb = B.hb;
    const fx = Math.cos(A.angle), fy = Math.sin(A.angle), n = B.bellyNormal();
    const thru = this.backPass(A, B);
    const intoBelly = !thru && fx * n.x + fy * n.y < BELLY_DOT;
    const canWound = A.attackCD <= 0 && B.iframes <= 0 && intoBelly;
    if (canWound) {
      // nearest-to-the-tip sample of the sharp point that is in the belly. A spear moves 5-25 px a tick, more than a small
      // fish's belly strip is thick (~5-7 px), so by the time it is tested the very tip may already be through the belly
      // and out the back, with only the part behind it in the zone: the fish then died skewered on the shaft, its belly
      // not at the tip. So the striker is set back along its heading until its tip sits at that point (at most the
      // point's length, SPEAR_POINT_MAX): the stab stops at the belly, as drawn for everyone.
      for (let k = 3; k >= 0; k--) {
        const t = k / 3, x = ha.point.x + (ha.tip.x - ha.point.x) * t, y = ha.point.y + (ha.tip.y - ha.point.y) * t;
        if (this.inBelly(B, x, y)) {
          if (k < 3) { const bx = x - ha.tip.x, by = y - ha.tip.y; A.x += bx; A.y += by; A._pushed = true; A.computeHB(); }
          this.bellyStrike(A, B); return;
        }
      }
    }
    const [tlx, tly] = this.toLocal(B, ha.tip.x, ha.tip.y);
    const atBelly = intoBelly && tly > 0.2 * B.R && Math.abs(tlx) < BELLY_ZONE.rx * B.R;
    if (A.attackCD > 0 || (canWound && atBelly)) return;   // still on its way into a belly it can wound
    // a fresh poke bounces a little: armored body, and also a belly that can't be wounded right now (i-frames: just
    // spawned / just nibbled by someone else), instead of the spear quietly resting in it. A spear kept pressed (touching
    // again within 0.3 s) does NOT bounce again: repeating it every 0.22 s made two touching fish jitter ~4x a second.
    // Pressed, it just stays solid (spearVsBody).
    for (const c of hb.circles) {
      if (segPointDist2(ha.mid.x, ha.mid.y, ha.tip.x, ha.tip.y, c.x, c.y) < c.r * c.r || (atBelly && this.inBelly(B, ha.tip.x, ha.tip.y))) {
        const fresh = A._pokeId !== B.id || this.time - A._pokeT > 0.3;
        A._pokeId = B.id; A._pokeT = this.time; A.attackCD = 0.22;
        if (fresh) this.poke(A, B, c, atBelly);
        return;
      }
    }
    if (segSegDist2(ha.base, ha.tip, hb.base, hb.tip) < 9) {
      A.attackCD = 0.22; B.attackCD = Math.max(B.attackCD, 0.22);
      this.knock(A, B, 230, ha.tip.x, ha.tip.y, 240);
    }
  }
  // a fresh spear poke on B's body circle c: bounce along the contact normal (nearest point of the spear to the circle:
  // a stab pushes along the spear, a sweeping shaft shoves sideways), as hard as the spear actually hit. Closing speed
  // = the spear point's motion (swimming + turning: a giant swinging its head hits hard) minus B's, along the normal.
  // capped so a giant's sweeping spear nudges a small fish, not flings it; a protected belly gives a softer bounce
  poke(A, B, c, atBelly) {
    const ha = A.hb, m = ha.mid, t = ha.tip, ex = t.x - m.x, ey = t.y - m.y, L2 = ex * ex + ey * ey || 1;
    const u = clamp(((c.x - m.x) * ex + (c.y - m.y) * ey) / L2, 0, 1), px = m.x + ex * u, py = m.y + ey * u;
    let nx = c.x - px, ny = c.y - py, d = hyp(nx, ny);
    if (d < 0.5) { const L = Math.sqrt(L2); nx = ex / L; ny = ey / L; } else { nx /= d; ny /= d; }
    // the point's velocity: from last tick's spear (it includes the turn), else the fish's own
    let vx = A.vx + A.kvx, vy = A.vy + A.kvy;
    const ph = A.phb;
    if (ph && A._dt > 0 && Math.abs(ph.tx - t.x) + Math.abs(ph.ty - t.y) < 300) {
      const pmx = ph.bx + (ph.tx - ph.bx) * 0.45, pmy = ph.by + (ph.ty - ph.by) * 0.45;   // last tick's mid: 45% along base->tip (computeHB)
      vx = ((t.x - ph.tx) * u + (m.x - pmx) * (1 - u)) / A._dt; vy = ((t.y - ph.ty) * u + (m.y - pmy) * (1 - u)) / A._dt;
    }
    const closing = Math.max(0, (vx - B.vx - B.kvx) * nx + (vy - B.vy - B.kvy) * ny);
    if (atBelly) this.knock(A, B, clamp(50 + closing * 0.4, 50, 110), px, py, 140, nx, ny);
    else this.knock(A, B, clamp(70 + closing * 0.8, 70, 250), px, py, 240, nx, ny);
  }
  bellyStrike(A, B) {
    if (B.god) { A.attackCD = 0.5; this.knock(A, B, 520); return; }   // demo director's filming fish
    const sA = A.scales, sB = B.scales, bel = B.hb.belly;
    A.attackCD = 0.5;
    if (sA === sB || sA <= 0 || (A.bot && A.bot.harmless)) {   // harmless bots just bounce off
      this.fx('clash', bel.x, bel.y, { a: A.id, b: B.id, small: sA <= 0 ? 1 : 0 });
      this.knock(A, B, 520);
      B.attackCD = Math.max(B.attackCD, 0.3);
      return;
    }
    if (sA < sB) {
      // smaller spears bigger: a nibble takes at least NIBBLE_PCT of a big fish
      const loss = Math.min(sB, Math.max(sA, Math.round(sB * NIBBLE_PCT)));
      B.flash = 0.3;
      this.fx('strike', bel.x, bel.y, { a: A.id, b: B.id, loss, tx: Math.round(B.x), ty: Math.round(B.y - B.R * 2) });
      if (A.bot) A.bot.onStrike(B);
      if (sB - loss <= 0) { this.kill(B, A, 'speared'); return; }
      B.loseScales(loss);
      const bn = B.bellyNormal();
      this.dropOrbs(bel.x + bn.x * bel.r, bel.y + bn.y * bel.r, loss, B.hue, { from: B, R: B.R, dir: Math.atan2(bn.y, bn.x), cone: 1.1, flesh: loss });
      A.extracted += loss;
      // short protection and small pushes, so a small fish that stays on the belly can nibble again and again
      A.attackCD = NIBBLE_CD; B.iframes = NIBBLE_IFRAMES;
      B.kvx += Math.cos(B.angle) * 170; B.kvy += Math.sin(B.angle) * 170;   // a little escape push
      // the nibbler bounces back off the belly along its spear (was 70 away from B's centre: barely visible)
      A.kvx -= Math.cos(A.angle) * 160; A.kvy -= Math.sin(A.angle) * 160;
    } else {
      this.fx('strike', bel.x, bel.y, { a: A.id, b: B.id, loss: 0 });
      this.kill(B, A, 'speared');
    }
  }
  fishCombat() {
    // each pair is handled by its bigger fish, which searches only its own reach: pairs interact within
    // (A.R + B.R) * SNOUT + 20 <= 2 * A.R * SNOUT + 20, so small fish no longer search as far as the biggest boss reaches
    for (const A of this.fish) {
      // A resting fish still looks for pairs when it is near a player (tier 0): each pair is handled by its BIGGER fish,
      // so a 30 Hz bot that rests this tick must still check the smaller human who moved into / speared it (else half
      // of those hits were missed). Far from players, its pairs wait for its next step.
      if (!A.alive || (!A._dt && A._tier !== 0)) continue;
      const reach = A.R * (2 * SNOUT + 1.5) + 20;
      const near = this.fishGrid.query(A.x, A.y, reach, this.tmp);
      for (const B of near) {
        if (B === A || !B.alive || !A.alive || B.R > A.R || (B.R === A.R && B.id <= A.id) || !(A._dt || B._dt)) continue;   // neither moved
        const rr = (A.R + B.R) * SNOUT + 20;
        if (dist2(A.x, A.y, B.x, B.y) > rr * rr) continue;
        this.checkStrike(A, B);
        if (A.alive && B.alive) this.checkStrike(B, A);
        if (!A.alive || !B.alive) continue;
        this.collideFish(A, B);
      }
    }
  }
  rockCollisions() {
    for (const f of this.fish) {
      if (!f.alive || !f._dt) continue;   // resting this tick: it hasn't moved
      for (const r of this.rocksNear(f.x, f.y, f.R * (SNOUT + 1.5))) {
        const dx = f.x - r.x, dy = f.y - r.y, m = r.hitR + f.R * 0.8;
        if (dx * dx + dy * dy < m * m) {
          const d = hyp(dx, dy) || 1, nx = dx / d, ny = dy / d;
          f.x = r.x + nx * m; f.y = r.y + ny * m;
          const vn = f.vx * nx + f.vy * ny;
          if (vn < 0) { f.vx -= 1.6 * vn * nx; f.vy -= 1.6 * vn * ny; }
          const kn = f.kvx * nx + f.kvy * ny;
          if (kn < 0) { f.kvx -= 1.5 * kn * nx; f.kvy -= 1.5 * kn * ny; }   // knocked into a rock: bounces off it
        }
        const t = f.hb.tip;
        if (dist2(t.x, t.y, r.x, r.y) < r.hitR * r.hitR) {
          const d = hyp(f.x - r.x, f.y - r.y) || 1;
          f.vx += (f.x - r.x) / d * 120; f.vy += (f.y - r.y) / d * 120;
        }
      }
    }
  }

  /* ---------- items & torpedoes ---------- */
  updateItems(dt) {
    const w = this.whirl, wr2 = w.r * w.r, Z = this.zone;
    let dropped = 0;
    const grid = this.itemGrid, decay = Math.exp(-3 * dt);
    for (const it of this.items) {
      if (it.dead) continue;
      if (it.kind === 'orb') {
        it.vx *= decay; it.vy *= decay;
        it.x += it.vx * dt; it.y += it.vy * dt;
        it.x = clamp(it.x, Z.x0 + 10, Z.x1 - 10); it.y = clamp(it.y, Z.y0 + 10, Z.y1 - 10);
        grid.move(it);
        if (Math.abs(it.vx) + Math.abs(it.vy) < 1) { it.vx = it.vy = 0; it.active = false; this.deadItems++; }   // settled: stays until eaten
      } else {
        if (it.ttl) dropped++;
        let moved = false;
        const dx = it.x - w.x, dy = it.y - w.y, d2 = dx * dx + dy * dy;
        if (d2 < wr2) {
          const d = Math.sqrt(d2) || 1, f = 1 - d / w.r;
          it.x += (-dy / d) * 55 * f * dt; it.y += (dx / d) * 55 * f * dt; moved = true;
        }
        if (it.vx || it.vy) {
          it.vx *= decay; it.vy *= decay; it.x += it.vx * dt; it.y += it.vy * dt; moved = true;
          if (Math.abs(it.vx) + Math.abs(it.vy) < 1) it.vx = it.vy = 0;
        }
        if (moved) grid.move(it);
        else if (d2 >= wr2) { it.active = false; this.deadItems++; }   // came to rest: leaves the update list (it stays until eaten)
      }
    }
    this.droppedCount = dropped;
    // eating & magnet
    for (const f of this.fish) {
      if (!f.alive || !f._dt) continue;   // resting this tick: eats on its next (double) step
      const fdt = f._dt, m = f.hb.mouth, eatR = f.R * 0.9, magR = f.R * 1.7 + 28;
      const cand = this.itemGrid.query(m.x, m.y, magR, this.tmp2);
      for (const it of cand) {
        if (it.dead) continue;
        const age = it.born === undefined ? 99 : this.time - it.born;
        const dx = m.x - it.x, dy = m.y - it.y, d2 = dx * dx + dy * dy;
        if (d2 < (eatR + it.size) ** 2) {
          if ((it.kind === 'orb' || it.spill) && age < 0.55) continue;   // dropped food is the same for everyone, its dropper included
          this.killItem(it); it.eatenBy = f.id;
          f.addProgress(it.kind === 'orb' ? it.value * SCALE_PER : it.value);
          if (f.isPlayer) this.tell(f, 'ate', { o: it.kind === 'orb' ? 1 : 0 });
        } else if (d2 < magR * magR && ((it.kind !== 'orb' && !it.spill) || age > 0.45)) {
          const d = Math.sqrt(d2) || 1, pull = (1 - d / magR) * 520 * fdt;
          it.x += dx / d * pull; it.y += dy / d * pull;
          grid.move(it);
        }
      }
    }
    // dead items are skipped everywhere, so the 40k+ array is only compacted once enough of them pile up
    if (this.deadItems > 300) { compact(this.items, it => it.active && !it.dead); this.deadItems = 0; }
    // refill whole clumps (up to ~25 pellets per tick) while the sea holds less food (by value) than at the start
    for (let tries = 0, budget = 25; budget > 0 && this.foodValue < this.foodGoal && this.itemCount < FOOD_HARD && tries < 12; tries++) budget -= this.spawnPlankton();
  }
  updateTorpedoes(dt) {
    let idle = 0;
    // for the bots: resting torpedoes in a grid, and the list of fired ones (they used to scan every torpedo)
    if (!this.torpGrid) this.torpGrid = new SpatialHash(512);
    this.torpGrid.clear(); this.firedTorps.length = 0;
    for (const t of this.torpedoes) {
      if (t.dead) continue;
      t.update(dt, this);
      if (t.state === 'FIRED') this.firedTorps.push(t);
      if (t.state === 'IDLE') {
        if (!this.inZone(t.x, t.y, 30)) { t.dead = true; continue; }
        idle++;
        this.torpGrid.insert(t);
        if ((this.tickN + t.id) % 3) continue;   // hooking is checked every 3rd tick per torpedo (50 ms): ~3x fewer wide searches
        const near = this.fishGrid.query(t.x, t.y, t.r + Math.max(320, this.maxR * 2.2), this.tmp);
        for (const f of near) {
          if (!f.alive) continue;
          const reach = f.R * 1.1 + t.r;
          if (dist2(f.x, f.y, t.x, t.y) > reach * reach && dist2(f.hb.mouth.x, f.hb.mouth.y, t.x, t.y) > reach * reach) continue;
          if (!f.towed && t.value <= f.scales && t.bumpCD <= 0 && !(f.bot && f.bot.harmless)) {
            t.state = 'TOWED'; t.owner = f; f.towed = t;
            this.fx('hook', t.x, t.y, { r: Math.round(t.r) });
            this.tell(f, 'hooked', { v: t.value, x: Math.round(t.x), y: Math.round(t.y - t.r - 10) });
            break;
          } else {
            const dx = t.x - f.x, dy = t.y - f.y, d = hyp(dx, dy) || 1;
            t.vx += dx / d * 140; t.vy += dy / d * 140;
            if (f.isPlayer && !f.towed && f.needTextCD <= 0) {
              this.tell(f, 'need', { v: t.value, x: Math.round(t.x), y: Math.round(t.y - t.r - 12) });
              f.needTextCD = 1.2;
            }
          }
        }
      } else if (t.state === 'FIRED') {
        let hit = null;
        const near = this.fishGrid.query(t.x, t.y, t.r + Math.max(420, this.maxR * 2.2), this.tmp);
        outer: for (const f of near) {
          if (f === t.owner || !f.alive) continue;
          for (const c of f.hb.circles) {
            const rr = c.r + t.r * 0.7;
            if (dist2(c.x, c.y, t.x, t.y) < rr * rr) { hit = f; break outer; }
          }
        }
        if (hit) { this.explode(t, hit); continue; }
        if (this.rocksNear(t.x, t.y, 0).some(r => dist2(t.x, t.y, r.x, r.y) < r.hitR * r.hitR) ||
          t.x < this.zone.x0 || t.y < this.zone.y0 || t.x > this.zone.x1 || t.y > this.zone.y1 ||
          t.travelled > TORPEDO_RANGE || t.life > TORPEDO_LIFE) this.explode(t, null);
      }
    }
    compact(this.torpedoes, t => !t.dead);
    this.torpedoTimer += Math.max(0, this.torpTarget() - idle) * dt / TORPEDO_REFILL;
    while (this.torpedoTimer >= 1) { this.torpedoTimer--; this.spawnTorpedo(); }
  }

  /* ---------- one fixed simulation step ---------- */
  // which fish step this tick, and by how much (f._dt; 0 = rests this tick). Every fish keeps the time of its last step
  // (simT), so a far fish steps exactly the time it missed, and one that comes near a player picks up 60 Hz seamlessly.
  // Three tiers, by the distance (the larger of |dx|, |dy|) to the nearest human or watching camera:
  //   < HOT_R: 60 Hz for humans, genius bots and bosses (the fish that fight players hard), 30 Hz for the other bots
  //   (the snapshot rate: they look just as smooth; ~30% less simulation with 150 players)
  //   < COLD_R: every 2nd tick (30 Hz) · farther: every 4th tick (15 Hz, a 1/15 s step: still under
  //   the 0.1 s cap; eating and spear hits are swept / magnet-wide enough for it). COLD_R is beyond the widest view
  //   (half-width 3600), so no one ever sees a 15 Hz fish.
  // Cameras that follow no living fish of their own (spectating a killer, the menu's backdrop) count as humans:
  // room.js lists them in this.viewers as {x, y}.
  markHot(dt) {
    // Each human / camera paints its squares onto a coarse tier map (TIER_CELL px cells: a few typed-array fills each),
    // then every fish reads its own cell: O(1) per fish. (Before: every fish searched the humans around it, ~12% of
    // the simulation with 150 players.) A painted square covers every cell it touches, so a fish near its edge may get
    // the faster tier (up to one cell farther): never a slower one.
    const tick = this.tickN, C = TIER_CELL, cols = Math.ceil(WORLD.w / C), rows = Math.ceil(WORLD.h / C);
    const tg = this.tierGrid || (this.tierGrid = new Uint8Array(cols * rows));
    tg.fill(2);                                        // 0 hot · 1 warm · 2 cold
    const pts = this._tierPts || (this._tierPts = []); pts.length = 0;
    for (const f of this.fish) if (f.isPlayer && f.alive) pts.push(f);
    if (this.viewers) for (const v of this.viewers) pts.push(v);
    const paint = (r, v) => {
      for (const h of pts) {
        const x0 = Math.max(0, Math.floor((h.x - r) / C)), x1 = Math.min(cols - 1, Math.floor((h.x + r) / C));
        const y0 = Math.max(0, Math.floor((h.y - r) / C)), y1 = Math.min(rows - 1, Math.floor((h.y + r) / C));
        for (let gx = x0; gx <= x1; gx++) tg.fill(v, gx * rows + y0, gx * rows + y1 + 1);
      }
    };
    if (pts.length) { paint(COLD_R, 1); paint(HOT_R, 0); }   // warm first, so hot paints over it
    for (const f of this.fish) {
      if (f.simT < 0) f.simT = this.time - dt;
      const gx = Math.min(cols - 1, Math.max(0, Math.floor(f.x / C))), gy = Math.min(rows - 1, Math.max(0, Math.floor(f.y / C)));
      const tier = f.alive ? tg[gx * rows + gy] : 2;
      f._tier = tier;
      if (f.boss || (tier === 0 && (f.isPlayer || f.fast)) || (f.id + tick) % (tier === 2 ? 4 : 2) === 0) { f._dt = Math.min(0.1, this.time - f.simT); f.simT = this.time; }
      else f._dt = 0;
    }
  }
  update(dt) {
    this.time += dt; this.tickN = (this.tickN + 1) % 1e9;
    this.whirl.rot += dt * 0.55;
    this.updateZone(dt); this.updateFrenzy(dt);
    // big humans the genius bots may mark, and how many already mark each one
    const big = this.bigHumans || (this.bigHumans = []); big.length = 0;
    for (const f of this.fish) if (f.isPlayer && f.alive && f.scales >= MARK_SCALES) { f.hunters = 0; big.push(f); }
    if (big.length) for (const b of this.bots) if (b.mark && b.mark.alive && b.f.alive) b.mark.hunters = (b.mark.hunters || 0) + 1;
    this.markHot(dt);
    for (const b of this.bots) if (b.f._dt) b.update(b.f._dt);
    for (const f of this.fish) if (f.alive && f._dt) f.update(f._dt);
    // bosses regrow ~BOSS_REGEN scales/s toward their spawn size, so belly stabs dent them but they stay colossal
    for (const f of this.fish) if (f.boss && f.alive && f.scales < f.bossSize) f.addProgress(scaleCost(f.scales) * BOSS_REGEN * dt);
    this.fishGrid.clear();
    this.maxR = 0; this.maxReach = 0; this.maxRSmall = 0;
    const bigF = this.bigFish || (this.bigFish = []); bigF.length = 0;   // R > BIG_FISH_R (bosses, huge fish): few
    for (const f of this.fish) if (f.alive) {
      if (f._dt || !f.hb) f.computeHB(); this.fishGrid.insert(f); if (f.R > this.maxR) this.maxR = f.R; const rc = f.R * (SNOUT + 1.5); if (rc > this.maxReach) this.maxReach = rc;
      f._big = f.R > BIG_FISH_R;   // a flag, not R itself: R can still grow before the snapshot reads the list
      if (f._big) bigF.push(f); else if (f.R > this.maxRSmall) this.maxRSmall = f.R;
    }
    this.rockCollisions();
    this.fishCombat();
    // hitboxes after combat; the previous one (for the swept spear tests) is kept from a fish's last own step
    for (const f of this.fish) if (f.alive) {
      if (f._dt) { f.computeHB(); savePrevHB(f); } else if (f._pushed) f.computeHB();
      f._pushed = false;
    }
    this.updateItems(dt);
    this.updateTorpedoes(dt);
    // cleanup dead fish / bots
    if (this.fish.some(f => !f.alive)) {
      compact(this.fish, f => f.alive);                                  // in place: no new arrays
      compact(this.bots, b => b.f.alive || (b.release(), false));
    }
    // every few minutes: queue 1-2 scarce species that no fish in the room wears (one pass over the fish, nothing per tick)
    if ((this.rareT -= dt) <= 0) { this.rareT = RARE_RESEED_EVERY; this.reseedRare(); }
    // respawns keep the ocean populated (never above the room capacity)
    let nReady = 0;
    for (const r of this.respawns) if ((r.t -= dt) <= 0) nReady++;
    if (!nReady) return;                                    // the usual tick: no new arrays
    const ready = this.respawns.filter(r => r.t <= 0);
    this.respawns = this.respawns.filter(r => r.t > 0);
    for (let i = 0; i < ready.length; i++) {
      if (this.fish.length >= this.fishCap()) continue;     // the zone is full (updateZone queues more when it grows)
      if (this.bossCount() < this.bossCap()) { this.spawnBoss(); continue; }
      const used = new Set(this.fish.map(f => f.name));
      const name = BOT_NAMES.find(n => !used.has(n) && Math.random() < 0.5) || pick(BOT_NAMES);
      const r = Math.random();
      this.spawnBot(r < 0.55 ? randi(0, 8) : r < 0.82 ? randi(10, 24) : r < 0.95 ? randi(25, 60) : randi(150, 280), name);
    }
  }
}



/* =====================================================================
   Network protocol (shared by server/index.js and client.js)
   Client -> server: JSON text   {t:'join', name, hue, style} · {t:'in', a, th, d, f, aim, hw, hh} · {t:'view', hw, hh} · {t:'ping', c}
   Server -> client: JSON text   welcome · joined · names · ev (events) · lb (leaderboard + minimap) · kf (kill feed) · died · pong
                     binary      snapshot (MSG_SNAP), little endian:
     u8 type · f64 serverTime · u16 myFishId (0 = none) · f32 camX · f32 camY
     u32 scales · f32 progress · u8 towedValue · u8 stamina          (own stats; zeros when not playing; stamina: see qStamina)
     u16 nFish  · per fish:  u16 id, u16 x*POSQ, u16 y*POSQ, u16 angle, u16 R*32, u16 scales, u8 hue, u8 style, u8 flags, u8 flash   (POSQ = 4, or 2 on maps wider than 16k px)
                  flags: 1 dashing · 2 i-frames · 4 human
     u16 nTorp  · per torp:  u16 id, u16 x*POSQ, u16 y*POSQ, u8 angle, u8 state (0 idle, 1 towed, 2 fired), u8 value, u16 ownerId
     u16 nAdd   · per item:  u32 id, u16 x*POSQ, u16 y*POSQ, u8 kind (0 plankton, 1 rich, 2 orb, 3 dropped), u8 hue, u8 size*10, u8 secondsLeft
     u16 nMove  · per item:  u32 id, u16 x*POSQ, u16 y*POSQ
     u16 nGone  · per item:  u32 id
   ===================================================================== */
export const NET = { TICK_HZ: 60, SNAP_EVERY: 2, POSQ: Math.min(4, Math.floor(65535 / WORLD.w)), RQ: 32, ITEM_MOVE_EPS: 3, MAX_ADDS: 700 };
export const MSG_SNAP = 1;
// a snapshot with this client's JSON for the frame in front (one WebSocket frame instead of two; clients that connect with ?v=2):
//   u8 MSG_SNAP_J · u32 jsonBytes · UTF-8 JSON (as the text message would be) · the MSG_SNAP snapshot above
export const MSG_SNAP_J = 2;
export const FISH_BYTES = 16;
export const TORP_BYTES = 11;
export const ADD_BYTES = 12;
export const MOVE_BYTES = 8;
export const GONE_BYTES = 4;
export const SNAP_HEADER = 1 + 8 + 2 + 4 + 4 + 4 + 4 + 1 + 1;
// own stamina byte: bits 0-6 = stamina x 127, bit 7 = tired (ran dry, waiting for BOOST_RESTART)
export const qStamina = f => Math.round(clamp(f.stamina, 0, 1) * 127) | (f.tired ? 128 : 0);
export const qAng16 = a => Math.round((((a % TAU) + TAU) % TAU) / TAU * 65535);
export const dqAng16 = v => v / 65535 * TAU;
export const qAng8 = a => Math.round((((a % TAU) + TAU) % TAU) / TAU * 255);
export const dqAng8 = v => v / 255 * TAU;
export const qHue = h => Math.round((((h % 360) + 360) % 360) / 360 * 255);
export const dqHue = v => v / 255 * 360;
export const qPos = v => Math.max(0, Math.min(65535, Math.round(v * NET.POSQ)));
// Player names are shown to everyone, so they get a profanity filter (CrazyGames requires moderation of player text; the
// game is for 13+). A name with a listed word becomes the default name. Not exhaustive: a basic list, English + Vietnamese.
//   NAME_BAD_ANY: matched anywhere, after lower-casing, leet digits -> letters and dropping everything but letters
//   NAME_BAD_WORD: short words that hide inside innocent ones (grape, Essex, peacock): matched only as a whole word
//   NAME_BAD_VI: Vietnamese, whole words on the text with its accents (without them, or as parts of words, they collide
//     with ordinary words: lồng, đĩa, đụng); NAME_BAD_VI_ANY: phrases matched anywhere
const NAME_BAD_ANY = ['fuck', 'fuk', 'shit', 'bitch', 'cunt', 'nigg', 'nigga', 'faggot', 'whore', 'slut', 'pussy', 'porn', 'hitler',
  'nazi', 'asshole', 'penis', 'vagina', 'retard', 'rapist', 'molest', 'pedophil', 'dildo', 'blowjob', 'handjob', 'jizz', 'kkk',
  'dcm', 'dmm', 'dkm', 'vcl', 'vkl', 'clgt', 'ditme', 'ditmen', 'dume', 'concac', 'occho'];
const NAME_BAD_WORD = ['rape', 'sex', 'cock', 'dick', 'fag', 'cum', 'tits', 'pedo', 'anal', 'anus', 'ass', 'dit', 'cl', 'dm', 'vl', 'cc'];
const NAME_BAD_VI = ['địt', 'đụ', 'lồn', 'cặc', 'buồi', 'đéo', 'đĩ', 'đmm', 'đcm'];
const NAME_BAD_VI_ANY = ['óc chó', 'đ.m', 'địt', 'cặc', 'buồi'];
const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', '@': 'a', $: 's', '!': 'i' };
export function badName(s) {
  const low = String(s || '').toLowerCase().normalize('NFC');
  if (NAME_BAD_VI_ANY.some(w => low.includes(w))) return true;
  if (low.split(/[^\p{L}]+/u).some(w => NAME_BAD_VI.includes(w))) return true;
  const plain = low.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/[013457 8@$!]/g, ch => LEET[ch] || ch);
  const words = plain.split(/[^a-z]+/).filter(Boolean);
  if (words.some(w => NAME_BAD_WORD.includes(w))) return true;
  const joined = words.join('');
  return NAME_BAD_ANY.some(w => joined.includes(w));
}
export const sanitizeName = s => {
  const n = String(s || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 16);
  return n && !badName(n) ? n : 'Spearfish';
};

