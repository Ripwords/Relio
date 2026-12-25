#!/usr/bin/env bash
# Builds Relio's images for an Intel or AMD server and packs them into
# dist/relio-images.tar.gz. README.md, "Build on another computer", has the rest.
# Afterwards `docker compose build` makes them native to this computer again.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

build() { docker buildx build --platform linux/amd64 --load "$@"; }
build --target migrate --tag relio-migrate:latest --file apps/web/Dockerfile .
build --target run --tag relio-web:latest --file apps/web/Dockerfile .
build --tag relio-backup:latest apps/backup

mkdir -p dist
docker save relio-migrate:latest relio-web:latest relio-backup:latest | gzip > dist/relio-images.tar.gz
du -h dist/relio-images.tar.gz
