#!/usr/bin/env bash
# Updates the Pi without internet on the Pi: the Mac fetches and builds, then copies the result over the WLAN "L20".
# Usage on the Mac (with internet):
#   bash <(curl -fsSL https://raw.githubusercontent.com/LagZeppelin/livetrak-l20-web/main/pi/update-vom-mac.sh)
# Other Pi address or user: PI=probertus@probertus.local bash <(curl ...)
set -euo pipefail

PI="${PI:-probertus@10.42.0.1}"
WORK="$HOME/l20-pi-update"
REPO="https://github.com/LagZeppelin/livetrak-l20-web.git"
# one password prompt for all ssh/rsync steps below
SOCK="$HOME/.ssh/l20-pi-%r@%h"
SSH="ssh -o ControlMaster=auto -o ControlPath=$SOCK -o ControlPersist=120 -o ConnectTimeout=5"

mkdir -p "$HOME/.ssh"

echo "=== 1/4 Neueste Version holen und bauen (Mac braucht jetzt Internet) ==="
command -v node >/dev/null || { echo "Node.js fehlt auf dem Mac: https://nodejs.org (LTS) installieren, dann nochmal."; exit 1; }
[ -d "$WORK/.git" ] || git clone -q "$REPO" "$WORK"
cd "$WORK"
git fetch -q origin main
git reset -q --hard origin/main
npm ci --no-audit --no-fund --loglevel=error
npm run build
# runtime packages only; they are plain JavaScript, so Mac-built files also run on the Pi.
# --omit=optional skips usocket (native, optional for dbus-next); a copy the Pi built itself is kept below.
rm -rf .pi-modules && mkdir .pi-modules && cp package.json package-lock.json .pi-modules/
(cd .pi-modules && npm ci --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund --loglevel=error)
echo "Gebaut: $(git log -1 --format='%h %s')"

echo
echo "=== 2/4 Jetzt den Mac mit dem WLAN \"L20\" verbinden ==="
read -r -p "Wenn verbunden: Enter drücken " _ </dev/tty
until $SSH "$PI" true 2>/dev/null; do
  echo "Pi ($PI) noch nicht erreichbar, neuer Versuch in 3 Sekunden ... (Abbrechen: ctrl+C)"
  sleep 3
done

echo "=== 3/4 Auf den Pi kopieren ==="
# folder of the running app, as install.sh set it up (normally ~/livetrak-l20-web)
APP="$($SSH "$PI" systemctl show -p WorkingDirectory --value l20-hub)"
[ -n "$APP" ] || { echo "Dienst l20-hub nicht gefunden. Wurde pi/install.sh ausgeführt?"; exit 1; }
# data/ holds the phone assignments on the Pi; never overwrite or delete it
rsync -a --delete -e "$SSH" --exclude node_modules --exclude data --exclude .pi-modules ./ "$PI:$APP/"
rsync -a --delete -e "$SSH" --exclude usocket .pi-modules/node_modules/ "$PI:$APP/node_modules/"

echo "=== 4/4 App auf dem Pi neu starten ==="
$SSH "$PI" "sudo systemctl restart l20-hub && sleep 3 && systemctl is-active l20-hub" ||
  { echo "Die App startet nicht. Bitte Screenshot an Claude schicken."; $SSH "$PI" "journalctl -u l20-hub -n 30 --no-pager"; exit 1; }
$SSH -O exit "$PI" 2>/dev/null || true
echo
echo "Fertig: Der Pi läuft jetzt mit $(git log -1 --format='%h %s')"
