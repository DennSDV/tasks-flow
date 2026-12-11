# Task Board x Team Collaboration Delivery Summary

This document records the current delivery state of the task board and team collaboration integration chain, the verification boundaries, the prerequisites before going live and the known risks.

## 1. The delivery scope and the state of each side

### 1. The cloud hub team-hub

The cloud hub is a Go service plus a SQLite file, listening on loopback, kept alive by systemd, with TLS terminated by the reverse proxy. The service's external communication follows the 1.0.0 specification of PROTOCOL.md; the contract/ directory keeps a set of standard request and response sample files that the plugin's fake hub and the test suite read so that the contract stays consistent; the POST /api/v1/bootstrap endpoint may only be called while the system has no team at all, and it authenticates by comparing the request header X-Bootstrap-Token with the BOOTSTRAP_TOKEN environment variable. The implementation and the configuration are in [team-hub/go/README.md](../../team-hub/go/README.md).

### 2. The Host plugin packages/dsh-task-board-team

The host-side plugin fully implements the state machine loop "claim -> create the mirror card -> execute -> automatic acceptance -> settle and write back to the hub"; after claiming a task it automatically creates the mirror card on the local task board and writes the team collaboration metadata into the `integrations[task-board-team]` payload of the mirror card (the fields include `issueId`, `issueNumber`, `attemptId`, `leaseToken`, `leaseExpiresAt`, `agentId` and `hubStatus`); the plugin runs a workspace gate check before claiming, and the workspace path is resolved by priority: the config item `workspaceId` -> the `team.workspaceId` bound to the related agent -> empty; if the final result is empty it refuses to claim the task and only prints a visible problem note on the host side.

### 3. The board extension contract and the outbound projection

The secret credentials that a third-party extension writes into the `integrations` payload are strictly kept in the host-local ledger and never leave the host; the projection broadcast layer of the task board performs a recursive sensitive-key stripping before it pushes a snapshot to the external clients, comparing whole keys and removing `leaseToken`, `lease_token`, `token`, `secret`, `password`, `apiKey` and `credential`, and the filtering logic covers any data depth; the host-local data storage keeps the original data unchanged, and the extensions that depend on those credentials read the local ledger directly on the host side.

### 4. The iOS Whale App

The three tabs of the client, Tasks, Squads and Team, present the same underlying task card through three lenses of different workflow views; the authoritative link between the client and the hub issue is the `integrations` payload inside the card, and the metadata carried on the first line of the Prompt serves only as a fallback matching; the relative time display across the whole app interface is uniformly locked to English and is driven by the `RemoteKit RelativeTime` module; the core naming is frozen as follows: a Squad is the roster (containing the lead, the member list and the matching presets, which are official DSH domain objects), an Agent is the individual that takes the execution role in the roster, and a Team is the space on the cloud hub where humans and agents collaborate together.

### 5. The unified identity

The account service (`Server/`) has completed the first two construction stages: GitHub login support and a new `identities` link table were added, the user and the single-source identity were decoupled, the old `apple_sub` field of the `users` table was deleted and the table was rebuilt, and the existing historical identities were fully backfilled into the `identities` table during the migration; the account service issues the short-lived identity assertion JWT based on the ES256 algorithm for team-hub (valid for 300 seconds, with `iss` taking the fixed `ACCOUNT_SERVICE_ORIGIN` config value and the public key published through the `/v1/keys` JWKS endpoint); team-hub provides the `POST /auth/account` endpoint to verify that assertion and exchange it for a session of its own; the `members` table of the hub gains a nullable `account_user_id` field and a partial unique index, and when the account is not bound to a member record it returns the `409 NOT_LINKED` error and never implicitly creates a member on its own — during the transition period the user binds it actively through the `POST /auth/account/link` endpoint, and the existing direct GitHub login endpoint is kept for a later retirement.

## 2. The verified state and the unverified boundaries

### 1. The paths that were verified

The real device end-to-end chain has been closed in a loop: creating an issue record directly in the D1 database -> the Host plugin polls and claims it (the issue status changes successfully to `running`, a corresponding attempt record is generated and an activity log entry is appended) -> the host automatically creates the mirror card -> the task executes successfully in the host environment -> the automatic acceptance flow is triggered and passes -> the settle operation writes back to the hub -> the issue status on the hub side changes to `in_review` (3 activity log entries accumulated).

