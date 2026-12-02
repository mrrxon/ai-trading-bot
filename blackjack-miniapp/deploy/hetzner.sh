#!/usr/bin/env bash
# Blackjack Telegram Mini App — Hetzner (Ubuntu/Debian) serverga o'rnatish.
#
# Ishlatish (root sifatida):
#   BOT_TOKEN='123:ABC...' bash hetzner.sh
# Ixtiyoriy:
#   DOMAIN=blackjack.example.com   — o'z domeningiz (A yozuvi server IP'siga qaragan bo'lsin)
#                                    berilmasa, <ip>.sslip.io ishlatiladi (domen shart emas)
#   ADMIN_IDS=123,456              — botda /give va /balans ishlata oladigan Telegram ID'lar
#   REPO_URL=...  BRANCH=...       — boshqa repo/branch
#
# Skriptni qayta ishga tushirish xavfsiz: kodni yangilaydi va xizmatni qayta yoqadi.
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/mrrxon/ai-trading-bot.git}"
BRANCH="${BRANCH:-claude/telegram-blackjack-bot-dadkfw}"
APP_DIR=/opt/blackjack
APP_USER=blackjack
PORT=3000

[ "$(id -u)" -eq 0 ] || { echo "root sifatida ishga tushiring (sudo -i)"; exit 1; }

if [ -z "${BOT_TOKEN:-}" ] && [ -f "$APP_DIR/app/.env" ]; then
  BOT_TOKEN="$(grep '^BOT_TOKEN=' "$APP_DIR/app/.env" | cut -d= -f2-)"
fi
[ -n "${BOT_TOKEN:-}" ] || { echo "BOT_TOKEN kerak: BOT_TOKEN='...' bash hetzner.sh"; exit 1; }
if [ -z "${ADMIN_IDS:-}" ] && [ -f "$APP_DIR/app/.env" ]; then
  ADMIN_IDS="$(grep '^ADMIN_IDS=' "$APP_DIR/app/.env" | cut -d= -f2- || true)"
fi

if [ -z "${DOMAIN:-}" ]; then
  IP="$(curl -4 -fsS https://api.ipify.org || hostname -I | awk '{print $1}')"
  DOMAIN="${IP//./-}.sslip.io"
fi
echo "==> Domen: $DOMAIN"

echo "==> Paketlar"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq curl git ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https >/dev/null

if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 18 ]; then
  echo "==> Node.js 22"
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null
  apt-get install -y -qq nodejs >/dev/null
fi

if ! command -v caddy >/dev/null; then
  echo "==> Caddy (avtomatik HTTPS)"
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -qq
  apt-get install -y -qq caddy >/dev/null
fi

echo "==> Kod"
id "$APP_USER" >/dev/null 2>&1 || useradd --system --home "$APP_DIR" --shell /usr/sbin/nologin "$APP_USER"
mkdir -p "$APP_DIR"
if [ -d "$APP_DIR/repo/.git" ]; then
  git -C "$APP_DIR/repo" fetch -q origin "$BRANCH"
  git -C "$APP_DIR/repo" checkout -q -B "$BRANCH" FETCH_HEAD
else
  git clone -q --depth 1 --branch "$BRANCH" "$REPO_URL" "$APP_DIR/repo" || {
    echo "Repo klon qilinmadi. Repo private bo'lsa: REPO_URL='https://<token>@github.com/mrrxon/ai-trading-bot.git'"; exit 1; }
fi
ln -sfn "$APP_DIR/repo/blackjack-miniapp" "$APP_DIR/app"
(cd "$APP_DIR/app" && npm ci --omit=dev --silent)

cat > "$APP_DIR/app/.env" <<EOF
BOT_TOKEN=$BOT_TOKEN
WEBAPP_URL=https://$DOMAIN
PORT=$PORT
DEV_MODE=0
START_BALANCE=1000
ADMIN_IDS=${ADMIN_IDS:-}
EOF
chmod 600 "$APP_DIR/app/.env"
mkdir -p "$APP_DIR/app/data"
chown -R "$APP_USER:$APP_USER" "$APP_DIR"

echo "==> systemd xizmati"
cat > /etc/systemd/system/blackjack.service <<EOF
[Unit]
Description=Blackjack Telegram Mini App
After=network-online.target
Wants=network-online.target

[Service]
User=$APP_USER
WorkingDirectory=$APP_DIR/app
ExecStart=/usr/bin/node src/server.js
Restart=always
RestartSec=3
Environment=NODE_ENV=production
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=$APP_DIR/app/data

[Install]
WantedBy=multi-user.target
EOF

echo "==> Caddy (HTTPS -> :$PORT)"
cat > /etc/caddy/Caddyfile <<EOF
$DOMAIN {
	encode gzip
	reverse_proxy 127.0.0.1:$PORT
}
EOF

if command -v ufw >/dev/null && ufw status | grep -q active; then
  ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null
fi

systemctl daemon-reload
systemctl enable -q --now blackjack
systemctl restart blackjack
systemctl reload caddy || systemctl restart caddy

sleep 3
if curl -fsS "http://127.0.0.1:$PORT/health" >/dev/null; then
  echo
  echo "✅ Tayyor!  Mini App: https://$DOMAIN"
  echo "   Botga /start yuboring. Loglar: journalctl -u blackjack -f"
else
  echo "❌ Server ishga tushmadi. Loglar: journalctl -u blackjack -n 50"
  exit 1
fi
