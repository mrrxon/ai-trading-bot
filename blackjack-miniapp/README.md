# 🃏 Telegram Blackjack — Multiplayer Mini App

Telegram bot + Mini App ko'rinishidagi multiplayer Blackjack o'yini. Bir stolda 5 tagacha o'yinchi,
real vaqtda (WebSocket) o'ynaladi. Barcha o'yin mantiqi serverda — mijoz faqat buyruq yuboradi.

## Imkoniyatlar
- Stol yaratish, 5 harfli kod yoki Telegram havolasi orqali do'stlarni taklif qilish
- Hit / Stand / Double / **Split** (bir xil qiymatli 2 karta, 4 qo'lgacha; tuzlarga bittadan karta), Blackjack 3:2, diler 17 gacha oladi, 17–20 da esa stoldagi tikishlarga qarab: yutqazayotgan bo'lsa tavakkal qilib yana oladi, dilerning yopiq kartasini tekshirish (peek)
- 6 kolodali "shoe", kriptografik aralashtirish, 75% dan keyin qayta aralashtirish
- Tikish (15 s) va navbat (25 s) taymerlari, vaqt tugasa avtomatik Stand
- Telegram `initData` imzosi serverda tekshiriladi (soxta foydalanuvchi kira olmaydi)
- Virtual chiplar (boshlang'ich 1000), chiplar tugasa soatiga bir marta bonus
- Telegram mavzusi (dark/light), haptic feedback, BackButton
- Uzilib qolsa avtomatik qayta ulanish

## Ishga tushirish
1. [@BotFather](https://t.me/BotFather) da bot yarating va tokenni oling.
2. Sozlamalar:
   ```bash
   cd blackjack-miniapp
   cp .env.example .env   # BOT_TOKEN va WEBAPP_URL ni kiriting
   npm install
   npm start
   ```
3. Mini App uchun **HTTPS** manzil kerak. Lokal sinash uchun:
   `npx localtunnel --port 3000` yoki `cloudflared tunnel --url http://localhost:3000`
   va chiqqan URL'ni `WEBAPP_URL` ga yozing.
4. Botga `/start` yuboring → "🎮 O'ynash".

### Telegram'siz sinash
```bash
npm run dev   # DEV_MODE=1
```
`http://localhost:3000` ni ikkita brauzer oynasida oching — har biri alohida o'yinchi.
⚠️ Prod serverda `DEV_MODE=0` bo'lsin.

### Testlar
```bash
npm test
```

## Tuzilma
```
src/game.js     — o'yin mantiqi (Shoe, Room, to'lovlar)
src/server.js   — Express + WebSocket server, xonalar
src/auth.js     — Telegram initData tekshiruvi
src/wallet.js   — chip balanslari (data/balances.json)
src/bot.js      — /start, /help, menyu tugmasi (long polling)
public/         — Mini App (HTML/CSS/JS, build kerak emas)
```

## Deploy
Har qanday Node.js 18+ hosting (Railway, Render, Fly.io, VPS + nginx). WebSocket `/ws` yo'lida ishlaydi,
reverse proxy'da `Upgrade` sarlavhalarini o'tkazing. Bitta process ishlatilsin (xonalar xotirada saqlanadi).

> Chiplar virtual va hech qanday real pul qiymatiga ega emas. Haqiqiy pulga o'yin qilish
> ko'p mamlakatlarda litsenziya talab qiladi va Telegram qoidalari bilan cheklangan.

## Render.com'ga deploy (bepul)
1. https://render.com da GitHub orqali ro'yxatdan o'ting.
2. **New → Blueprint** → `mrrxon/ai-trading-bot` repozitoriysini tanlang (repo ildizidagi `render.yaml` o'qiladi).
3. `BOT_TOKEN` so'ralganda BotFather tokenini kiriting → **Apply**.
4. Deploy tugagach botga `/start` yuboring. `WEBAPP_URL` avtomatik (`RENDER_EXTERNAL_URL`) olinadi.

Eslatma: bepul tarifda 15 daqiqa faolsizlikdan so'ng server "uxlaydi" (birinchi ochilish ~30–50 s),
va qayta deploy'da `data/balances.json` tozalanadi. Doimiy balans uchun pullik disk yoki DB ulang.

## Hetzner / har qanday Ubuntu VPS'ga deploy
Serverga SSH bilan kiring (root) va:
```bash
curl -fsSL https://raw.githubusercontent.com/mrrxon/ai-trading-bot/claude/telegram-blackjack-bot-dadkfw/blackjack-miniapp/deploy/hetzner.sh -o hetzner.sh
BOT_TOKEN='BOTFATHER_TOKENINGIZ' bash hetzner.sh
```
Skript Node.js 22, Caddy (avtomatik HTTPS), systemd xizmatini o'rnatadi. Domen bo'lmasa
`<ip>.sslip.io` manzili ishlatiladi. O'z domeningiz uchun: `DOMAIN=bj.example.com BOT_TOKEN=... bash hetzner.sh`.
Yangilash uchun skriptni qayta ishga tushiring (token qayta so'ralmaydi).

## Admin: chip qo'shish
`.env` da `ADMIN_IDS=<sizning Telegram ID>` bo'lsa, botga shaxsiy chatda yozing:
- `/give 100000` — o'zingizga 100 000 chip
- `/give 1374649202 100000` — boshqa o'yinchiga (Telegram ID bo'yicha)
- `/balans` yoki `/balans ID` — balansni ko'rish

Admin bo'lmagan foydalanuvchiga bot uning ID'sini aytadi (ID'ni bilish uchun qulay).
