# shellcheck shell=bash
# The web side and the team (deploy/update.sh, read before its main runs): the nginx site and the legacy host
# names, the maintenance page, the inventory of the release, the platform team's first accounts and finding pnpm.

# The site for admin.<base host>: the web app, and /api/ to the API on the same host.
nginx_site() {
  local domain=$1 web=$2 api=$3 file link=""
  command -v nginx >/dev/null || { warn "nginx not found: serve $domain by hand (/ → 127.0.0.1:$web, /api/ → 127.0.0.1:$api)" 2>&1; return 0; }
  if [ -d /etc/nginx/sites-available ] && [ -d /etc/nginx/sites-enabled ]; then
    file=/etc/nginx/sites-available/$domain; link=/etc/nginx/sites-enabled/$domain
  else
    file=/etc/nginx/conf.d/$domain.conf
  fi
  if [ ! -f "$file" ]; then
    sed -e "s/admin\.academy\.example\.com/$domain/g" -e "s/127\.0\.0\.1:3002/127.0.0.1:$web/" -e "s/127\.0\.0\.1:4100/127.0.0.1:$api/" "$dir/deploy/nginx-admin.conf" > "$file"
    [ -z "$link" ] || ln -sf "../sites-available/$domain" "$link"
    if nginx -t >/dev/null 2>&1 && systemctl reload nginx; then
      echo "nginx serves $domain over HTTP ($file)"
    else
      rm -f "$file" ${link:+"$link"}
      warn "nginx rejected the $domain site; removed it again. Add deploy/nginx-admin.conf by hand" 2>&1
      return 0
    fi
  fi
  # Every site for the host, ours and e.g. one made by hand with its certificate: where they pass the
  # host on (proxy_pass) and have no /api/, they get the API's location, so the API is behind HTTPS as
  # well; every /api/ there takes bodies up to 16 MB (pictures of up to 5 MB, also through the MCP, and
  # the mascot's pictures of up to 15 MB).
  local re others f changed="" keep=/var/lib/academy/nginx-before-admin-api
  re=${domain//./[.]}
  others=$(grep -rlE "server_name[^;#]*[[:space:]]$re([[:space:]]|;)" /etc/nginx 2>/dev/null | grep -vE '\.(bak|before-[a-z-]+|admin-api)$' || true)
  for f in $others; do
    awk -v host="$re" -v api="$api" -f "$dir/deploy/nginx-api-location.awk" "$f" > "$f.admin-api" || { rm -f "$f.admin-api"; continue; }
    if cmp -s "$f" "$f.admin-api"; then rm -f "$f.admin-api"; continue; fi
    mkdir -p "$keep${f%/*}" && cp -p "$f" "$keep$f"
    cat "$f.admin-api" > "$f" && rm -f "$f.admin-api"
    changed="$changed $f"
  done
  if [ -n "$changed" ]; then
    if nginx -t >/dev/null 2>&1 && systemctl reload nginx; then
      echo "nginx: /api/ of $domain goes to the console's API in$changed (before: $keep/)"
    else
      for f in $changed; do cat "$keep$f" > "$f"; done
      nginx -t >/dev/null 2>&1 && systemctl reload nginx
      warn "nginx rejected /api/ in$changed; the files are as before. Add location /api/ → 127.0.0.1:$api by hand" 2>&1
    fi
  fi
  # HTTPS once no site for the host has it; a certificate that exists already, certbot puts in.
  # shellcheck disable=SC2086
  if ! grep -qs ssl_certificate "$file" $others; then
    command -v certbot >/dev/null || { warn "certbot not found: add a certificate for $domain by hand" 2>&1; return 0; }
    # A server whose certbot has no account yet registers one with CERT_EMAIL.
    certbot --nginx -d "$domain" --non-interactive --redirect --keep-until-expiring ${CERT_EMAIL:+--agree-tos -m "$CERT_EMAIL"} 9>&- \
      && echo "certificate for $domain from Let's Encrypt" \
      || warn "certbot could not get a certificate for $domain (DNS, port 80?): see /var/log/letsencrypt" 2>&1
  fi
}

# The OpenSSL version of the server ("3.5.1"), empty without openssl. nginx uses the system's OpenSSL:
# the post-quantum key exchange (X25519MLKEM768) is there from 3.5 on.
openssl_version() { openssl version 2>/dev/null | awk '{print $2}'; }

# Whether an OpenSSL version is 3.5 or newer (ADR 0030).
openssl_pq() {
  [[ ${1:-} =~ ^([0-9]+)\.([0-9]+) ]] || return 1
  ((BASH_REMATCH[1] > 3 || (BASH_REMATCH[1] == 3 && BASH_REMATCH[2] >= 5)))
}

# Warns on a server whose OpenSSL is older than 3.5; the update goes on, and nginx gets the classic key exchange.
openssl_pq_notice() {
  openssl_pq "$(openssl_version)" || warn "OpenSSL $(openssl_version) on this server is older than 3.5: nginx uses TLS 1.3 with the classic key exchange, so traffic recorded today could be opened later with a quantum computer; Debian 13, for example, has OpenSSL 3.5" 2>&1
}

# deploy/nginx-tls.conf as this server's OpenSSL can read it: an older one than 3.5 doesn't know the hybrid.
nginx_tls_file() {
  if openssl_pq "$(openssl_version)"; then cat "$1"; else
    sed -E '/^[[:space:]]*ssl_ecdh_curve[[:space:]]/s/X25519MLKEM768(:X25519)?/X25519/' "$1"
  fi
}

# TLS 1.3 and the post-quantum key exchange for ADMIN_HOST and the console's old names (ADR 0030):
# deploy/nginx-tls.conf, copied to $snippets/admin.conf on every run, in place of certbot's include of
# options-ssl-nginx.conf (TLS 1.2 too; nginx refuses a second ssl_protocols in one block), in the files
# nginx_site and legacy_nginx write. nginx -t first: a refusal puts the files back as they were.
admin_pq_tls() {
  local domain=$1 etc=${ACADEMY_NGINX_DIR:-/etc/nginx} snippets h f pair certbot="/etc/letsencrypt/options-ssl-nginx.conf" changed=()
  command -v nginx >/dev/null || return 0
  snippets=${ACADEMY_TLS_NGINX:-$etc/academy-tls}
  install -d -m 755 "$snippets" && nginx_tls_file "$dir/deploy/nginx-tls.conf" > "$snippets/admin.conf" || return 0
  local names=$domain
  for pair in ${ACADEMY_LEGACY_HOSTS:-}; do names="$names ${pair%%=*}"; done
  for h in $names; do
    for f in "$etc/sites-available/$h" "$etc/conf.d/$h.conf"; do
      [ -f "$f" ] && grep -qF "include $certbot;" "$f" || continue
      cp -p "$f" "$f.academy-tls.bak"
      sed -i "s#include $certbot;#include $snippets/admin.conf;#" "$f"
      changed+=("$f")
    done
  done
  [ "${#changed[@]}" -gt 0 ] || return 0
  if nginx -t >/dev/null 2>&1 && systemctl reload nginx 9>&-; then
    for f in "${changed[@]}"; do rm -f "$f.academy-tls.bak"; done
    echo "nginx: TLS 1.3 from $snippets/admin.conf for ${changed[*]}"
  else
    for f in "${changed[@]}"; do mv -f "$f.academy-tls.bak" "$f"; done
    warn "nginx refused TLS 1.3 as $snippets/admin.conf sets it; the files are as they were" 2>&1
  fi
}

# The console's old names after a move (ACADEMY_LEGACY_HOSTS in the deploy settings, the portal's setting and
# format: "old" or "old=ADMIN_HOST", spaces between them; not set: nothing happens), e.g. the host it had before:
# each gets its own server block from deploy/nginx-legacy.conf that sends every path to the same path on ADMIN_HOST
# for good (301, /api/ 308), and its own certificate (certbot, no HTTP-to-HTTPS step of its own), so
# https://<old name>/… keeps working. Written once per name: a file that exists, or a name nginx serves already, is
# left as it is; a name taken out of the list keeps its file (remove it by hand). Like nginx_site, it never stops
# the deploy.
legacy_nginx() {
  local domain=$1 pair h file link etc=${ACADEMY_NGINX_DIR:-/etc/nginx}
  [ -n "${ACADEMY_LEGACY_HOSTS:-}" ] || return 0
  command -v nginx >/dev/null || { warn "nginx not found: send $ACADEMY_LEGACY_HOSTS to https://$domain by hand" 2>&1; return 0; }
  for pair in $ACADEMY_LEGACY_HOSTS; do
    h=${pair%%=*}
    [ "$h" = "$pair" ] || [ "${pair#*=}" = "$domain" ] || { warn "old names: \"$pair\" doesn't go to ADMIN_HOST ($domain); left out" 2>&1; continue; }
    [[ $h =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] || { warn "old names: \"$h\" isn't a host name" 2>&1; continue; }
    [ "$h" != "$domain" ] || { warn "old names: $h is ADMIN_HOST itself; left as it is" 2>&1; continue; }
    if [ -d "$etc/sites-available" ] && [ -d "$etc/sites-enabled" ]; then
      file=$etc/sites-available/$h link=$etc/sites-enabled/$h
    else
      file=$etc/conf.d/$h.conf link=""
    fi
    if [ ! -f "$file" ]; then
      if grep -rlE "server_name[^;#]*[[:space:]]${h//./[.]}([[:space:]]|;)" "$etc" 2>/dev/null | grep -qvE '\.(bak|before-[a-z-]+|admin-api)$'; then
        echo "old names: nginx serves $h already; left as it is (send it to https://$domain by hand)"
        continue
      fi
      sed -e "s/server_name old-admin\.academy\.example\.com;/server_name $h;/" -e "s#https://admin\.academy\.example\.com#https://$domain#g" "$dir/deploy/nginx-legacy.conf" > "$file"
      [ -z "$link" ] || ln -sf "../sites-available/$h" "$link"
      if nginx -t >/dev/null 2>&1 && systemctl reload nginx; then
        echo "nginx sends $h to https://$domain for good (301, /api/ 308; $file)"
      else
        rm -f "$file" ${link:+"$link"}
        warn "nginx rejected the server block for $h; removed it again. Add deploy/nginx-legacy.conf by hand" 2>&1
        continue
      fi
    fi
    grep -qs ssl_certificate "$file" && continue
    command -v certbot >/dev/null || { warn "certbot not found: add a certificate for $h by hand" 2>&1; continue; }
    certbot --nginx -d "$h" --non-interactive --no-redirect --keep-until-expiring ${CERT_EMAIL:+--agree-tos -m "$CERT_EMAIL"} 9>&- \
      && echo "certificate for $h from Let's Encrypt" \
      || warn "certbot could not get a certificate for $h (DNS, port 80?): see /var/log/letsencrypt" 2>&1
  done
}

# What nginx shows when the console can't answer (ADR 0355 in the portal's repository): the static
# page deploy/maintenance/academy-maintenance.html for browsers, a short JSON 503 for every other
# caller, for the web app and its /api/. Run by main() before the switch, from this checkout, so the page
# and the snippet are the ones of the commit that is about to run. Each server block of the host gets an
# include of the snippet once (deploy/maintenance/include.awk). Like nginx_site, it never stops the
# deploy: anything that fails is logged and what it changed is put back. The files before are kept
# under $keep at their full path (e.g. $keep/etc/nginx/conf.d/x.conf).
maintenance_page() {
  local domain=$1
  command -v nginx >/dev/null || return 0
  [ -n "$domain" ] || return 0
  maintenance_page_install "$domain" || warn "the maintenance page for $domain could not be set up; the files are as before and the deploy goes on" 2>&1
  return 0
}

# The work of maintenance_page. Runs where `set -e` doesn't hold (it is called with ||), so every
# step checks itself and returns 1 after maintenance_restore.
maintenance_page_install() {
  local domain=$1 root=${ACADEMY_MAINTENANCE_WWW:-/var/www/academy-maintenance/console} snippets=${ACADEMY_MAINTENANCE_NGINX:-/etc/nginx/academy-maintenance} keep=${ACADEMY_MAINTENANCE_KEEP:-/var/lib/academy/nginx-before-maintenance-console}
  local page snippet files f changed="" installed="" fresh="" reload=""
  page=$root/academy-maintenance.html
  snippet=$snippets/console.conf
  install -d -m 755 "$root" "$snippets" && mkdir -p "$keep" || return 1
  # The page and the snippet as they were, to put back.
  for f in "$page" "$snippet"; do
    if [ -f "$f" ]; then
      mkdir -p "$keep${f%/*}" && cp -p "$f" "$keep$f" || return 1
    else
      fresh="$fresh $f"
    fi
  done
  installed="$page $snippet"
  install -m 644 "$dir/deploy/maintenance/academy-maintenance.html" "$page" &&
    install -m 644 "$dir/deploy/maintenance/nginx.conf" "$snippet" || { maintenance_restore; return 1; }
  ! command -v restorecon >/dev/null || restorecon -R "$root" "$snippets" 2>/dev/null || true
  # A snippet that changed only takes effect with a reload.
  case " $fresh " in *" $snippet "*) reload=1 ;; *) cmp -s "$keep$snippet" "$snippet" || reload=1 ;; esac
  # The files nginx loads that have a server block for the host (nginx -T also checks the new snippet).
  files=$(nginx -T 2>/dev/null | awk -v host="$domain" '
    /^# configuration file / { file = substr($0, 22); sub(/:$/, "", file); next }
    $1 == "server_name" { for (i = 2; i <= NF; i++) { n = $i; sub(/;$/, "", n); if (n == host && !(file in seen)) { seen[file] = 1; print file } } }') ||
    { warn "nginx -T failed" 2>&1; maintenance_restore; return 1; }
  for f in $files; do
    [ -f "$f" ] || continue
    awk -v host="$domain" -v inc="$snippet" -f "$dir/deploy/maintenance/include.awk" "$f" "$f" > "$f.maintenance" || { rm -f "$f.maintenance"; maintenance_restore; return 1; }
    if cmp -s "$f" "$f.maintenance"; then rm -f "$f.maintenance"; continue; fi
    mkdir -p "$keep${f%/*}" && cp -p "$f" "$keep$f" || { rm -f "$f.maintenance"; maintenance_restore; return 1; }
    changed="$changed $f"
    cat "$f.maintenance" > "$f" || { rm -f "$f.maintenance"; maintenance_restore; return 1; }
    rm -f "$f.maintenance"
  done
  [ -n "$changed$reload" ] || return 0
  if nginx -t >/dev/null 2>&1 && systemctl reload nginx; then
    echo "nginx shows the maintenance page when the console can't answer (changed:${changed:- the snippet}; before: $keep/)"
    return 0
  fi
  warn "nginx rejected the maintenance page; the files are as before. Include $snippet by hand" 2>&1
  maintenance_restore
  return 1
}

# Puts back what maintenance_page_install changed (its variables: changed, installed, fresh, keep),
# then lets nginx load the files as they were.
maintenance_restore() {
  local f
  for f in $changed $installed; do
    case " $fresh " in
      *" $f "*) rm -f "$f" ;;
      *) [ -f "$keep$f" ] && cat "$keep$f" > "$f" ;;
    esac
  done
  { nginx -t >/dev/null 2>&1 && systemctl reload nginx; } || true
}

