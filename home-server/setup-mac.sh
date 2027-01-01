#!/bin/bash
# Turns a Mac into a private music server: Navidrome plays the music, and
# Tailscale lets your own devices reach it from anywhere. Nothing is opened to
# the public internet. Safe to run again: it carries on from where it stopped.
set -euo pipefail

# The newest Navidrome that runs on macOS 12. From 0.64 on it needs macOS 13.
VERSION=0.63.2
HOME_DIR=/opt/navidrome
MUSIC=/Users/Shared/Music
SERVICE=/Library/LaunchDaemons/navidrome.plist
TAILSCALE_APP=/Applications/Tailscale.app
LOCAL=http://localhost:4533

say() { printf '\n%s\n' "$*"; }
stop() { printf '\nSTOPPED: %s\n' "$*" >&2; exit 1; }

[ "$(uname -s)" = Darwin ] || stop "This only works on a Mac."
[ "$(id -u)" -ne 0 ] || stop "Run this without sudo. It asks for your password when it needs it."
MACOS=$(sw_vers -productVersion)
[ "${MACOS%%.*}" -ge 12 ] || stop "This Mac has macOS $MACOS, and Tailscale needs macOS 12 or newer. Look for an update in System Preferences > Software Update."
case $(uname -m) in
  arm64) CHIP=arm64 ;;
  x86_64) CHIP=amd64 ;;
  *) stop "Unknown type of Mac: $(uname -m)" ;;
esac

say "Your Mac may ask for your password. Nothing shows while you type it. That's normal."
sudo -v

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

if [ ! -x "$HOME_DIR/navidrome" ]; then
  say "1/4  Downloading Navidrome $VERSION..."
  FILE=navidrome_${VERSION}_darwin_$CHIP.tar.gz
  FROM=https://github.com/navidrome/navidrome/releases/download/v$VERSION
  curl -fL --progress-bar -o "$TMP/$FILE" "$FROM/$FILE" || stop "The download failed. Check the internet connection and run this again."
  if curl -fsL -o "$TMP/sums" "$FROM/navidrome_checksums.txt"; then
    WANT=$(awk -v f="$FILE" '$2 == f { print $1 }' "$TMP/sums")
    GOT=$(shasum -a 256 "$TMP/$FILE" | awk '{ print $1 }')
    [ -n "$WANT" ] && [ "$WANT" = "$GOT" ] || stop "The download doesn't match its published checksum, so it was not installed."
  else
    echo "Note: the published checksum couldn't be fetched, so the download was not checked against it."
  fi
  mkdir "$TMP/new"
  tar -xzf "$TMP/$FILE" -C "$TMP/new"
  chmod 755 "$TMP/new/navidrome"
  "$TMP/new/navidrome" --version || stop "Navidrome doesn't run on this Mac. Send Claude everything shown in this window."
  sudo mkdir -p "$HOME_DIR"
  sudo chown "$(id -un)" "$HOME_DIR"
  mv "$TMP/new/navidrome" "$HOME_DIR/navidrome"
else
  say "1/4  Navidrome is already installed."
fi

say "2/4  Preparing the music folder and settings..."
mkdir -p "$MUSIC"
mkdir -p -m 700 "$HOME_DIR/data"
if [ ! -f "$HOME_DIR/navidrome.toml" ]; then
  # Listens on this Mac only. Other devices come in through Tailscale.
  cat > "$HOME_DIR/navidrome.toml" <<EOF
MusicFolder = "$MUSIC"
DataFolder = "$HOME_DIR/data"
Address = "127.0.0.1"
Port = 4533
EOF
  chmod 600 "$HOME_DIR/navidrome.toml"
fi

say "3/4  Starting the music server..."
if [ ! -f "$SERVICE" ]; then
  sudo "$HOME_DIR/navidrome" service install --user "$(id -un)" -c "$HOME_DIR/navidrome.toml"
fi
if ! curl -s -o /dev/null "$LOCAL"; then
  sudo "$HOME_DIR/navidrome" service start || true
  for _ in $(seq 1 30); do curl -s -o /dev/null "$LOCAL" && break; sleep 1; done
fi
curl -s -o /dev/null "$LOCAL" || stop "The music server didn't start. Send Claude everything shown in this window."
# Stay awake while plugged in. A closed lid still puts a MacBook to sleep.
sudo pmset -c sleep 0

say "4/4  Connecting your devices with Tailscale..."
if [ ! -d "$TAILSCALE_APP" ]; then
  if [ "${MACOS%%.*}" -eq 12 ]; then
    # The last Tailscale that runs on macOS 12. The download page only offers newer ones.
    curl -fL --progress-bar -o "$TMP/ts.zip" https://pkgs.tailscale.com/stable/Tailscale-1.102.4-macos.zip || stop "Tailscale couldn't be downloaded. Send Claude everything shown in this window."
    ditto -xk "$TMP/ts.zip" "$TMP/ts"
    # Apple's own check that the app is genuine and unchanged.
    spctl --assess --type execute "$TMP/ts/Tailscale.app" || stop "The Tailscale download didn't pass Apple's check, so it was not installed."
    ditto "$TMP/ts/Tailscale.app" "$TAILSCALE_APP"
    open "$TAILSCALE_APP"
    say "ONE MORE STEP: Tailscale is open. Allow what it asks for and sign in. Then run this again."
    exit 0
  fi
  open https://tailscale.com/download/mac
  say "ONE MORE STEP: install Tailscale from the page that just opened, open it and sign in. Then run this again."
  exit 0
fi
TS=$TAILSCALE_APP/Contents/MacOS/Tailscale
if ! "$TS" status >/dev/null 2>&1; then
  open -a Tailscale
  say "ONE MORE STEP: sign in to Tailscale (its icon is at the top of the screen). Then run this again."
  exit 0
fi
# The first time, this may show a link where you allow HTTPS.
"$TS" serve --bg 4533
"$TS" serve status

open "$LOCAL"
open "$MUSIC"
say "DONE. In the browser page that opened, make your username and password.
Put your MP3s in the folder that opened: $MUSIC
On your iPhone and iPad, use the https address shown above."
