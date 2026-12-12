#!/usr/bin/env bash
# The server's clock from official time sources (ADR 0300). Run as root:
#   sudo deploy/install-time.sh
# deploy/update.sh runs it on every deploy while deploy/time.conf says OFFICIAL_TIME=on.
#
# Adds the time servers of national metrology institutes to chrony, next to whatever sources the
# server already has (those stay as a fallback):
# - PTB, Germany (legal time, UTC(PTB)): ptbtime1 to ptbtime4.ptb.de, authenticated with NTS;
# - BEV, Austria (legal time): bevtime1 and bevtime2.metrologie.at, authenticated with NTS;
# - METAS, Switzerland (official Swiss time): ntp11 to ntp13.metas.ch, plain NTP (METAS offers no NTS).
# Three institutes in three countries, nine servers: one site or one institute failing changes
# nothing. chrony is told to prefer the authenticated sources (authselectmode prefer): the clock
# follows PTB and BEV while any of them can be selected; the plain ones, METAS and the earlier
# sources of the server, only step in when none can.
#
# This sets the clock right. It is not what time-stamps a signature: that is a time-stamp authority
# (RFC 3161), which signs the time; see ADR 0299.
set -euo pipefail

# Status lines and the run's verdict (log, say, ok, warn, err, fail): deploy/ui.sh, ADR 0626.
# shellcheck source=deploy/ui.sh
declare -F ui_end >/dev/null || . "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/ui.sh"


sources_dir=/etc/academy/chrony
sources=$sources_dir/official-time.sources

[ "$(id -u)" -eq 0 ] || { echo "run as root (sudo)" >&2; exit 1; }
command -v chronyc >/dev/null || { echo "Official time: chrony isn't installed here; the clock stays as the system keeps it"; exit 0; }
conf=""
for candidate in /etc/chrony.conf /etc/chrony/chrony.conf; do [ -f "$candidate" ] && conf=$candidate && break; done
[ -n "$conf" ] || { echo "Official time: no chrony.conf found; the clock stays as the system keeps it"; exit 0; }
systemctl is-active --quiet chronyd 2>/dev/null || systemctl is-active --quiet chrony 2>/dev/null || { echo "Official time: chrony isn't running; the clock stays as the system keeps it"; exit 0; }

install -d -m 0755 "$sources_dir"
cat > "$sources.new" <<'EOF'
# Written by deploy/install-time.sh (ADR 0300); changes here are overwritten.
# PTB, Braunschweig and Berlin (NTS)
server ptbtime1.ptb.de iburst nts
server ptbtime2.ptb.de iburst nts
server ptbtime3.ptb.de iburst nts
server ptbtime4.ptb.de iburst nts
# BEV, Vienna (NTS)
server bevtime1.metrologie.at iburst nts
server bevtime2.metrologie.at iburst nts
# METAS, Bern (no NTS on offer)
server ntp11.metas.ch iburst
server ntp12.metas.ch iburst
server ntp13.metas.ch iburst
EOF
changed=no
cmp -s "$sources.new" "$sources" 2>/dev/null && rm -f "$sources.new" || { mv "$sources.new" "$sources"; changed=yes; }

restart_chrony() { systemctl restart chronyd 2>/dev/null || systemctl restart chrony; }
running() { systemctl is-active --quiet chronyd 2>/dev/null || systemctl is-active --quiet chrony 2>/dev/null; }
# How many of the NTS sources have their keys: the proof that authenticated time gets through.
# chronyc authdata: name, mode, key id, type, key length, last, attempts, NAKs, cookies, cookie length.
with_keys() { chronyc -n authdata 2>/dev/null | awk 'NR > 2 && $2 == "NTS" && $5 > 0 && $9 > 0 { ok++ } END { print ok + 0 }'; }

# One line in chrony's own settings points at the folder; nothing else in them is touched.
if ! grep -qE "^sourcedir[[:space:]]+$sources_dir([[:space:]]|$)" "$conf"; then
  cp -p "$conf" "$conf.before-academy"
  printf '
