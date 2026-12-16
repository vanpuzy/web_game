#!/usr/bin/env bash
# Deploy on the VPS: bring /root/web_game up to GitHub's main and apply it.
#   from your own machine:  npm run deploy        (= git push + ssh into the VPS and run this)
#   on the VPS itself:      tools/deploy.sh [--restart]
# Only fast-forwards: it refuses if the VPS has uncommitted edits or commits GitHub doesn't have
# (code is written on your machine now, never on the server).
# The game server is restarted only when server-side code changed (server/, public/shared.js, packages):
# a restart drops every player from their match. Client-only changes (client.js, store.js, css...) are
# served fresh (no-cache), so players just get them on their next page load. --restart forces one.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "!! The VPS has uncommitted changes, nothing deployed:"; git status --short --untracked-files=no
  echo "   Move them to your machine (or 'git stash' them) first."; exit 1
fi

old=$(git rev-parse HEAD)
git fetch --quiet origin main
if ! git merge --ff-only --quiet origin/main 2>/dev/null; then
  echo "!! The VPS has commits that GitHub's main doesn't (or they diverged), nothing deployed:"
  git log --oneline origin/main..HEAD; exit 1
fi
new=$(git rev-parse HEAD)
if [ -n "$(git log --oneline origin/main..HEAD)" ]; then
  echo "!! Warning: these commits exist only on the VPS, push them to GitHub from your machine:"; git log --oneline origin/main..HEAD
fi

restart=0; [ "${1:-}" = "--restart" ] && restart=1
if [ "$old" = "$new" ]; then
  echo "Already up to date ($(git log -1 --format='%h %s'))"
  [ $restart = 1 ] || exit 0
else
  echo "Updated $(git rev-parse --short "$old") -> $(git rev-parse --short "$new"):"
  git log --oneline "$old..$new"
  changed=$(git diff --name-only "$old" "$new")
  if grep -qE '^package(-lock)?\.json$' <<<"$changed"; then echo "-- packages changed: npm ci"; npm ci --omit=dev --no-audit --no-fund; fi
  grep -qE '^(server/|public/shared\.js$|package(-lock)?\.json$)' <<<"$changed" && restart=1
fi

if [ $restart = 1 ]; then
  echo "-- restarting the game server (players are dropped from their match)"
  systemctl restart spearsea
  sleep 3
  if systemctl is-active --quiet spearsea; then echo "OK: spearsea is running"; journalctl -u spearsea -n 3 --no-pager -o cat
  else echo "!! spearsea failed to start:"; journalctl -u spearsea -n 30 --no-pager -o cat; exit 1; fi
else
  echo "-- client-only change: no restart, players get it on their next page load"
fi
