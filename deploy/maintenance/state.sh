#!/usr/bin/env bash
# The maintenance window nginx's static maintenance page names (the portal's ADR 0355, the console's ADR 0007):
# from the database into /var/www/academy-maintenance/academy-maintenance.json, the public view only (times,
# phase, the public note; no reason, no names, no test accounts). Run by academy-maintenance-state.timer
# every 30 seconds, apart from the API, so it holds while the API or the web app is down. deploy/update.sh
# puts in the console's release (current), its settings and node.
set -euo pipefail
app=__ACADEMY_APP_DIR__
env_file=__ACADEMY_ENV_FILE__
node=__ACADEMY_NODE__
cd "$app/current/apps/api"
exec "$node" --env-file="$env_file" dist/maintenance-state-cli.js /var/www/academy-maintenance/academy-maintenance.json