# Official time sources of the Academy (deploy/install-time.sh, ADR 0300)
sourcedir %s
' "$sources_dir" >> "$conf"
  restart_chrony || true
  if ! running; then
    # chrony didn't take the line: back to the file as it was, rather than a server without a clock.
    cp -p "$conf.before-academy" "$conf"
    restart_chrony || true
    warn "chrony didn't start with the new line; $conf is as it was before, the clock stays on its previous sources"
    exit 1
  fi
  echo "Official time: added \"sourcedir $sources_dir\" to $conf (the file as it was: $conf.before-academy) and restarted chrony"
elif [ "$changed" = yes ]; then
  chronyc reload sources >/dev/null
  echo "Official time: sources reloaded"
fi

# The authenticated sources lead. Left to its default chrony weighs all sources alike and follows
# whichever looks best, which on the first run was one of the server's earlier, unauthenticated
# ones, with PTB and BEV only looking on. "prefer" has it follow the authenticated sources while
# any of them can be selected, and fall back to the others only when none can.
if grep -qE "^authselectmode[[:space:]]" "$conf"; then
  grep -qE "^authselectmode[[:space:]]+(prefer|require)([[:space:]]|$)" "$conf" || echo "Official time: $conf sets authselectmode itself ($(sed -n 's/^authselectmode[[:space:]]*//p' "$conf" | tail -1)); left as it is, so the clock may follow a source without authentication"
else
  cp -p "$conf" "$conf.before-academy-authselect"
  printf '# The authenticated time sources lead (deploy/install-time.sh, ADR 0300)\nauthselectmode prefer\n' >> "$conf"
  restart_chrony || true
  if ! running; then
    cp -p "$conf.before-academy-authselect" "$conf"
    restart_chrony || true
    warn "chrony didn't start with \"authselectmode prefer\"; $conf is as it was before"
    exit 1
  fi
  echo "Official time: added \"authselectmode prefer\" to $conf and restarted chrony"
fi

# The authenticated sources must get through: if none has its keys after half a minute (NTS needs
# TCP 4460 out), the official sources come out again and the clock stays on what it had, with a
# line in the log that says so.
for _ in $(seq 1 30); do [ "$(with_keys)" -gt 0 ] && break; sleep 1; done
if [ "$(with_keys)" -eq 0 ]; then
  rm -f "$sources"
  chronyc reload sources >/dev/null 2>&1 || restart_chrony || true
  warn "no authenticated time source could be reached (NTS, TCP port 4460 outwards): the official sources are taken out again, the clock stays on its previous sources"
  chronyc -n sources 2>/dev/null | sed 's/^/   /' >&2 || true
  exit 1
fi

# How it stands, for the log of the deploy. After a restart a source needs a little to be chosen.
for _ in $(seq 1 20); do chronyc -n sources 2>/dev/null | grep -q '^\^\*' && break; sleep 1; done
echo "Official time: sources (^* the one the clock follows, ^+ combined with it, ^- valid but not used, ^? not usable):"
chronyc -n sources 2>/dev/null | sed 's/^/   /' || true
echo "Official time: $(with_keys) of 6 authenticated (NTS) sources have their keys"
# Whether the source the clock follows is one of the authenticated ones.
followed=$(chronyc -n sources 2>/dev/null | awk '/^\^\*/ { print $2 }')
if [ -n "$followed" ] && chronyc -n authdata 2>/dev/null | awk -v s="$followed" 'NR > 2 && $1 == s && $2 == "NTS" { found = 1 } END { exit !found }'; then
  echo "Official time: the clock follows $followed, an authenticated source"
else
  warn "the clock follows ${followed:-no source yet}, which is not one of the authenticated sources"
fi
chronyc tracking 2>/dev/null | grep -E "^(Reference ID|Stratum|System time|Leap status)" | sed 's/^/   /' || true