# Accounts for the portal's platform team, once, while the console has none. Their start passwords
# go to a file only root can read; each is replaced at the first sign-in. The team is read with the
# console's core role (staff-cli.js portal-team), never as the superuser: the portal's tables are its own.
# What this release installed on this server (ADR 0012): its production packages and the Node that runs it,
# for the console's Server → Installed and its security watch. A failure is only reported.
inventory() {
  (cd "$APP_DIR/current/apps/api" && node "${node_env[@]}" dist/inventory-cli.js) 9>&- ||
    warn "what is installed here could not be recorded (above); the update itself went through" 2>&1
}

first_staff() {
  local count file=/root/academy-admin-start-passwords.txt email name roles out made=0
  count=$(cd "$APP_DIR/current/apps/api" && node "${node_env[@]}" dist/staff-cli.js count 2>/dev/null) || return 0
  [ "$count" = 0 ] || return 0
  log "The platform team's accounts"
  (umask 077; : > "$file")
  while IFS='|' read -r email name roles; do
    [ -n "$email" ] || continue
    out=$(cd "$APP_DIR/current/apps/api" && node "${node_env[@]}" dist/staff-cli.js add "$email" "${name:-$email}" "$roles" 2>&1) || { warn "$email: $out" 2>&1; continue; }
    printf '%s\t%s\n' "$email" "${out#START_PASSWORD=}" >> "$file"
    made=$((made + 1))
  done < <(cd "$APP_DIR/current/apps/api" && node "${node_env[@]}" dist/staff-cli.js portal-team 2>/dev/null || true)
  # Nobody in the portal's team (a new portal): the first administrator install.sh asked for.
  if [ "$made" = 0 ] && [ -n "${ADMIN_FIRST_EMAIL:-}" ]; then
    if out=$(cd "$APP_DIR/current/apps/api" && node "${node_env[@]}" dist/staff-cli.js add "$ADMIN_FIRST_EMAIL" "$ADMIN_FIRST_EMAIL" admin 2>&1); then
      printf '%s\t%s\n' "$ADMIN_FIRST_EMAIL" "${out#START_PASSWORD=}" >> "$file"; made=1
    else warn "$ADMIN_FIRST_EMAIL: $out" 2>&1; fi
  fi
  echo "$made account(s) made; their start passwords are in $file (root only)"
}

find_pnpm() {
  local candidate
  for candidate in pnpm /usr/local/bin/pnpm /usr/bin/pnpm "$(dirname "$(command -v node)")/pnpm"; do
    if command -v "$candidate" >/dev/null 2>&1; then command -v "$candidate"; return 0; fi
  done
  if command -v corepack >/dev/null; then echo "corepack pnpm"; return 0; fi
  return 1
}
