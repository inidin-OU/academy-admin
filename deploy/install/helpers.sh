# shellcheck shell=bash
# The helpers of install.sh (read before its main runs): the portal's certificate address, the operating system
# and its ports, the packages through apt or dnf, automatic security updates and Node.js with corepack. Used by
# the native and the Docker installation alike.

# ── Helpers ─────────────────────────────────────────────────────────────

portal_cert_email() {
  local value
  value=$(setting /etc/academy-portal-deploy.env ACADEMY_CERT_EMAIL)
  # The portal's Docker installation keeps it in its Compose settings.
  [ -n "$value" ] || [ -z "${PORTAL_DIR:-}" ] || [ "$PORTAL_DIR" = none ] || value=$(setting "$PORTAL_DIR/deploy/docker/.env" CERT_EMAIL)
  printf '%s' "$value" | tr -d "\"'"
}

# The major version of a RHEL-like system: 9 or 10.
el_version() { (. /etc/os-release; echo "${VERSION_ID%%.*}"); }

os_family() {
  # shellcheck disable=SC1091
  . /etc/os-release
  case "$ID:${VERSION_ID%%.*}" in
    almalinux:9 | rocky:9 | rhel:9 | almalinux:10 | rocky:10 | rhel:10) echo rhel ;;
    debian:12 | debian:13) echo debian ;;
    ubuntu:24) echo ubuntu ;;
    *) echo "unsupported:$PRETTY_NAME" ;;
  esac
}

