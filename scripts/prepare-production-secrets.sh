#!/bin/bash
# Run as root once on the VM. Never rotate existing credentials during deployment.
set -euo pipefail
umask 077
target=/etc/suomiwow
if [ -d "$target" ]; then
    for file in app.env database.json replica.key backup.yml; do test -s "$target/$file"; done
    exit 0
fi
stage=$(mktemp -d /etc/suomiwow.XXXXXX)
trap 'rmdir "$stage" 2>/dev/null || true' EXIT
admin=$(openssl rand -hex 32)
app=$(openssl rand -hex 32)
backup=$(openssl rand -hex 32)
printf '{"admin":"%s","app":"%s","backup":"%s"}\n' "$admin" "$app" "$backup" > "$stage/database.json"
printf 'MONGODB_URI=mongodb://tracker:%s@mongo:27017/wow_guild_tracker?replicaSet=rs0&authSource=wow_guild_tracker\nOAUTH_TOKEN_KEY=%s\n' "$app" "$(openssl rand -hex 32)" > "$stage/app.env"
printf 'password: "%s"\n' "$backup" > "$stage/backup.yml"
openssl rand -base64 512 > "$stage/replica.key"
chown 999:999 "$stage/replica.key"
chmod 400 "$stage/replica.key"
mv -T "$stage" "$target"
