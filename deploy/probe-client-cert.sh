#!/usr/bin/env bash
# The console's probe client certificate and its rotation (ADR 0001; lifetime and rotation ADR 0031, post-quantum
# stage 2). The console reads every server's host probe with it, and its update port (ADR 0029) shows it to the
# servers' update helpers, which pin its key. Nothing here needs a person:
#
#   - the certificate lives a year (PROBE_CLIENT_DAYS); 90 days before its end a next one with a new key is made;
#   - client-ca.crt beside them holds the current one and the next one: every server's update helper fetches it
#     (GET /host-update/client-ca) and its probe trusts both, its helper pins both keys;
#   - 30 days later (or with 30 days left) the next one becomes the current one;
#   - PROBE_CLIENT_KEY_ALG (ec-p256) differing from the current key starts the same rotation: a change of key type is
#     just another rotation. ml-dsa-65 is refused for now (ADR 0034): node_exporter checks this certificate, and Go 1.27
#     leaves ML-DSA out of the signature algorithms it accepts for certificates (golang/go#82536), so OpenSSL would not
#     even send an ML-DSA client certificate. It comes once node_exporter is built with a Go that lists it.
#
# A server without the update helper doesn't fetch client-ca.crt: the console's server status names it while a next
# certificate waits (copy client-ca.crt there and run the probe's install.sh again).
#
#   probe-client-cert.sh <folder>   (root: the console's update, and academy-admin-probe-cert.timer every day)
#
# Sourced (the tests): the functions only.
set -euo pipefail

# Status lines and the run's verdict (log, say, ok, warn, err, fail): deploy/ui.sh, ADR 0626.
# shellcheck source=deploy/ui.sh
declare -F ui_end >/dev/null || . "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/ui.sh"


DAYS=${PROBE_CLIENT_DAYS:-365}
KEY_ALG=${PROBE_CLIENT_KEY_ALG:-ec-p256}
GROUP=${PROBE_CLIENT_GROUP:-academy-admin}
DAY=86400

# The openssl arguments for a new key of the wanted type.
new_key_args() {
  case $KEY_ALG in
    ec-p256) printf '%s\n' -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 ;;
    ml-dsa-65)
      warn "PROBE_CLIENT_KEY_ALG=ml-dsa-65 waits (ADR 0034): node_exporter (Go 1.27) can't check an ML-DSA client certificate yet"
      return 1
      ;;
    *) err "PROBE_CLIENT_KEY_ALG is ec-p256 or ml-dsa-65, not $KEY_ALG"; return 1 ;;
  esac
}

# The key type of a certificate, in PROBE_CLIENT_KEY_ALG's words.
key_alg_of() {
  case $(openssl x509 -noout -text -in "$1" 2>/dev/null | sed -n 's/^ *Public Key Algorithm: *//p' | head -1) in
    id-ecPublicKey) echo ec-p256 ;;
    ML-DSA-65) echo ml-dsa-65 ;;
    *) echo other ;;
  esac
}

# Whether a certificate still runs for $2 days.
runs_for() { openssl x509 -noout -checkend $(($2 * DAY)) -in "$1" >/dev/null 2>&1; }

# How many days ago a certificate began.
days_old() {
  echo $((($(date +%s) - $(date -d "$(openssl x509 -noout -startdate -in "$1" | sed 's/^notBefore=//')" +%s)) / DAY))
}

# A new certificate and key: $dir/$name.crt and .key (made beside, then moved). The key for the console's user only.
make_cert() {
  local dir=$1 name=$2 args list
  # Not mapfile < <(…): a refused key type must stop here, and a process substitution's failure doesn't.
  list=$(new_key_args) || return 1
  mapfile -t args <<< "$list"
  openssl req -x509 -new -nodes "${args[@]}" -days "$DAYS" \
    -keyout "$dir/$name.key.new" -out "$dir/$name.crt.new" -subj "/CN=academy console host probe client $(date -u +%Y-%m-%d)" \
    -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,digitalSignature,keyCertSign" \
    -addext "extendedKeyUsage=clientAuth" 2>/dev/null ||
    { rm -f "$dir/$name.key.new" "$dir/$name.crt.new"; err "the probe client certificate could not be made (openssl)" 2>&1; return 1; }
  chown "root:$GROUP" "$dir/$name.key.new" 2>/dev/null || true
  chmod 0640 "$dir/$name.key.new"
  chmod 0644 "$dir/$name.crt.new"
  mv -f "$dir/$name.key.new" "$dir/$name.key" && mv -f "$dir/$name.crt.new" "$dir/$name.crt"
}

# The round: made once, the next one when due, the switch when the servers had time, and client-ca.crt.
rotate() {
  local dir=$1
  install -d -m 0755 "$dir"
  if [ ! -s "$dir/client.key" ] || [ ! -s "$dir/client.crt" ]; then
    make_cert "$dir" client || return 1
    echo "new probe client certificate: $dir/client.crt (every server's probe needs it: the install guide's step on the host probes)"
  fi
  if [ ! -s "$dir/next.crt" ] && { ! runs_for "$dir/client.crt" 90 || [ "$(key_alg_of "$dir/client.crt")" != "$KEY_ALG" ]; }; then
    make_cert "$dir" next || return 1
    echo "probe client certificate: the next one is made ($KEY_ALG); the servers' update helpers fetch it, it is used in 30 days"
  fi
  if [ -s "$dir/next.crt" ] && { [ "$(days_old "$dir/next.crt")" -ge 30 ] || ! runs_for "$dir/client.crt" 30; }; then
    mv -f "$dir/next.key" "$dir/client.key" && mv -f "$dir/next.crt" "$dir/client.crt"
    echo "probe client certificate: switched to the next one"
  fi
  local f
  for f in client next; do [ ! -s "$dir/$f.crt" ] || cat "$dir/$f.crt"; done > "$dir/client-ca.crt.new"
  chmod 0644 "$dir/client-ca.crt.new"
  if cmp -s "$dir/client-ca.crt.new" "$dir/client-ca.crt"; then rm -f "$dir/client-ca.crt.new"; else mv -f "$dir/client-ca.crt.new" "$dir/client-ca.crt"; fi
}

[ "${BASH_SOURCE[0]}" != "$0" ] || rotate "${1:?usage: probe-client-cert.sh <folder>}"
