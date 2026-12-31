#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

if [ ! -f .env ]; then
  echo "Missing .env: copy .env.example and set SPOTIFY_CLIENT_ID first."
  exit 1
fi

# Minimal Wayland kiosk stack.
sudo apt-get update
sudo apt-get install --no-install-recommends -y \
  labwc seatd wlr-randr \
  chromium \
  swayidle wtype \
  fonts-dejavu-core libgl1-mesa-dri xdg-user-dirs \
  curl ca-certificates gnupg git \
  unattended-upgrades

# Install Debian's security updates daily. The package's defaults leave out the Raspberry Pi and
# NodeSource repositories (kernel, Chromium, labwc, Node), whose updates can break the kiosk:
# run `apt full-upgrade` by hand for those and check the screen after. It never reboots by itself.
# https://wiki.debian.org/UnattendedUpgrades
sudo tee /etc/apt/apt.conf.d/20auto-upgrades >/dev/null <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
EOF

# Keep apt's package cache in memory. On disk it is two 69 MB files, rewritten after each daily
# update: about 140 of the 150 MB a day that the Pi wrote to its SD card (measured Dec 2026). Each
# apt command takes a few seconds longer instead. See Dir::Cache in `man apt.conf`.
sudo tee /etc/apt/apt.conf.d/90no-disk-cache >/dev/null <<'EOF'
Dir::Cache::pkgcache "";
Dir::Cache::srcpkgcache "";
EOF

# Node 24 from NodeSource, not apt.
# The server runs its TypeScript through Node's type stripping, which needs Node 22.18+, and
# Trixie ships nodejs 20.19 (EOL Apr 30 2026). Node 24 is supported until Apr 2028.
# NodeSource's nodejs bundles npm and conflicts with Debian's separate npm package.
if ! node --version 2>/dev/null | grep -q '^v24\.'; then
  sudo apt-get remove -y npm || true
  curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi

# Let the server set the panel's backlight over USB HID without root: the pi user is in plugdev.
sudo tee /etc/udev/rules.d/99-vinyl-backlight.rules >/dev/null <<'EOF'
SUBSYSTEM=="hidraw", ATTRS{idVendor}=="0712", ATTRS{idProduct}=="000a", MODE="0660", GROUP="plugdev"
EOF
sudo udevadm control --reload-rules
sudo udevadm trigger --subsystem-match=hidraw

# Console autologin on tty1, through Raspberry Pi's own config tool.
sudo raspi-config nonint do_boot_behaviour B2

# Launch labwc on tty1 login (appended once).
LAUNCH_LINE='if [ -z "$WAYLAND_DISPLAY" ] && [ "$(tty)" = "/dev/tty1" ]; then exec labwc; fi'
grep -qxF "$LAUNCH_LINE" ~/.bash_profile 2>/dev/null || echo "$LAUNCH_LINE" >> ~/.bash_profile

# Build and start the server. Until Spotify is connected, the display says so.
bash pi/deploy.sh

cat <<'MSG'

Install complete. Final steps:

  1. Authorize Spotify (one-time):
       From your laptop, reconnect via SSH with port forwarding:
         ssh -L 3001:127.0.0.1:3001 pi@<this-host>
       Then on the Pi:
         cd ~/vinyl && pnpm setup:spotify
       Open the printed URL in your laptop browser, authorize, done.

  2. sudo reboot

MSG
