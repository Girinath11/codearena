#!/bin/sh
# One-command deploy on a fresh Ubuntu server (AWS EC2, DigitalOcean, Oracle Cloud...).
# Run from the project folder:  sudo ./deploy.sh
set -e
cd "$(dirname "$0")"

if [ ! -f .env ]; then
  echo "Create .env first:  cp .env.example .env  and fill in DOMAIN, passwords and your AI key."
  exit 1
fi

if ! command -v docker >/dev/null 2>&1; then
  echo "Installing Docker..."
  curl -fsSL https://get.docker.com | sh
fi

echo "Building the code sandbox images (first time takes a few minutes)..."
./runner-images/build.sh

echo "Building and starting CodeArena..."
docker compose up -d --build

echo
echo "Done. Open https://$(grep '^DOMAIN=' .env | cut -d= -f2) in a minute or two (HTTPS is set up automatically)."
echo "Logs:    docker compose logs -f"
echo "Update:  git pull && sudo ./deploy.sh"
