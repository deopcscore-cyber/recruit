#!/usr/bin/env bash
# Rebuilds and (re)starts the recruit app container. Safe to re-run any time
# after `git pull` — existing data in the recruit_data volume is untouched.
set -euo pipefail
cd "$(dirname "$0")"
docker compose up -d --build
docker compose ps
