#!/bin/bash
# One-command install of CodeArena on a fresh Ubuntu server (made for Oracle Cloud Always Free).
#
#   curl -fsSL https://raw.githubusercontent.com/Girinath11/codearena/main/setup-server.sh | sudo bash
#
# Optional: add your AI key in front:  ... | sudo ANTHROPIC_API_KEY=sk-ant-xxx bash
# Optional: your own domain:            ... | sudo DOMAIN=codearena.example.com bash
# Without a domain, the site gets a free HTTPS address: https://<server-ip>.sslip.io
set -euo pipefail

REPO="https://github.com/Girinath11/codearena.git"
DIR="/opt/codearena"

echo "==> Installing Docker and Git"
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi
apt-get update -qq && apt-get install -y -qq git openssl curl >/dev/null

echo "==> Opening web ports 80 and 443 in the server firewall"
# Oracle's Ubuntu images block everything except SSH with iptables, even after the
# cloud firewall (security list) is opened. These rules allow web traffic through.
if command -v iptables >/dev/null 2>&1; then
  for port in 80 443; do
    iptables -C INPUT -p tcp --dport $port -m state --state NEW -j ACCEPT 2>/dev/null \
      || iptables -I INPUT 6 -p tcp --dport $port -m state --state NEW -j ACCEPT
  done
  if command -v netfilter-persistent >/dev/null 2>&1; then netfilter-persistent save >/dev/null 2>&1 || true; fi
fi

echo "==> Downloading CodeArena"
if [ -d "$DIR/.git" ]; then
  git -C "$DIR" pull --ff-only
else
  git clone "$REPO" "$DIR"
fi
cd "$DIR"

if [ ! -f .env ]; then
  echo "==> Creating settings (.env) with fresh secrets"
  IP="$(curl -fsS https://api.ipify.org || curl -fsS https://ifconfig.me)"
  DOMAIN_VALUE="${DOMAIN:-$IP.sslip.io}"
  if [ -n "${ANTHROPIC_API_KEY:-}" ]; then PROVIDER=anthropic; else PROVIDER=mock; fi
  cp .env.example .env
  sed -i "s|^DOMAIN=.*|DOMAIN=$DOMAIN_VALUE|" .env
  sed -i "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -hex 24)|" .env
  sed -i "s|^JWT_SECRET=.*|JWT_SECRET=$(openssl rand -hex 32)|" .env
  sed -i "s|^AI_PROVIDER=.*|AI_PROVIDER=$PROVIDER|" .env
  sed -i "s|^ANTHROPIC_API_KEY=.*|ANTHROPIC_API_KEY=${ANTHROPIC_API_KEY:-}|" .env
  chmod 600 .env
fi

echo "==> Building the code sandbox images (a few minutes the first time)"
./runner-images/build.sh

echo "==> Building and starting CodeArena (10-15 minutes the first time)"
docker compose up -d --build

DOMAIN_NOW="$(grep '^DOMAIN=' .env | cut -d= -f2)"
echo
echo "============================================================"
echo " CodeArena is starting at:  https://$DOMAIN_NOW"
echo " Give it 1-2 minutes to get its HTTPS certificate."
echo " AI interviewer: $(grep '^AI_PROVIDER=' .env | cut -d= -f2)"
echo "   (to add a key later: sudo nano $DIR/.env, set AI_PROVIDER=anthropic"
echo "    and ANTHROPIC_API_KEY, then: cd $DIR && sudo docker compose up -d)"
echo " Update to the latest code any time: re-run this same command."
echo "============================================================"
