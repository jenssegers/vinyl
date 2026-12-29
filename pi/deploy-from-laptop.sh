#!/usr/bin/env bash
# Updates the Pi over SSH, once the commit is pushed and its checks on GitHub passed.
# Needs the GitHub CLI, logged in, and an SSH key on the Pi.
set -euo pipefail

cd "$(dirname "$0")/.."

# The Pi pulls origin/master, so anything that isn't pushed there would be left out.
git fetch --quiet origin master
if [ -n "$(git status --porcelain)" ] || [ "$(git rev-parse HEAD)" != "$(git rev-parse origin/master)" ]; then
  echo "Commit and push first: the Pi installs origin/master, which differs from this checkout."
  exit 1
fi

run=$(gh run list --workflow check.yml --commit "$(git rev-parse HEAD)" --limit 1 --json databaseId --jq '.[].databaseId')
if [ -z "$run" ]; then
  echo "GitHub hasn't started the checks for this commit yet. Try again in a moment."
  exit 1
fi

# Waits for checks that still run, and fails if they did.
gh run watch "$run" --exit-status

# `-t` lets sudo on the Pi ask for its password.
ssh -t pi@raspberrypi.local vinyl/pi/update.sh
