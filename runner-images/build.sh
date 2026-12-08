#!/bin/sh
# Builds the four sandbox images the runner uses. Run once on the server.
set -e
cd "$(dirname "$0")"
for lang in python javascript cpp java; do
  docker build -t "codearena-$lang:latest" "$lang"
done