### 2. The unverified items

- The complete flow from the `in_review` state through a manual approval (approve) to `done` has not been executed (that operation depends on a valid member login session).
- The fully automatic start of the mirror card on the real host machine has not been verified online (the build running online is still the older version, and the automatic scheduling can only be restored after a restart of the DSH host service with the `workspaceId` configuration completed).
- The real GitHub OAuth authentication round trip has not been verified online (the test phase used a local mock GitHub service to execute the cases).
- The issuance of the account service's short-lived assertion and the exchange of the session by the team-hub signature verification currently pass only in the local automated tests and have not been deployed to the online runtime environment.

## 3. The steps that must be executed before going live

Before the system goes live, the following three steps must be executed in this strict topological order, and it must be guaranteed that the account service is deployed and serving before team-hub becomes publicly accessible:

1. Deploy the account service, configure `ACCOUNT_ASSERTION_KEY_JWK` (the P-256 private key JWK, which must carry a `kid` identifier) as well as `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` in the production environment.
2. Run the migration on the account service's database: the binary applies `Server/migrations/*.sql` itself before it listens on the port, and there is no separate migration command.
3. Configure the `ACCOUNT_JWKS_URL`, `ACCOUNT_ISSUER` and `ACCOUNT_AUDIENCE` environment variables in team-hub; `migrations/0004_account_identity.sql` is applied by the hub itself at startup, and then the hub process is started.

## 4. The known risks and the unhandled items

- When the full board snapshot is broadcast to all connected clients, the `integrations` payload of every card is forwarded as it is; apart from the sensitive credential fields stripped above, the large data written by third-party extensions (over 4KB measured on a single card) is sent along as well, and no hard data size ceiling or outbound field allowlist narrowing mechanism exists yet.
- The response of the team-hub `POST /auth/account` interface writes no session cookie, and it stays the same shape as the existing `POST /auth/token`; if the Web GUI later calls that endpoint directly in a browser environment, the server side has to add the `Set-Cookie` logic.
- The team-hub fetches the latest public key from the JWKS endpoint in real time on every login authentication request, and there is currently no in-memory cache or local storage of the key set.
- The `iss` field of the account service's short-lived assertion carries an operational coupling cost: a later change of the domain name has to adjust both the account service configuration and the team-hub environment variable; that note is recorded in `Server/README` but is not restated in the architecture decision record yet.
- The iOS client currently cannot obtain the display name of the execution host (the hub only pushes `host_id` and `host_status` downstream), so the execution host is still displayed in the interface as the raw ID string.
- The lease validity description in the subtitle of the task card details page ("lease ends in …") lacks real-device rendering evidence: the only historical card online that carried that payload has a long-expired lease, and its mirror issue does not exist in the real hub; when an attempt was made to complete the evidence by injecting the data through a local DEBUG fixture, the WhaleUITests runner on the current development machine failed three times in a row at the same place (the socket was broken during the DTX handshake handover, the runner could not pull the IDE configuration and returned the exit code 74), and switching to a direct USB physical connection did not restore it either; since the same device passed a UI test case on 2026-10-28, this phenomenon belongs to an intermittent fault of the development machine's environment communication layer; the fixture payload and the debug case were fully withdrawn as agreed, and no failed UI test is left in the repository.
- The development machine environment limitation: the macOS environment provides no `setsid` tool, and a background job submitted through `launchctl submit` runs again periodically after it exits, so it has to be removed explicitly with `launchctl remove` once the debugging is done.

## 5. The naming and terminology rules

To prevent confusion between the concepts in the later development and collaboration, the team-related terms are strictly defined as follows:
- Squad: the official DSH domain object, corresponding to the data model returned by the `squads_list` interface, consisting of the Lead role, the member list and the preset configuration.
- Agent: the individual that takes the execution role in the roster (Squad).
- Team: the independent space on the cloud hub (team-hub) where human users and agents collaborate together.
The three refer to concepts of different levels in the user interface, the communication protocol and the code logic, and they must never replace or be mixed with each other.
