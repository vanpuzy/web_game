# Jabfish.io: Scale & Torpedo (online)

Game .io nhiều người chơi: server Node.js chạy toàn bộ luật chơi, trình duyệt chỉ vẽ, phát âm thanh và gửi điều khiển.

## Chạy thử trên máy

Cần Node.js 22.13 trở lên (dùng SQLite có sẵn trong Node, không phải cài database riêng).

```bash
npm install
npm start            # http://localhost:3000
```

Mở nhiều tab hoặc nhiều máy trong cùng mạng (`http://<ip-máy>:3000`) để chơi chung.

## Cấu trúc

| File | Vai trò |
|---|---|
| `server/room.js` | Một phòng chơi, chạy trong một worker thread riêng: mô phỏng 60 bước/giây và đóng gói dữ liệu cho từng người. |
| `server/index.js` | Luồng chính: server HTTP (phục vụ `public/`) + WebSocket `/ws`, chọn phòng cho người chơi, chuyển dữ liệu giữa socket và phòng. |
| `server/accounts.js` | Tài khoản người chơi: sao ★, loài cá đã mở, lịch sử điểm, liên kết Facebook / TikTok. Lưu trong SQLite `data/game.db`. |
| `server/social.js` | Đăng nhập Facebook / TikTok (OAuth, làm hoàn toàn trên server). |
| `public/shared.js` | Code dùng chung: cấu hình, luật chơi (`World`, `Fish`, `BotController`, `Torpedo`), định dạng gói tin. |
| `public/client.js` | Trình duyệt: vẽ, HUD, âm thanh, điều khiển chuột/cảm ứng, nội suy chuyển động. |
| `public/index.html` | Giao diện (menu, chọn cá, màn hình chết). |

- **Server là nơi quyết định duy nhất (authoritative):** client chỉ gửi hướng, ga, tăng tốc, bắn; mọi va chạm, ăn, đâm bụng, ngư lôi đều tính trên server, nên không gian lận được bằng cách sửa code trình duyệt.
- **Chỉ gửi những gì nhìn thấy:** mỗi người chỉ nhận cá, ngư lôi, thức ăn trong khung nhìn của mình; thức ăn gửi theo kiểu thay đổi (thêm / di chuyển / mất). Thức ăn được theo dõi theo từng ô lưới: ô nào không đổi thì server bỏ qua. Khoảng 6–10 KB/s mỗi người chơi.
- **Phòng chơi:** mỗi phòng tối đa `MAX_FISH = 500` cá (người + bot, bot tự lấp chỗ trống). Bản đồ tự rộng theo `MAX_FISH` (500 cá → 30.000 × 30.000 px; 350 cá → 25.100 px), thức ăn / đá / ngư lôi tăng theo diện tích. Đổi `MAX_FISH` ở đầu `public/shared.js`. Khi một phòng có đủ `MAX_PLAYERS_PER_ROOM` kết nối, server mở phòng mới; phòng trống quá 1 phút tự đóng.

## Biến môi trường

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `PORT` | `3000` | Cổng HTTP / WebSocket |
| `MAX_PLAYERS_PER_ROOM` | `150` | Số kết nối (người chơi) tối đa mỗi phòng; phần còn lại của 500 chỗ là bot |
| `MAX_ROOMS` | số nhân CPU | Số phòng tối đa (mỗi phòng một luồng); đầy thì người mới bị từ chối và client tự thử lại |
| `DATA_DIR` | `./data` | Thư mục chứa database `game.db` (nhớ sao lưu thư mục này) |
| `PUBLIC_URL` | (trống) | Địa chỉ https công khai của game, vd. `https://jabfish.io`. Cần cho đăng nhập và link chia sẻ |
| `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET` | (trống = tắt) | Bật nút đăng nhập Facebook |
| `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET` | (trống = tắt) | Bật nút đăng nhập TikTok |
| `ADMIN_TOKEN` | (trống = tắt) | Mật khẩu cho `POST /admin/grant` (tặng sao / loài cá) |
| `LOG_EVERY` | `30` | Bao nhiêu giây in thống kê (thời gian mô phỏng, băng thông) ra console |

`GET /health` trả JSON số phòng / người chơi / cá (dùng cho health check).

## Cửa hàng: sao ★ và loài cá

