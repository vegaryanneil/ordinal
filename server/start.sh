#!/bin/sh
# Container entrypoint: the data volume is mounted root-owned, so hand it to
# the unprivileged "node" user, then run the server as that user.
set -e
mkdir -p "$(dirname "${DB_PATH:-/data/courtside.db}")"
chown -R node:node "$(dirname "${DB_PATH:-/data/courtside.db}")"
exec setpriv --reuid=node --regid=node --init-groups node --import tsx server/index.ts
