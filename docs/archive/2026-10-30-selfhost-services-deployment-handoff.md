# Self-Hosted Dual-Service Deployment Handoff Checklist

This document is the production deployment handoff checklist and the operations rules for the self-hosted architecture of the account service (Whale Account Service) and the team collaboration hub (Team Hub Service) on the target host (43.153.135.11). Both services are now Go binaries: the implementation and configuration of the account service are in the `Server/go/README.md` of the iphone_remote_use_dsh repository, the implementation and configuration of the team collaboration hub are in [team-hub/go/README.md](../../team-hub/go/README.md). This document focuses on the cross-service topology coordination, the environment variable supply, the first go-live execution order, the reverse proxy and process keepalive configuration and the go-live acceptance checklist.
## I. The network topology and the port listening convention

The two Go 1.23 services are deployed together on a single Ubuntu target host; the public traffic enters uniformly through nginx, which terminates TLS, and the internal service processes listen on the local loopback only.

| Property | The account service (Whale Account Service) | The team collaboration hub (Team Hub Service) |
|---|---|---|
| Host name / domain | `account.chatwithai.icu` | `hub.chatwithai.icu` |
| DNS resolution requirement | Cloudflare grey cloud (DNS only), the A record points directly at the target machine IP | Cloudflare grey cloud (DNS only), the A record points directly at the target machine IP |
| The physical IP of the target machine | `43.153.135.11` (Ubuntu, nginx already running, Go 1.23) | `43.153.135.11` (Ubuntu, nginx already running, Go 1.23) |
| The address the process listens on | `127.0.0.1` (the loopback interface, binding `0.0.0.0` is forbidden) | `127.0.0.1` (the loopback interface, binding `0.0.0.0` is forbidden) |
| The port the process listens on | `18787` (specified through the environment variable `PORT=18787`) | `18788` (specified through the environment variable `PORT=18788`, overriding the code default of 8080) |
| The TLS termination layer | The host nginx (manages the certificates uniformly, HTTP/2 and WebSocket support) | The host nginx (manages the certificates uniformly, HTTP/2 and WebSocket support) |

The external communication of the two services follows an established contract: the account service is the authentication source and issues short-lived assertions, and the team collaboration hub verifies that assertion to complete the session binding. The DNS resolution has to stay a direct grey-cloud connection, so that the CDN proxy layer does not unexpectedly tamper with the WebSocket long connections and the request headers.

## II. The environment variable requirements and the deployment trade-off matrix

The authoritative description of the variable names and the default behavior lives in the two READMEs; this document records only the requirements and the deployment trade-offs.