port_used() {
  if command -v ss >/dev/null; then ss -Hltn "( sport = :$1 )" 2>/dev/null | grep -q .; else (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; fi
}

port_owner() { ss -Hltnp "( sport = :$1 )" 2>/dev/null | head -1; }

reachable() { timeout 8 bash -c "exec 3<>/dev/tcp/$1/$2" 2>/dev/null; }

# What isn't there yet: a portal on this server brought nginx, certbot and git along.
packages_apt() {
  local wanted=(ca-certificates curl git openssl util-linux xz-utils postgresql-common)
  command -v nginx >/dev/null || wanted+=(nginx)
  command -v certbot >/dev/null || wanted+=(certbot python3-certbot-nginx)
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq "${wanted[@]}" >/dev/null
  # psql and pg_dump of the database server's PostgreSQL (an older pg_dump refuses to dump it; deploy/update.sh
  # pg_client checks): the distribution's where it has that version (Debian 13), else the PostgreSQL project's
  # (Debian 12, Ubuntu 24.04), as the portal's installer does. postgresql-common brings the script that adds its
  # repository with the project's signing key shipped in that package, so apt checks every package against it.
  if ! apt-cache show "postgresql-client-$PG_CLIENT_MAJOR" >/dev/null 2>&1; then
    /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y >/dev/null
  fi
  apt-get install -y -qq "postgresql-client-$PG_CLIENT_MAJOR" >/dev/null
  # Under memory pressure systemd-oomd stops a unit of academy.slice first (deploy/provision.sh starts it and says
  # so when it isn't there). Debian and Ubuntu ship it apart from systemd: the portal's installer installs it too.
  apt-get install -y -qq systemd-oomd >/dev/null 2>&1 || true
  systemctl enable --now nginx >/dev/null
}

packages_dnf() {
  local wanted=(ca-certificates curl git openssl util-linux xz)
  command -v nginx >/dev/null || wanted+=(nginx)
  command -v certbot >/dev/null || wanted+=(certbot python3-certbot-nginx)
  # EPEL from the system's repositories or, on RHEL, from the Fedora project (deploy/epel.sh, the portal's too).
  # shellcheck source=deploy/epel.sh
  . "$here/deploy/epel.sh"
  epel || fail "EPEL could not be installed (above): certbot comes from it"
  dnf install -y -q "${wanted[@]}" >/dev/null
  # psql and pg_dump of the database server's PostgreSQL from the PostgreSQL project's repository (PGDG), as the
  # portal's installer does: the distributions have older ones (RHEL 9 13, RHEL 10 16), which refuse to dump it. Its
  # repository package (fetched over HTTPS, not checked by a signature of its own) brings the project's signing key,
  # and dnf checks every package from there against it. The
  # tools go into /usr/pgsql-<version>/bin, off the PATH: deploy/update.sh and academy-maintenance look there, and
  # the links in /usr/local/bin are for whoever runs them by hand.
  rpm -q pgdg-redhat-repo >/dev/null 2>&1 ||
    dnf install -y -q "https://download.postgresql.org/pub/repos/yum/reporpms/EL-$(el_version)-$(uname -m)/pgdg-redhat-repo-latest.noarch.rpm" >/dev/null
  dnf -qy module disable postgresql >/dev/null 2>&1 || true
  dnf install -y -q "postgresql$PG_CLIENT_MAJOR" >/dev/null
  local b
  for b in psql pg_dump pg_restore; do [ ! -x "/usr/pgsql-$PG_CLIENT_MAJOR/bin/$b" ] || ln -sfn "/usr/pgsql-$PG_CLIENT_MAJOR/bin/$b" "/usr/local/bin/$b"; done
  # nginx may hand requests to the services on 127.0.0.1; the firewall lets the web in.
  # Minimal containers may ship the tools without an active SELinux policy.
  if command -v setsebool >/dev/null && { ! command -v selinuxenabled >/dev/null || selinuxenabled; }; then
    setsebool -P httpd_can_network_connect 1
  fi
  if systemctl is-active -q firewalld; then firewall-cmd -q --permanent --add-service=http --add-service=https && firewall-cmd -q --reload; fi
  systemctl enable --now nginx >/dev/null
}

# Security updates of the operating system by themselves, every day (AUTO_UPDATES=no leaves them
# to you): dnf-automatic with security updates only on RHEL-like systems, unattended-upgrades from
# the security archive on Debian and Ubuntu. They don't restart services or the server: whatever
# runs keeps its old libraries until its next restart (dnf needs-restarting -r, /var/run/reboot-required).
auto_updates() {
  if [ "${AUTO_UPDATES:-yes}" != yes ]; then echo "automatic security updates: off (AUTO_UPDATES=${AUTO_UPDATES})"; return 0; fi
  log "Automatic security updates"
  if command -v dnf >/dev/null; then
    dnf install -y -q dnf-automatic >/dev/null || { warn "dnf-automatic could not be installed: apply security updates by hand"; return 0; }
    local conf=/etc/dnf/automatic.conf
    if [ -f "$conf" ]; then
      sed -i -E 's/^upgrade_type[[:space:]]*=.*/upgrade_type = security/; s/^apply_updates[[:space:]]*=.*/apply_updates = yes/' "$conf"
    fi
    systemctl enable --now dnf-automatic.timer >/dev/null 2>&1 || systemctl enable --now dnf-automatic-install.timer >/dev/null 2>&1 ||
      { warn "dnf-automatic's timer could not be switched on: apply security updates by hand"; return 0; }
    echo "dnf-automatic: security updates every day, applied"
  elif command -v apt-get >/dev/null; then
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq unattended-upgrades >/dev/null || { warn "unattended-upgrades could not be installed: apply security updates by hand"; return 0; }
    printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' > /etc/apt/apt.conf.d/20auto-upgrades
    systemctl enable --now unattended-upgrades >/dev/null 2>&1 || true
    echo "unattended-upgrades: security updates every day"
  fi
}

# Node from nodejs.org, once, unless the system has Node 26 or newer: the version this repository is tested
# with (versions.json, .nvmrc), from an archive with the SHA-256 pinned in deploy/node-release.env. After that
# Node is the server operation's: a later run leaves it alone and deploy/update.sh never touches it (ADR 0025,
# the portal's ADR 0565). pnpm through corepack, which Node no longer ships since 25: from npm at 0.36.0
# (the portal's ADR 0441).
node_runtime() {
  local major arch dir file sums f NODE_VERSION NODE_SHA256_X64 NODE_SHA256_ARM64
  major=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
  # An older installer unpacked Node into /usr/local/lib/nodejs, where SELinux keeps services from
  # running it (below): that one is laid out anew too.
  if [ "$major" -lt 26 ] || [ -d /usr/local/lib/nodejs ]; then
    # The version and its archives' SHA-256 pinned in the repository (deploy/node-release.env).
    # shellcheck source=deploy/node-release.env
    . "$here/deploy/node-release.env"
    log "Node.js $NODE_VERSION"
    case $(uname -m) in x86_64) arch=x64 sums=$NODE_SHA256_X64 ;; aarch64) arch=arm64 sums=$NODE_SHA256_ARM64 ;; *) fail "no Node.js build for $(uname -m)" ;; esac
    dir=$(mktemp -d)
    file=node-v$NODE_VERSION-linux-$arch.tar.xz
    curl -fsSL -o "$dir/$file" "https://nodejs.org/dist/v$NODE_VERSION/$file"
    (cd "$dir" && printf '%s  %s\n' "$sums" "$file" | sha256sum -c --quiet -) || fail "the Node.js download doesn't match the SHA-256 pinned in deploy/node-release.env"
    # Node's own builds since 25 need libatomic.so.1 (the portal's ADR 0441): the distribution's package.
    if ! ldconfig -p 2>/dev/null | grep -q 'libatomic\.so\.1'; then
      if command -v apt-get >/dev/null; then DEBIAN_FRONTEND=noninteractive apt-get install -y -qq libatomic1 >/dev/null; else dnf install -y -q libatomic >/dev/null; fi ||
        fail "libatomic, which Node $NODE_VERSION needs, can't be installed"
    fi
    # Into /usr/local itself, as nodejs.org lays it out: node lands in /usr/local/bin with SELinux's
    # label for programs (bin_t). Unpacked anywhere else under /usr/local/lib it is labelled a library
    # (lib_t), and a systemd service may then not make the JIT's executable memory: V8 stops at once
    # ("Check failed: 12 == errno", SIGTRAP). An older installation's /usr/local/lib/nodejs goes.
    rm -f /usr/local/bin/node /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
    rm -rf /usr/local/lib/nodejs /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack
    tar -xJf "$dir/$file" -C /usr/local --strip-components=1 --no-same-owner --exclude='*/CHANGELOG.md' --exclude='*/README.md' --exclude='*/LICENSE'
    ! command -v restorecon >/dev/null || restorecon -R /usr/local/bin /usr/local/lib/node_modules /usr/local/include/node /usr/local/share 2>/dev/null || true
    rm -rf "$dir"
    hash -r
  fi
  # Node 26 (and a distribution's Node, RHEL 10's for one) comes without corepack: npm brings it, at 0.36.0.
  if ! command -v corepack >/dev/null; then
    log "corepack (through npm)"
    npm install -g --silent --no-fund --no-audit corepack@0.36.0 >/dev/null || fail "corepack can't be installed through npm"
    hash -r
  fi
  # Links an older layout and its corepack left in /usr/local/bin (yarn, pnpm, …) point into the
  # removed /usr/local/lib/nodejs; corepack enable would stop at them.
  for f in /usr/local/bin/*; do
    [ -L "$f" ] || continue
    case $(readlink "$f") in /usr/local/lib/nodejs/* | ../lib/nodejs/*) rm -f "$f" ;; esac
  done
  corepack enable
  export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
  echo "node $(node -v), pnpm through corepack ($(cd "$here" && corepack pnpm -v))"
}
