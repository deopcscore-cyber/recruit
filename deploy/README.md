# Deploying recruit to a shared Hetzner server

This bundle assumes the server already runs other apps behind a host-level
Caddy (ports 80/443), and that this app must not disturb them.

## Already have a server running other apps?

This app is built to sit quietly next to others:

- The container only binds to `127.0.0.1:${APP_PORT}` — never exposed to the
  internet directly. Only the host's existing Caddy reaches it, over
  `reverse_proxy`, exactly like the other apps on the box.
- All persistent data (users, candidates, resumes, photos, sessions) lives in
  one named Docker volume, `recruit_data` — it does not touch any other
  app's files or volumes.
- Pick an `APP_PORT` that's free on the host (check with
  `ss -tlnp | grep LISTEN`) and put it in `deploy/.env` and
  `deploy/Caddyfile.shared`.

## One-time setup

1. `cp deploy/env.template deploy/.env` is just the checklist — the real
   values come from Railway (Project → Variables → Raw Editor → copy), pasted
   into `deploy/.env` on the server. `chmod 600 deploy/.env` afterward.
2. `cd deploy && docker compose up -d --build`
3. Confirm it's up: `curl -s http://127.0.0.1:${APP_PORT}/health` should
   return `{"status":"ok",...}`.
4. Add the block from `Caddyfile.shared` to the host's
   `/etc/caddy/Caddyfile`, then `caddy validate` before reloading.

## Restoring data from the old Railway deployment

The Railway volume and this app's `recruit_data` volume hold the exact same
file layout (`users.json`, `candidates.json`, `resumes/`, `photos/`,
`sessions/`) — restoring is a straight copy-in, nothing to transform.

1. Get the backup file (`recruit-pro-backup-YYYY-MM-DD.tar.gz`) onto the
   server, e.g. `scp` it from wherever it was downloaded to
   `/opt/recruit/deploy/backup.tar.gz`.
2. Stop the app so nothing writes to the volume mid-restore:
   `docker compose stop recruit`
3. Extract the backup into the volume (this only touches the `recruit_data`
   volume — nothing else on the server):
   ```
   docker run --rm \
     -v recruit_data:/data \
     -v /opt/recruit/deploy:/backup \
     alpine sh -c "rm -rf /data/* /data/.[!.]* 2>/dev/null; tar xzf /backup/backup.tar.gz -C /data"
   ```
4. Start it back up: `docker compose start recruit`
5. Log in with an existing account from the old site and confirm your
   contacts/candidates are there before doing anything else (like DNS).

## Going live

Only after data is restored and verified: point `recruit.velaiops.com`'s DNS
A record at this server's IP (same domain as before — so no changes needed in
Google/Microsoft/Zoho's OAuth app settings, since those are tied to the
domain, not the server). DNS can take a few minutes to a few hours to
propagate. Once it resolves here and `https://recruit.velaiops.com` loads
correctly, the Railway service can be cancelled.