| Service | Environment variable | The requirement and the deployment trade-off (the details are linked) |
|---|---|---|
| The account service | `DATABASE_PATH` | Required (without it the process exits with code 1). The absolute path of the SQLite database, see the `Server/go/README.md` of the iphone_remote_use_dsh repository (the environment variables section). |
| The account service | `APPLE_BUNDLE_ID` | Required (without it the process exits with code 1). The aud (the app bundle id) of the Apple identityToken, see the `Server/go/README.md` of the iphone_remote_use_dsh repository (the environment variables section). |
| The account service | `PORT` / `HOST` | Optional (the code default is 8787, production explicitly configures 18787; the HOST default is 127.0.0.1). Keep the local loopback in front of the reverse proxy, see the `Server/go/README.md` of the iphone_remote_use_dsh repository (the environment variables section). |
| The account service | `BUILD_REV` | Optional (the default is null). Used for the `/healthz` echo of the build version, see the `Server/go/README.md` of the iphone_remote_use_dsh repository (the environment variables section). |
| The account service | `ACCOUNT_SERVICE_ORIGIN` | Optional (when it is not configured the request origin is used as a fallback, an illegal value makes the assertion endpoint return 503). Set it to `https://account.chatwithai.icu` in production, see the `Server/go/README.md` of the iphone_remote_use_dsh repository (the environment variables section). |
| The account service | `ACCOUNT_ASSERTION_KEY_JWK` | Optional (without it `/v1/keys` and `/v1/auth/assertion` return 503). The ES256 private key JWK, see the `Server/go/README.md` of the iphone_remote_use_dsh repository (the environment variables section). |
| The account service | `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | Optional (if either is missing the GitHub login is closed and the endpoint returns 503). It does not affect the Apple login, see the `Server/go/README.md` of the iphone_remote_use_dsh repository (the environment variables section). |
| The account service | `ADMIN_TOKEN` | Optional (without it `/admin` always returns 403). The admin-side token (generated with `openssl rand -hex 32`), see the `Server/go/README.md` of the iphone_remote_use_dsh repository (the environment variables section). |
| The account service | `CONTACT_EMAIL` | Optional (when it is missing the placeholder of the legal page is kept as it is). The operations contact mailbox, see the `Server/go/README.md` of the iphone_remote_use_dsh repository (the environment variables section). |
| The account service | `APPSTORE_IAP_KEY_ID` / `APPSTORE_ISSUER_ID` / `APPSTORE_PRIVATE_KEY` | Optional (if any is missing `/v1/me` degrades itself to not querying the remote). The App Store credentials, see the `Server/go/README.md` of the iphone_remote_use_dsh repository (the environment variables section). |
| The account service | `APNS_KEY_ID` / `APNS_TEAM_ID` / `APNS_BUNDLE_ID` / `APNS_PRIVATE_KEY_P8` | Optional (if any is missing `/v1/push/relay` and `/v1/push/status` return 503). The APNs credentials, see the `Server/go/README.md` of the iphone_remote_use_dsh repository (the environment variables section). |
| The account service | `RELAY_TOKEN_SECRET` | Optional (without it `/v1/push/devices` and the delivery return 503). The HS256 secret (generated with `openssl rand -hex 32`), see the `Server/go/README.md` of the iphone_remote_use_dsh repository (the environment variables section). |
| The team collaboration hub | `DATABASE_PATH` | Required (without it the process exits with code 1). The absolute path of the SQLite database, see [team-hub/go/README.md#configuration](../../team-hub/go/README.md#configuration). |
| The team collaboration hub | `TEAM_HUB_SESSION_KEY` | Required (without it the process exits with code 1). The session HMAC signing secret, without it no session can be created, see [team-hub/go/README.md#configuration](../../team-hub/go/README.md#configuration). |
| The team collaboration hub | `PORT` / `HOST` | Optional (the defaults are 8080 / 127.0.0.1). Production must explicitly configure `PORT=18788`, see [team-hub/go/README.md#configuration](../../team-hub/go/README.md#configuration). |
| The team collaboration hub | `BOOTSTRAP_TOKEN` | Optional (without it `POST /api/v1/bootstrap` returns 503). Used to create the first team, cleared after the first team is established, see [team-hub/go/README.md#configuration](../../team-hub/go/README.md#configuration). |
| The team collaboration hub | `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | Optional (if either is missing `/auth/github/*` and `/auth/token` return 503). The team-specific OAuth App, see [team-hub/go/README.md#configuration](../../team-hub/go/README.md#configuration). |
| The team collaboration hub | `ACCOUNT_JWKS_URL` / `ACCOUNT_ISSUER` / `ACCOUNT_AUDIENCE` | Optional (if any is missing `/auth/account` and `/auth/account/link` return 503). The account assertion integration triplet: the JWKS address is always configured as `https://account.chatwithai.icu/v1/keys`, the ISSUER has to be literally identical to the `ACCOUNT_SERVICE_ORIGIN` of the account service, the AUDIENCE is always set to `dsh-team-hub`, see [team-hub/go/README.md#configuration](../../team-hub/go/README.md#configuration). |
| The team collaboration hub | `APNS_KEY_ID` / `APNS_TEAM_ID` / `APNS_BUNDLE_ID` / `APNS_PRIVATE_KEY_P8` | Optional (if any is missing the push endpoint returns 503). The APNs credentials, see [team-hub/go/README.md#configuration](../../team-hub/go/README.md#configuration). |
| The team collaboration hub | `MIGRATIONS_DIR` / `SWEEP_INTERVAL_MS` | Optional (the defaults are a relative path and 60000ms). The migration script directory and the periodic cleanup polling interval, see [team-hub/go/README.md#configuration](../../team-hub/go/README.md#configuration). |

## III. The first deployment execution order and the dependency topology

The go-live of the services has strong topological constraints: the account service has to take effect first, only then do the `ACCOUNT_JWKS_URL`, `ACCOUNT_ISSUER` and `ACCOUNT_AUDIENCE` configuration of the team collaboration hub have a verification entity and a public key source. The deployment operation is executed serially in the following six stages.

### Stage 1: the directory and permission initialization

1. Create the service working directories: `mkdir -p /opt/whale-go/account /opt/whale-go/hub /opt/whale-go/hub/migrations`.
2. Create the data storage directories and the backup directories: `mkdir -p /var/lib/whale /var/lib/team-hub /var/backups/whale /var/backups/team-hub`.
3. Create a dedicated service runtime user (such as `www-data` or `whale`) and unify the owner of the data and backup directories: `chown -R www-data:www-data /var/lib/whale /var/lib/team-hub /var/backups/whale /var/backups/team-hub && chmod 700 /var/lib/whale /var/lib/team-hub`.
4. Deploy the environment variable files: write the configuration into `/etc/whale/account.env` and `/etc/whale/team-hub.env` and lock the permissions: `chmod 600 /etc/whale/*.env && chown www-data:www-data /etc/whale/*.env`.

### Stage 2: compile the binaries and place them

1. Compile the two binaries on the build machine; the artifacts carry no cgo dependency and are copied straight to the target machine: `cd Server/go && CGO_ENABLED=0 go build -trimpath -o account-service ./cmd/accountservice`, `cd team-hub/go && CGO_ENABLED=0 go build -trimpath -o team-hub ./cmd/team-hub`.
2. The account service is placed in `/opt/whale-go/account`: the executable `account-service`, plus the two pieces of data it reads at runtime - `docs/legal/*.md` (the body of the legal pages) and `Server/migrations/*.sql` (the migration scripts, which the account service applies by ascending name in independent transactions).
3. The team collaboration hub is placed in `/opt/whale-go/hub`: the executable `team-hub`, plus the `team-hub/migrations/*.sql` it reads at runtime.
4. Neither binary bakes any body text or SQL in at build time, `docs/legal` and the migrations directory have to be deployed together with the artifacts; the rule for locating the directories is in the configuration section of the two Go READMEs (the explicit environment variable wins, otherwise the working directory and the executable location are probed in turn).

### Stage 3: the timing of the migrations

1. Both services compare and apply the migrations on their own at startup, there is no separate migration subcommand: the account service writes the `schema_migrations` ledger, the hub writes the `d1_migrations` ledger (with the same name and the same structure as D1).
2. Before the first startup, confirm that the directory `DATABASE_PATH` points at exists and that its owner is correct; the migrations finish running before the port is listened on, a failure is a non-zero exit and it never enters a half-migrated state.
3. The migration scripts are applied in ascending file name order, one transaction per script, an already registered script is skipped directly, and a repeated startup has no side effect.

### Stage 4: bring the processes up in order (the account first, the hub after)

1. Start the account service: `systemctl enable --now whale-account.service`.
2. Verify that the account service is alive and ready locally: running `curl -s http://127.0.0.1:18787/healthz` returns `{"ok":true,...}`; running `curl -s http://127.0.0.1:18787/readyz` returns `{"ok":true,"db":"connected"}`.
3. Start the team collaboration hub service: `systemctl enable --now team-hub.service`.
4. Verify that the hub service is alive and ready locally: running `curl -s http://127.0.0.1:18788/healthz` returns `{"status":"ok",...}`; running `curl -s http://127.0.0.1:18788/readyz` returns HTTP 200 and `pending_migrations` is 0.

### Stage 5: verify the cross-service public key retrieval and the assertion chain

1. Verify that the account service publishes the JWKS public key: `curl -s http://127.0.0.1:18787/v1/keys`, confirm that it contains a P-256 public key object with the `kid` identifier.
2. Verify that the hub can resolve the JWKS address of the account service successfully and becomes ready.

### Stage 6: open the traffic and reload nginx

1. Deploy the nginx configuration file described below to `/etc/nginx/sites-available/` and create the symlink into `/etc/nginx/sites-enabled/`.
2. Run the configuration self-check: `nginx -t`.
3. Reload the reverse proxy service to open the external traffic: `systemctl reload nginx`.

## IV. The core rules of the nginx configuration

nginx takes over the TLS termination, the request rate limit pass-through and the WebSocket bidirectional protocol upgrade.

```nginx
# The account service reverse proxy
server {
    listen 443 ssl http2;
    server_name account.chatwithai.icu;

    ssl_certificate /etc/letsencrypt/live/account.chatwithai.icu/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/account.chatwithai.icu/privkey.pem;

    client_max_body_size 10m;

    location / {
        proxy_pass http://127.0.0.1:18787;
        proxy_http_version 1.1;

        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;

        proxy_connect_timeout 10s;
        proxy_read_timeout 60s;
        proxy_send_timeout 60s;
    }
}

# The team collaboration hub reverse proxy
server {
    listen 443 ssl http2;
    server_name hub.chatwithai.icu;

    ssl_certificate /etc/letsencrypt/live/hub.chatwithai.icu/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/hub.chatwithai.icu/privkey.pem;

    client_max_body_size 10m;

    # The ordinary HTTP API route
    location / {
        proxy_pass http://127.0.0.1:18788;
        proxy_http_version 1.1;

        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;

        proxy_connect_timeout 10s;
        proxy_read_timeout 60s;
        proxy_send_timeout 60s;
    }

    # The team realtime communication WebSocket route
    location /api/v1/teams/ {
        proxy_pass http://127.0.0.1:18788;
        proxy_http_version 1.1;

        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";

        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;

        # The very long read and write timeouts have to be configured explicitly, to prevent the long connections from being cut by the nginx idle timeout
        proxy_read_timeout 86400s;
        proxy_send_timeout 86400s;
    }
}
```

The configuration notes and the key constraints:

1. **The WebSocket protocol upgrade**: the team collaboration depends on the bidirectional long connections, the `/api/v1/teams/` path has to explicitly contain the `Upgrade` and `Connection "upgrade"` request headers, and `proxy_read_timeout` has to be set to `86400s`. The default 60-second timeout causes the client connection to break and reconnect frequently.
2. **The body size limit (client_max_body_size)**: the account service internally limits the request body to 256 KiB per packet, and the protocol message of the hub service is at most 128 KiB. The nginx configuration of `10m` guarantees that a large packet is not answered early with a non-formatted HTML 413 error page by the reverse proxy layer before it reaches the service process, so that the application process returns a JSON error that conforms to the standard envelope rules.
3. **The real client IP pass-through (X-Forwarded-For)**: both services extract the real public IP of the client from `X-Forwarded-For` as the bucket key of the rate limiter. If it is not passed through correctly, the account service degrades to the loopback socket address `127.0.0.1`, which makes all the clients of the whole network share a single rate limit quota and report 429 falsely very often; the hub service instead degrades to recording `unknown`.
4. **The original protocol pass-through (X-Forwarded-Proto)**: both services rebuild the request URL and verify the OAuth callback origin based on `X-Forwarded-Proto`. When it is missing, an HTTPS request is mistaken for an HTTP one, which triggers a redirect loop or a failed OAuth handshake.

## V. The systemd daemons and the service management

The two services are managed as independent systemd service units, which implement the autostart on boot, the automatic restart on failure, the automatic database migration before the startup and the structured log collection.

### 1. The account service unit (/etc/systemd/system/whale-account.service)

```ini
[Unit]
Description=Whale Account Service (Go)
After=network.target

[Service]
Type=simple
User=www-data
Group=www-data
WorkingDirectory=/opt/whale-go/account
EnvironmentFile=/etc/whale/account.env
ExecStart=/opt/whale-go/account/account-service
Restart=always
RestartSec=3s
StandardOutput=journal
StandardError=journal
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
```

### 2. The team collaboration hub unit (/etc/systemd/system/team-hub.service)

```ini
[Unit]
Description=Whale Team Hub Service (Go)
After=network.target whale-account.service
Wants=whale-account.service

[Service]
Type=simple
User=www-data
Group=www-data
WorkingDirectory=/opt/whale-go/hub
EnvironmentFile=/etc/whale/team-hub.env
ExecStart=/opt/whale-go/hub/team-hub
Restart=always
RestartSec=3s
StandardOutput=journal
StandardError=journal
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
```

The key operations points:

1. **The working directory has to be aligned strictly**: the `WorkingDirectory` of the account service has to be the directory that contains `docs/legal/`, otherwise the legal page location fails; the hub service has to be aligned to locate the migrations directory correctly. Both can override the probing result with an environment variable (`MIGRATIONS_DIR`, the explicit configuration of the legal page directory).
2. **There is no preliminary migration step**: the migrations are completed by the process itself before the port is listened on, so the unit needs no `ExecStartPre`; splitting the migrations into an independent process would instead force the handling of the race of two concurrent writers on the same database.
3. **The high availability restart policy**: configuring `Restart=always` and `RestartSec=3s` lets the system recover automatically after an abnormal crash or a dependency wobble.
4. **The log collection and the exit diagnostics**: the standard output and the error output go straight into the systemd journal, one JSON per line for the account service. On a non-zero exit code you can run `journalctl -u whale-account.service -n 50 --no-pager` or `journalctl -u team-hub.service -n 50 --no-pager` on the target machine to look at the exit reason and the missing configuration errors line by line; when a required configuration is missing the process prints every problem it found and then exits.

## VI. The data management, the WAL characteristics and the backup policy

Both services use the embedded SQLite (modernc.org/sqlite, pure Go, no cgo) as the data persistence base.

### 1. The data file paths and the storage
- The account service database file: `/var/lib/whale/account.db`.
- The collaboration hub database file: `/var/lib/team-hub/hub.sqlite`.
- The owner of the data storage directories has to belong to the runtime user (`www-data:www-data`), and the permission is configured as `700`.

### 2. The characteristics of the SQLite WAL mode
- Both services automatically enable the WAL (Write-Ahead Logging) mode (`journal_mode=WAL`), and set `synchronous=NORMAL` and `busy_timeout=5000`.
- While running, the database directory is accompanied by the generated `<db-name>-wal` (the write-ahead log) and `<db-name>-shm` (the shared memory index file).
- Moving, deleting or tampering with the `-wal` and `-shm` files while the service is running is strictly forbidden, otherwise the database is directly corrupted or uncommitted transactions are lost.

### 3. The online hot backup rules (a direct copy is strictly forbidden)
- **The forbidden operation**: it is strictly forbidden to use the system commands `cp`, `scp` or `rsync` to copy the `.db` main file while it is being written during the process run. A direct copy bypasses the WAL memory lock and produces an unusable copy that is half-written or corrupted.
- **The standard backup command**: the online atomic hot backup mechanism built into SQLite has to be used (`sqlite3 .backup` or the `VACUUM INTO` statement), and the backup task can be configured in cron to run on a schedule:

```bash
# The online hot backup of the account service
/usr/bin/sqlite3 /var/lib/whale/account.db ".backup /var/backups/whale/account-$(date +\%Y\%m\%d\%H\%M\%S).db"

# The online hot backup of the team collaboration hub
/usr/bin/sqlite3 /var/lib/team-hub/hub.sqlite ".backup /var/backups/team-hub/hub-$(date +\%Y\%m\%d\%H\%M\%S).sqlite"
```

### 4. The idempotency and the safety of the migration mechanism
- The account service records the names of the executed SQL scripts in `schema_migrations`; the hub service records the executed scripts in `d1_migrations`.
- On every startup the migrator compares the differences by ascending file name, applies the files that have not been executed one by one in independent transactions and skips the already applied scripts directly. Repeating the migration command or restarting the service many times is completely safe and has no side effect.

## VII. The go-live self-check list (checkable item by item)

After the deployment is complete, check the following list item by item on the target host, and each item needs explicit evidence:

- [ ] **healthz/readyz pass**: calling the account service probe `curl -s http://127.0.0.1:18787/healthz` returns HTTP 200 and the body is `{"ok":true,...}`, calling `curl -s http://127.0.0.1:18787/readyz` returns HTTP 200 and the body is `{"ok":true,"db":"connected"}`; calling the hub service probe `curl -s http://127.0.0.1:18788/healthz` returns HTTP 200 and the body contains `"status":"ok"` and the protocol version `1.0.0`, calling `curl -s http://127.0.0.1:18788/readyz` returns HTTP 200 and `pending_migrations` is 0.
- [ ] **The row count of the migration ledger matches the expectation**: running `sqlite3 /var/lib/whale/account.db "SELECT count(*) FROM schema_migrations;"`, the row count is strictly equal to 4 (fully covering `0001`~`0004`); running `sqlite3 /var/lib/team-hub/hub.sqlite "SELECT count(*) FROM d1_migrations;"`, the row count is strictly equal to 4 (fully covering the `0001`~`0004` migrations of the hub).
- [ ] **The endpoint returns 503 and not 500 when a secret is missing**: when the GitHub credentials are not configured, calling `curl -s -X POST http://127.0.0.1:18787/v1/auth/github` returns HTTP 503 and the JSON `{"error":"not_configured"}`, calling `curl -s http://127.0.0.1:18788/auth/github/authorize` returns HTTP 503 and the JSON `{"ok":false,"error":{"code":"NOT_CONFIGURED"}}`; when the account service has no assertion private key configured, calling `curl -s http://127.0.0.1:18787/v1/keys` returns HTTP 503, with no uncaught exception thrown.
- [ ] **The WebSocket connects with the Authorization header and since_seq can replay**: the client initiates `GET /api/v1/teams/<teamId>/ws?protocol_version=1.0.0` and carries `Authorization: Bearer <token>`, and it can establish the WebSocket connection successfully (carrying the token in the query is rejected immediately); when reconnecting with an old `since_seq`, if the sequence number is within the replay buffer range the events are replayed correctly, and if it is beyond the buffer or the service restarted and reset the sequence numbers, the server correctly sends the `resync_required` signal to tell the client to fetch the full snapshot.
- [ ] **The rate limit key after the nginx pass-through is not unknown**: send high-frequency requests from the outside to hit the rate limit threshold and verify that the return is HTTP 429 `rate_limited`; check the `rate_limits` table or the logs of the account service and confirm that the recorded IP key is the real public IP of the client and not the loopback address `127.0.0.1`; check the logs of the hub service and confirm that there is no warning about the rate limit key being marked `unknown` because of a missing `X-Forwarded-For`.

## VIII. The implementation trade-offs and the deployment impact

Neither service depends on the Cloudflare runtime, and the following mechanism differences have to be known when deploying and troubleshooting:

1. **The scheduled tasks are driven by the process itself**: the account service cleans up the expired `rate_limits` records every 10 minutes; the team collaboration hub polls with the `SWEEP_INTERVAL_MS` default of every 60 seconds, cleaning up the offline host heartbeats, the expired leases and the timed-out cards, and it does one sweep before it listens on the port. The logs are written to stdout/stderr and aggregated by the systemd journal.
2. **The WebSocket channel state lives in the process memory**: the hub has no Durable Object, the channel event sequence numbers, the incremental replay buffer and the active connections all live in the memory of the Go process; after the process restarts the sequence numbers go back to zero, and when the client reconnects with an old `since_seq` it receives `resync_required` and then fetches the full snapshot to complete the synchronization, following the self-healing path that the protocol already has.
3. **The legal terms are files read at runtime**: the account service locates `docs/legal` at startup (the explicit configuration wins, otherwise the working directory and the executable location are probed in turn), reads the body in on the first request and caches it, and `{{CONTACT_EMAIL}}` is filled in from `CONTACT_EMAIL`. The deployment artifacts have to carry these Markdown files completely, otherwise the legal page returns 404; the migrations directory is the same.
