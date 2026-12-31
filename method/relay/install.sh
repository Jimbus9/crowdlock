#!/usr/bin/env bash
# Turns a new, empty Ubuntu 24.04 server into a Crowdlock relay. Run it again to
# update: the posts it holds are kept.
#
#   sudo bash install.sh relay.example.org
#
# The name must already point at the server. README.md beside this has the steps.
set -euo pipefail
cd "$(dirname "$0")"

# strfry 1.1.4, by its full commit, so what is built can't change under us.
STRFRY=22552a9602e3d926fe9be6f4d75481c5c89c1f93
RELAY="${1:-}"
say() { printf '\n== %s\n' "$*"; }
stop() { printf '\nStopped: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || stop "run it with sudo in front."
[[ "$RELAY" =~ ^[a-z0-9-]+(\.[a-z0-9-]+)+$ ]] || stop "say the relay's name after the command, like relay.example.org"
system="$(. /etc/os-release; echo "$PRETTY_NAME")" # by itself: that file has a NAME and an ID of its own
[[ "$system" = "Ubuntu 24.04"* ]] || stop "this is written for Ubuntu 24.04, and this server is $system."

say "Getting Ubuntu's own updates and the parts needed (a few minutes)"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get upgrade -yq
apt-get install -yq git g++ make libssl-dev zlib1g-dev liblmdb-dev libflatbuffers-dev libsecp256k1-dev libzstd-dev \
  nginx certbot ufw unattended-upgrades python3 python3-websocket openssl

if [ "$(cat /usr/local/lib/crowdlock-relay/built 2>/dev/null)" != "$STRFRY" ]; then
  say "Building the relay software from its source (5 to 20 minutes)"
  work="$(mktemp -d)"; swap=""
  tidy() { [ -z "$swap" ] || swapoff "$swap" 2>/dev/null || true; rm -rf "$work"; }
  trap tidy EXIT
  # Building needs more memory than a small server has: one job at a time there,
  # and this lends it some disk.
  if [ "$(awk '/MemAvailable|SwapFree/ {n+=$2} END {print int(n/1024)}' /proc/meminfo)" -lt 3500 ]; then
    fallocate -l 3G "$work/swap" && chmod 600 "$work/swap" && mkswap -q "$work/swap" >/dev/null && swapon "$work/swap" && swap="$work/swap"
  fi
  git init -q "$work/strfry"
  git -C "$work/strfry" fetch -q --depth 1 https://github.com/hoytech/strfry "$STRFRY"
  git -C "$work/strfry" checkout -q FETCH_HEAD
  git -C "$work/strfry" submodule update -q --init --depth 1
  make -C "$work/strfry" setup-golpe >/dev/null
  jobs="$(nproc)"; [ "$(awk '/MemTotal/ {print int($2/1048576)}' /proc/meminfo)" -ge 6 ] || jobs=1
  make -C "$work/strfry" -j"$jobs" OPT=-O2 > "$work/build.log" 2>&1 || { tail -20 "$work/build.log"; stop "the relay software didn't build. Send Claude the lines above."; }
  strip "$work/strfry/strfry"
  install -D -m 755 "$work/strfry/strfry" /usr/local/bin/strfry.new
  mv /usr/local/bin/strfry.new /usr/local/bin/strfry
  mkdir -p /usr/local/lib/crowdlock-relay && echo "$STRFRY" > /usr/local/lib/crowdlock-relay/built
  tidy; trap - EXIT
fi

say "Setting it up"
id crowdlock-relay >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin crowdlock-relay
install -d -o crowdlock-relay -g crowdlock-relay -m 750 /var/lib/crowdlock-relay
install -d -o crowdlock-relay -g crowdlock-relay -m 755 /var/www/crowdlock-relay
install -D -m 755 -t /usr/local/lib/crowdlock-relay policy.py fill.py status.py
install -m 644 strfry.conf /etc/crowdlock-relay.conf

# Only errors are logged. strfry would otherwise write down every visitor's address.
hardened='User=crowdlock-relay
Environment=CROWDLOCK_RELAY_DATA=/var/lib/crowdlock-relay PYTHONDONTWRITEBYTECODE=1
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
NoNewPrivileges=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictSUIDSGID=yes
CapabilityBoundingSet=
ReadWritePaths=/var/lib/crowdlock-relay /var/www/crowdlock-relay'
cat > /etc/systemd/system/crowdlock-relay.service <<UNIT
[Unit]
Description=Crowdlock relay
After=network.target

[Service]
ExecStart=/usr/local/bin/strfry --config=/etc/crowdlock-relay.conf --verbosity=ERROR relay
Restart=always
RestartSec=5
LimitNOFILE=20000
$hardened

[Install]
WantedBy=multi-user.target
UNIT
timer() { # name, what it does, when
  printf '[Unit]\nDescription=Crowdlock relay: %s\nAfter=network-online.target crowdlock-relay.service\nWants=network-online.target\n\n[Service]\nType=oneshot\nExecStart=/usr/local/lib/crowdlock-relay/%s.py\nLimitNOFILE=20000\n%s\n' "$2" "$1" "$hardened" > "/etc/systemd/system/crowdlock-relay-$1.service"
  printf '[Unit]\nDescription=Crowdlock relay: %s\n\n[Timer]\n%s\n\n[Install]\nWantedBy=timers.target\n' "$2" "$3" > "/etc/systemd/system/crowdlock-relay-$1.timer"
}
timer fill "take in what other relays hold" $'OnCalendar=daily\nRandomizedDelaySec=6h\nPersistent=true'
timer status "write down how it is doing" $'OnBootSec=1min\nOnUnitActiveSec=5min'

cat > /etc/apt/apt.conf.d/52crowdlock-relay <<'APT'
// Security updates by themselves, and a restart at 04:30 when one needs it.
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "04:30";
APT

say "Closing every door but three: this login, and the web's two"
for port in $(sshd -T 2>/dev/null | awk '$1=="port" {print $2}' | grep . || echo 22); do ufw allow "$port/tcp" >/dev/null; done
ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null
ufw logging off >/dev/null # it would note the addresses it turns away
ufw --force enable >/dev/null

systemctl daemon-reload
systemctl enable -q crowdlock-relay crowdlock-relay-fill.timer crowdlock-relay-status.timer
systemctl restart crowdlock-relay

say "Getting its certificate"
site() {
  sed -e "s/RELAY_NAME/$RELAY/" -e "s#CERTIFICATES#$1#" nginx.conf > /etc/nginx/sites-available/crowdlock-relay
  # Some servers have no newer-style (IPv6) addresses at all, and nginx won't start if told to use them.
  [ -e /proc/net/if_inet6 ] || sed -i '/listen \[::\]/d' /etc/nginx/sites-available/crowdlock-relay
  ln -sf ../sites-available/crowdlock-relay /etc/nginx/sites-enabled/
  nginx -t -q
  systemctl reload-or-restart nginx
}
rm -f /etc/nginx/sites-enabled/default
own="/etc/crowdlock-relay-certificate/$RELAY"
if [ ! -e "/etc/letsencrypt/live/$RELAY/fullchain.pem" ]; then
  # A home-made one first, so that nginx can start and show Let's Encrypt the way in.
  mkdir -p "$own"
  [ -e "$own/fullchain.pem" ] || openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -subj "/CN=$RELAY" -addext "subjectAltName=DNS:$RELAY" -keyout "$own/privkey.pem" -out "$own/fullchain.pem" 2>/dev/null
  chmod 600 "$own/privkey.pem"
  site "$own"
  if [ "${CROWDLOCK_RELAY_TRIAL:-}" != 1 ]; then
    certbot certonly -n --webroot -w /var/www/crowdlock-relay -d "$RELAY" --agree-tos --register-unsafely-without-email --deploy-hook "systemctl reload nginx" \
      || stop "Let's Encrypt couldn't reach $RELAY. Check that the name points at this server, wait ten minutes, and run the same command again."
  fi
fi
[ ! -e "/etc/letsencrypt/live/$RELAY/fullchain.pem" ] || site "/etc/letsencrypt/live/$RELAY"

say "Taking in the posts other relays hold (a few minutes)"
systemctl start crowdlock-relay-fill || echo "Not all of it worked. It tries again every day."
systemctl start crowdlock-relay-fill.timer crowdlock-relay-status.timer
systemctl start crowdlock-relay-status

systemctl is-active -q crowdlock-relay || stop "the relay isn't running. Send Claude what this says: journalctl -u crowdlock-relay -n 20"
say "Done. The relay is wss://$RELAY"
cat /var/www/crowdlock-relay/status.json; echo
[ ! -e /var/run/reboot-required ] || echo "Ubuntu wants a restart. It does that by itself at 04:30."
