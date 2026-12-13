#!/usr/bin/env bash
# Rebuilds packages/brand/kit: every static brand asset as a ready-to-send file.
# Usage: pnpm brand:kit
# ponytail: needs macOS (sips) and Homebrew's rsvg-convert; move the logo steps into the media
# renderer if someone has to build this on Linux.
set -euo pipefail

root="$(cd "$(dirname "$0")/../../.." && pwd)"
brand="$root/packages/brand"
kit="$brand/kit"
out="$root/apps/media/out"

command -v rsvg-convert >/dev/null || {
  echo "brand:kit needs rsvg-convert: brew install librsvg" >&2
  exit 1
}

# Start clean so a removed asset leaves nothing behind; the README is hand-written, so it stays.
mkdir -p "$kit"
find "$kit" -mindepth 1 -maxdepth 1 ! -name README.md -exec rm -rf {} +
mkdir -p "$kit"/logo/{svg,png,png-bg,square} "$kit"/{social,cards,backgrounds,web}

# Logos: the master SVGs, transparent PNGs, and PNGs on their own ground with clear space around.
for form in mark-as-v wordmark stacked; do
  for theme in dark light; do
    if [ "$theme" = dark ]; then file="verticals-$form" ground=08110E; else file="verticals-$form-light" ground=F3F5F1; fi
    cp "$brand/logo/$file.svg" "$kit/logo/svg/"
    rsvg-convert -w 2000 "$brand/logo/$file.svg" -o "$kit/logo/png/$file.png"
    padded="$kit/logo/png-bg/verticals-$form-$theme-bg.png"
    rsvg-convert -w 2000 -b "#$ground" "$brand/logo/$file.svg" -o "$padded"
    height=$(sips -g pixelHeight "$padded" | awk '/pixelHeight/ { print $2 }')
    sips --padToHeightWidth $((height + 480)) 2480 --padColor "$ground" "$padded" >/dev/null 2>&1
  done
done

# Renders one media post; SCALE multiplies its pixel size.
render() { SCALE="${2:-1}" pnpm -C "$root" --silent media:render "$1" >/dev/null; }

render x-avatar 2
cp "$out/x-avatar/01.png" "$kit/logo/square/verticals-square-dark-800.png"
cp "$out/x-avatar/02.png" "$kit/logo/square/verticals-square-light-800.png"

render x-header
cp "$out/x-header/01.png" "$kit/social/x-header-1500x500.png"
render x-header 2
cp "$out/x-header/01.png" "$kit/social/x-header-3000x1000.png"
render og-image
cp "$out/og-image/01.png" "$kit/social/og-image-1200x630.png"
render linkedin-banner
cp "$out/linkedin-banner/01.png" "$kit/social/linkedin-banner-1584x396.png"
render youtube-banner
cp "$out/youtube-banner/01.png" "$kit/social/youtube-banner-2560x1440.png"
render discord-banner 2
cp "$out/discord-banner/01.png" "$kit/social/discord-banner-1920x1080.png"

render brand-cards
cp "$out/brand-cards/01.png" "$kit/cards/brand-card-dark-1600x900.png"
cp "$out/brand-cards/02.png" "$kit/cards/logo-card-light-1600x900.png"
render x-banners
cp "$out/x-banners/01.png" "$kit/cards/beginners-guide-1600x900.png"
cp "$out/x-banners/02.png" "$kit/cards/how-it-works-1600x900.png"

for svg in "$brand"/assets/backgrounds/*.svg "$brand"/assets/effects/*.svg; do
  rsvg-convert -w 1920 "$svg" -o "$kit/backgrounds/$(basename "$svg" .svg).png"
done

cp "$root"/apps/web/public/favicon/* "$root/apps/web/public/email/waitlist-hero.png" "$kit/web/"

echo "packages/brand/kit: $(find "$kit" -type f ! -name README.md | wc -l | tr -d ' ') files"