- Mới vào chỉ có 5 loài miễn phí (Normal, Marlin, Swordfish, Tuna, Clownfish); 16 loài còn lại mở bằng sao: Common 500 ★, Rare 1.500 ★, Epic 4.000 ★, Legendary 10.000 ★ (Leviathan, Dragon, Arowana). Giá ở `SPECIES_PRICE` trong `public/shared.js`.
- Mỗi lượt chơi (chết hoặc thoát) được `1 ★ / 5 vảy cao nhất + 3 ★ / mạng hạ + 1 ★ / 30 giây sống`, tối đa 500 ★ (`starsForRun`).
- Thưởng theo số ván trong ngày (`playBonus`): ván thứ n trong ngày (n ≥ 2) cộng thêm (n − 1) × 1 ★, tối đa +10 ★/ván (cố ý nhỏ: 20 ván/ngày chỉ thêm ~145 ★); chỉ tính ván sống ≥ 30 giây, sang ngày mới đếm lại. Màn hình chết hiện từ ván thứ 2 ("🔥 game 3 today +2 · next game +3 ★"). Quảng cáo ×2 không nhân phần thưởng này.
- Server quyết định mọi thứ: client chỉ giữ một token bí mật trong trình duyệt; chọn loài chưa mở thì server cho chơi cá Normal.
- Tặng sao / loài cá (bán tay, hoặc sau này cổng thanh toán gọi vào), người chơi thấy ngay:

```bash
ADMIN_TOKEN=mat-khau-dai-ngau-nhien npm start
curl -X POST http://localhost:3000/admin/grant -H "Authorization: Bearer mat-khau-dai-ngau-nhien" \
     -H "content-type: application/json" -d '{"id":"EC78C65C0F","stars":1000,"species":"Dragon"}'
```

`id` là mã người chơi hiện dưới số sao ở menu.

## Kinh tế trong game: mọi thứ mua bằng ★, tiền thật chỉ để nạp ★

Tỉ giá khoảng **1 USD ≈ 1.000 ★**. Tất cả giá nằm ở `public/shared.js` (`STAR_PACKS`, `PREMIUM_PRICE`, `COSMETICS`, `EMOTE_PRICE`).

| Món | Giá |
|---|---|
| Gói nạp ★ | 1.000 ★ $0,99 · 5.500 ★ $4,99 (+10%) · 12.000 ★ $9,99 (+20%) · 26.000 ★ $19,99 (+30%) · 70.000 ★ $49,99 (+40%) |
| Gói khởi đầu (1 lần) | $1,99: 5.000 ★ + mũ Captain + 3 ngày VIP |
| Remove ads | 2.990 ★, vĩnh viễn |
| VIP 30 ngày | 4.990 ★: không quảng cáo, +50% ★ mỗi ván, 1 món VIP độc quyền mỗi tháng, huy hiệu VIP |
| Season pass (nhánh premium) | 4.990 ★ mỗi mùa (1 mùa = 1 tháng, 30 bậc; ★ kiếm được khi chơi = điểm mùa) |
| Đồ trang trí | vệt bong bóng khi tăng tốc, kiểu giáo, hiệu ứng hạ địch, màu tên, mũ: 300–4.000 ★; emote 300–600 ★ (👋, GG, HAHA miễn phí) |

Đồ trang trí chỉ để nhìn, không tăng sức mạnh. Một số bot cũng mặc đồ trong shop, boss đội vương miện, để người chơi thấy và muốn mua.

## Quảng cáo trên web (Google H5 Games Ads)

Code ở `public/ads.js`. Chỉ bật khi server có `ADSENSE_CLIENT` (hoặc `ADS_TEST=fake` để thử trên máy); không bao giờ hiện trong app mobile (app phải dùng AdMob).

- **Giữa hai ván:** khi bấm PLAY, không bao giờ trong lúc chơi. Bỏ qua 2 ván đầu mỗi lần vào game, tối đa 1 quảng cáo / 3 phút, không hiện với tài khoản có "Remove ads" hoặc VIP.
- **Có thưởng:** nút "Watch an ad · ×2" ở màn hình chết. Server cộng lại số ★ của ván vừa rồi (lệnh `adDouble`): mỗi ván 1 lần, trong 10 phút, tối đa 30 lần / ngày. H5 Games Ads không có cách cho server xác nhận đã xem hết quảng cáo, nên các giới hạn này là chốt chặn.
- "Remove ads" và chữ "No ads" của VIP chỉ hiện trong cửa hàng khi quảng cáo đang bật.
- `GET /ads.txt` tự trả dòng `google.com, pub-…` từ `ADSENSE_CLIENT`.
- Trước khi đăng ký: tên miền riêng (không dùng duckdns), trang chính sách bảo mật, và bật thông báo đồng ý cookie (CMP) trong AdSense → Privacy & messaging cho người chơi ở châu Âu.

