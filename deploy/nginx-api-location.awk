# Adds `location /api/ { … }` to every server block for one host that has none, and keeps the body
# limit of every such /api/ block at what the console takes (pictures up to 5 MB, the mascot's up to 15 MB)
# (deploy/update.sh).
#   awk -v host='admin[.]example[.]com' -v api=4100 -f api-location.awk site.conf
function opens(s,  t) { t = s; sub(/#.*/, "", t); return gsub(/\{/, "{", t) }
function closes(s,  t) { t = s; sub(/#.*/, "", t); return gsub(/\}/, "}", t) }
BEGIN { if (limit == "") limit = "16m" }
{ line[++n] = $0 }
END {
  i = 1
  while (i <= n) {
    if (line[i] ~ /^[[:space:]]*server[[:space:]]*\{/) {
      s = i; depth = 0; e = n
      for (j = i; j <= n; j++) { depth += opens(line[j]) - closes(line[j]); if (depth <= 0) { e = j; break } }
      ours = 0; has = 0; named = 0; proxied = 0
      for (j = s; j <= e; j++) {
        if (line[j] ~ ("^[[:space:]]*server_name[^;#]*[[:space:]]" host "([[:space:]]|;)")) { ours = 1; if (!named) named = j }
        if (line[j] ~ /^[[:space:]]*location[[:space:]]+(\^~[[:space:]]+)?\/api\/[[:space:]]*\{/) has = 1
        if (line[j] ~ /^[[:space:]]*proxy_pass[[:space:]]/) proxied = 1
      }
      inapi = 0
      for (j = s; j <= e; j++) {
        if (ours && line[j] ~ /^[[:space:]]*location[[:space:]]+(\^~[[:space:]]+)?\/api\/[[:space:]]*\{/) { inapi = 1; adepth = 0 }
        if (inapi) {
          adepth += opens(line[j]) - closes(line[j])
          if (line[j] ~ /^[[:space:]]*client_max_body_size[[:space:]]/) { ind = line[j]; sub(/[^[:space:]].*/, "", ind); line[j] = ind "client_max_body_size " limit ";" }
          if (adepth <= 0 && line[j] ~ /\}/) inapi = 0
        }
        print line[j]
        # Only where the host is served (proxied), not in a block that only redirects to HTTPS.
        if (ours && proxied && !has && j == named) {
          ind = line[j]; sub(/[^[:space:]].*/, "", ind)
          print ind "# deploy/update.sh: the admin console's API (ADR 0261)"
          print ind "location /api/ {"
          print ind "\tproxy_pass http://127.0.0.1:" api ";"
          print ind "\tproxy_http_version 1.1;"
          print ind "\tproxy_set_header Host $host;"
          print ind "\tproxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;"
          print ind "\tproxy_set_header X-Forwarded-Proto $scheme;"
          print ind "\tclient_max_body_size 1m;"
          print ind "}"
        }
      }
      i = e + 1
    } else { print line[i]; i++ }
  }
}