## Nạp tiền (Stripe)

1. Tạo tài khoản stripe.com, lấy *Secret key* (`sk_test_…` khi thử, `sk_live_…` khi chạy thật) → `STRIPE_SECRET_KEY`.
2. *Developers → Webhooks → Add endpoint*: `https://<tên-miền>/pay/webhook/stripe`, sự kiện `checkout.session.completed` → lấy *Signing secret* (`whsec_…`) → `STRIPE_WEBHOOK_SECRET`.
3. Người chơi bấm gói ★ → trang thanh toán của Stripe (Visa, Mastercard, Apple Pay, Google Pay) → Stripe gọi webhook → server cộng ★ đúng một lần (đơn hàng lưu ở bảng `orders`), tab game đang mở thấy ★ ngay.
4. Thử trên máy không cần Stripe: `PAYMENT_TEST=1` bật trang thanh toán giả (ghi rõ TEST MODE). **Không bao giờ bật trên server công khai.**

## Điều khiển

- **Máy tính:** chuột để lái (xa con cá = nhanh hơn), giữ chuột trái hoặc Shift để tăng tốc, chuột phải hoặc Space để bắn ngư lôi, phím 1–9 gửi emote, M bật/tắt tiếng.
- **Điện thoại / iPad:** joystick ở góc trái, hai nút ở góc phải đáy màn hình.
  - **Trái (MOVE):** joystick cố định ở góc trái dưới; chạm ở nửa trái màn hình và kéo theo hướng muốn đi (tính từ tâm joystick), kéo càng xa càng nhanh.
  - **Nút BOOST (góc phải):** **giữ** = tăng tốc (chạm chỗ nào ở nửa phải màn hình cũng tính là BOOST). Vòng quanh nút hiện lượng tăng tốc còn lại.
  - **Nút FIRE (ngay phía trên nút BOOST, lệch về bên phải):** chỉ hiện khi đang kéo ngư lôi. **Chạm** = bắn thẳng phía trước · **kéo ra một hướng rồi thả** = bắn theo hướng đó · kéo về lại nút rồi thả = hủy. Có thể vừa giữ BOOST vừa bấm FIRE.
  - iPad có cắm chuột / trackpad thì tự chuyển sang điều khiển bằng chuột.

## Chơi cùng bạn bè, clip, thông báo

- **Mời bạn:** nút *👥 Invite friends* (menu, màn hình chết) tạo link `/r/<mã phòng>`; ai mở link sẽ vào đúng phòng đó (nếu phòng đầy hoặc đã đóng thì vào phòng khác và được báo).
- **Thông báo giết liên tiếp:** Double kill, Triple kill, Rampage, Unstoppable (giết liên tiếp trong 6 giây), Killing spree / Dominating / Godlike / Legendary (5/10/20/30 mạng trong một đời), Giant slayer, Boss slayer, King of the sea (lên #1). Có chữ lớn, âm thanh, rung màn hình.
- **Clip huy hoàng:** mỗi lần có thông báo trên, game tự giữ lại clip (tối đa 4 clip mỗi đời + clip lúc chết); màn hình chết có tab để chọn clip rồi Share / Save. Chọn khung **9:16 (TikTok)** ở menu để có video dọc 720×1280, có logo, tên, số vảy, số mạng hạ.
- **Biển thức ăn:** cá từ 150 vảy trở lên chết thì nổ thành rất nhiều mảnh thức ăn bay xa (boss: ~400 mảnh), kèm hiệu ứng "FEEDING FRENZY!".
- **Emote:** phím 1–9 hoặc thanh emote góc dưới trái; ngay sau khi hạ một con cá sẽ hiện bảng *Taunt them!* (HAHA, 😂, EZ, GG…) trong 4 giây.

## Database

- Một file SQLite: `DATA_DIR/game.db` (kèm `game.db-wal`, `game.db-shm` khi đang chạy). Bảng `accounts` (sao, loài cá, tên, id Facebook / TikTok) và `runs` (mỗi lượt chơi: điểm cao nhất, số mạng hạ, thời gian sống, chết vì ai; giữ 50 lượt gần nhất mỗi người).
- Khách chỉ được ghi vào database khi đã có gì đó (sao, cá, đăng nhập, hoặc một lượt chơi đáng kể).
- File `accounts.json` của bản cũ được tự nhập vào lần chạy đầu rồi đổi tên thành `accounts.json.imported`.
- Sao lưu khi server đang chạy: `sqlite3 data/game.db ".backup backup.db"`, hoặc dừng server rồi chép cả thư mục `data/`.

## Đăng nhập Facebook / TikTok

Không đăng nhập vẫn chơi được (tài khoản khách gắn với trình duyệt). Đăng nhập để giữ sao, cá và lịch sử trên mọi thiết bị; nếu tài khoản Facebook / TikTok đã có tài khoản game, tiến độ của khách được gộp vào.

1. Chép `.env.example` thành `.env` (cùng thư mục với `package.json`) rồi điền khóa vào; `npm start` tự đọc file này. `.env` đã nằm trong `.gitignore`.
2. **Facebook:** vào developers.facebook.com → *Create App* → chọn kiểu *Authenticate and request data from users with Facebook Login*. Trong *App settings → Basic* lấy **App ID** và **App Secret** điền vào `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET`. Trong *Facebook Login → Settings* thêm *Valid OAuth Redirect URI*:
   - chạy thử trên máy: `http://localhost:3000/auth/facebook/callback` (không cần `PUBLIC_URL`; app ở chế độ Development chỉ cho tài khoản admin/tester của app đăng nhập),
   - khi đưa lên mạng: `https://<tên-miền>/auth/facebook/callback`, đặt `PUBLIC_URL=https://<tên-miền>` và chuyển app sang *Live* (cần link chính sách quyền riêng tư).
3. **TikTok:** tạo app ở developers.tiktok.com, thêm *Login Kit* (Web), khai báo Redirect URI là `PUBLIC_URL/auth/tiktok/callback` (https, không có query). Đặt `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`. App phải được TikTok duyệt mới cho người ngoài đăng nhập.
4. Nút Facebook luôn hiện trên menu; nếu server chưa có khóa thì bấm vào sẽ báo chưa cấu hình. Nút TikTok chỉ hiện khi đã có khóa TikTok.

## Lịch sử điểm và chia sẻ

- Menu có nút **📜 My scores**: điểm cao nhất, số trận, 10 lượt gần nhất, mỗi lượt có link chia sẻ.
- Mỗi lượt có trang `/s/<mã>` với thẻ Open Graph, nên dán link lên Facebook / Messenger / Zalo sẽ hiện "Tên đạt N vảy…" và nút PLAY NOW.
- **Video vài giây trước khi chết:** trình duyệt tự quay 4–8 giây cuối (khung 960 px, có logo, mp4 trên Chrome / Safari, webm trên Firefox), chạy hoàn toàn ở máy người chơi, không tốn băng thông server. Tắt được bằng ô "Record my last seconds" ở menu.
- Màn hình chết: xem lại video, **Share** (điện thoại: mở bảng chia sẻ của hệ điều hành, gửi thẳng video sang TikTok, Facebook, Messenger, Zalo…), **Save video**, **Copy link**, **Facebook** (chia sẻ link).
- Facebook và TikTok không cho web tự đăng video lên tường người dùng nếu app chưa được duyệt quyền đặc biệt, nên trên máy tính người chơi tải video về rồi tự đăng.

## App iOS và Android (Capacitor)
Thư mục `mobile/` đóng gói chính client web trong `public/` thành app điện thoại. Game không phải viết lại: app chỉ chứa các file của client, và kết nối tới server game qua mạng.

1. Ghi địa chỉ server vào `mobile/server.txt`, một dòng duy nhất.
   - Thử trên Wi-Fi nhà: `http://<IP-laptop>:3000`.
   - Bản phát hành: `https://ten-mien-cua-ban`, bắt buộc https.
   - Có thể dùng biến `SPEARFISH_SERVER` thay cho file này.
2. Chạy `cd mobile && npm install` (chỉ cần một lần).
3. Mỗi lần sửa `public/`, chạy `npm run sync` để copy client vào `mobile/www` và vào cả hai project native.
4. **Android** (làm được trên Windows):
   - Cài Android Studio (đã kèm JDK).
   - Chạy `npm run android`, Android Studio sẽ mở project. Bấm Run để cài lên điện thoại hoặc máy ảo.
   - Để lên Google Play: vào **Build → Generate Signed App Bundle** để tạo file `.aab`.
5. **iOS** (bắt buộc dùng máy Mac có Xcode):
   - Chạy `npm run ios`, Xcode sẽ mở project.
   - Chọn tài khoản Apple Developer, bấm Run để thử, hoặc **Product → Archive** để gửi lên App Store.

Trong app, các gói mua ★ bằng tiền thật đang bị tắt: App Store và Google Play bắt buộc dùng hệ thống thanh toán trong app của họ, phần này chưa làm. Mua bằng ★ kiếm được khi chơi vẫn dùng bình thường.
## Bản CrazyGames

Cùng một mã nguồn, build riêng. Bản web (server phục vụ `public/`) không đổi gì; bản CrazyGames do `npm run build:crazygames` tạo ra:

```
CRAZYGAMES_SERVER=https://<server game> npm run build:crazygames   # bash; PowerShell: $env:CRAZYGAMES_SERVER="https://..."; npm run build:crazygames
                                                                   # hoặc đặt CRAZYGAMES_SERVER / PUBLIC_URL trong .env
```

→ `dist/jabfish-crazygames.zip`, upload lên CrazyGames Developer Portal. File zip nạp SDK v3 và đặt `window.SPEARFISH_PLATFORM = 'crazygames'`; khi đó `public/crazygames.js` bật các thứ sau:

- Quảng cáo dùng `SDK.ad.requestAd`: `midgame` khi bấm PLAY, `rewarded` để x2 ★ trên màn hình chết. Không tải AdSense, không bán "Remove ads".
- Gửi `gameplayStart` / `gameplayStop` (khi vào trận / chết / về menu), `loadingStart` / `loadingStop`, tôn trọng cài đặt `muteAudio`.
- Phòng: `updateRoom` + link mời CrazyGames (`?room=`), nút "join" từ giao diện CrazyGames, Instant Multiplayer (vào thẳng trận).
- Tài khoản CrazyGames thay cho Facebook / TikTok. Server kiểm tra token (RS256, JWKS của CrazyGames, `gameId`) trong `server/crazygames.js`; cần `CRAZYGAMES_GAME_ID` trong `.env` của server.
- Không nạp tiền bằng thẻ (Stripe) và không có link ra ngoài (chia sẻ dùng link mời CrazyGames).

Test trên máy: `npm run build:crazygames:local` (dùng được trong PowerShell), rồi mở `dist/crazygames/` qua một web server tĩnh trên localhost. SDK chạy ở chế độ `local`, hiện chữ thay cho quảng cáo.

## Triển khai lên mạng

Bất kỳ nơi nào chạy được Node.js lâu dài (VPS, Render, Railway, Fly.io…; **không** dùng được hosting tĩnh hay serverless vì cần WebSocket luôn mở):

1. Đưa code lên, chạy `npm install --omit=dev` rồi `npm start` (hoặc dùng `pm2 start server/index.js --name jabfish`).
2. Đặt `PORT` theo yêu cầu của nhà cung cấp.
3. Nếu dùng HTTPS qua reverse proxy (nginx, Caddy, Cloudflare), proxy phải chuyển tiếp WebSocket ở đường dẫn `/ws`. Client tự dùng `wss://` khi trang mở bằng `https://`.

Ví dụ nginx:

```nginx
location / {
  proxy_pass http://127.0.0.1:3000;
  proxy_http_version 1.1;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
  proxy_set_header Host $host;
}
```

## Hiệu năng (đo trên máy dev)

- Một phòng đầy (500 cá, ~40.000–47.000 hạt thức ăn, 275 ngư lôi, 154 tảng đá): mô phỏng ~4–7 ms mỗi bước.
- 150 người chơi + 350 bot cùng phòng: thêm ~7 ms mỗi bước để đóng gói dữ liệu, tổng ~12 ms trên ngân sách 16,7 ms; mỗi người nhận ~29 cập nhật/giây, ~10 KB/s.
- **Mỗi phòng chạy trên một luồng (worker thread) riêng**, nên máy N nhân chạy được khoảng N phòng đông cùng lúc. Một phòng 150 người cần gần trọn 1 nhân: VPS 2 nhân ≈ 2 phòng ≈ 300 người, 4 nhân ≈ 600 người.
- Thỉnh thoảng có bước chậm 30–50 ms do bộ dọn rác (GC) của Node; client có bộ đệm nội suy 100 ms nên không thấy giật.

`index.html` ở thư mục gốc là bản chơi một mình cũ (không cần server), giữ lại để tham khảo.
