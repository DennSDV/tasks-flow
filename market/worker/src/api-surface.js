/**
 * Single description authority for the worker's HTTP API.
 *
 * The router in `index.js` decides what is served; this table decides what is
 * described. `openapi.js` builds /openapi.json from it, `api-doc.js` renders
 * the human page from it, and `scripts/market-worker.test.mjs` fails when a
 * path the router serves has no entry here.
 *
 * `doc` and `status` are the curated English prose and status column of the
 * human page; `operation` is the OpenAPI operation object minus `summary`.
 */
export const API_ROUTES = [
  {
    "method": "GET",
    "path": "/api",
    "summary": "API service information",
    "doc": "The API service information and the catalog link",
    "status": "200",
    "operation": {
      "responses": {
        "200": {
          "description": "Service info and catalog link"
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/api/health",
    "summary": "Health check",
    "doc": "The health check, returns <code>{ \"ok\": true }</code>",
    "status": "200",
    "operation": {
      "responses": {
        "200": {
          "description": "Alive"
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/api/stats",
    "summary": "Vote counts per kind and asset id; edge-cached one minute and served from the last good counts under storage failures",
    "doc": "The vote count and the install count of every asset of each kind (skin / pet / plugin / preset); the edge cache holds one minute, and a D1 failure falls back to the last successful counts",
    "status": "200 / 503",
    "operation": {
      "responses": {
        "200": {
          "description": "Vote counts and install counts"
        },
        "503": {
          "description": "Storage unavailable (D1 overloaded) and no cached copy; cards fall back to their zero state"
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/api/install",
    "summary": "Record one successful Workshop install (skins, pets, community plugins or presets); one event per install, Turnstile-gated",
    "doc": "Records one successful Workshop install (a skin / a pet / a plugin / a preset), verified by Turnstile; the fields: <code>kind</code>, <code>asset_id</code>, <code>device_fp</code>, <code>install_id</code>, <code>turnstile_token</code> (the asset has to be a member of a published manifest, the body limit is 4 KiB)",
    "status": "200 / 400 / 403 / 413",
    "operation": {
      "requestBody": {
        "required": true,
        "content": {
          "application/json": {
            "schema": {
              "type": "object",
              "required": [
                "kind",
                "asset_id",
                "device_fp",
                "install_id",
                "turnstile_token"
              ],
              "properties": {
                "kind": {
                  "type": "string",
                  "enum": [
                    "skin",
                    "pet",
                    "plugin",
                    "preset"
                  ]
                },
                "asset_id": {
                  "type": "string"
                },
                "device_fp": {
                  "type": "string"
                },
                "install_id": {
                  "type": "string"
                },
                "turnstile_token": {
                  "type": "string"
                }
              }
            }
          }
        }
      },
      "responses": {
        "200": {
          "description": "Install recorded; returns the refreshed cumulative install count"
        },
        "400": {
          "description": "Invalid parameters or JSON, or asset_id not in the published manifests (unknown-asset)"
        },
        "403": {
          "description": "Turnstile challenge missing or invalid"
        },
        "413": {
          "description": "Body exceeds the 4 KiB write cap (payload-too-large)"
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/api/like",
    "summary": "Like or unlike an asset (one vote per device, Turnstile-gated)",
    "doc": "Like / unlike (one vote per device, verified by Turnstile; the asset has to be a member of a published manifest, the body limit is 4 KiB), the fields: <code>kind</code>, <code>asset_id</code>, <code>device_fp</code>, <code>turnstile_token</code>, <code>unlike</code>",
    "status": "200 / 400 / 403 / 413",
    "operation": {
      "requestBody": {
        "required": true,
        "content": {
          "application/json": {
            "schema": {
              "type": "object",
              "required": [
                "kind",
                "asset_id",
                "device_fp"
              ],
              "properties": {
                "kind": {
                  "type": "string",
                  "enum": [
                    "skin",
                    "pet",
                    "plugin",
                    "preset"
                  ]
                },
                "asset_id": {
                  "type": "string"
                },
                "device_fp": {
                  "type": "string"
                },
                "turnstile_token": {
                  "type": "string"
                },
                "unlike": {
                  "type": "boolean"
                }
              }
            }
          }
        }
      },
      "responses": {
        "200": {
          "description": "Like recorded; returns ok, liked and votes"
        },
        "400": {
          "description": "Invalid parameters or JSON, or asset_id not in the published manifests (unknown-asset)"
        },
        "403": {
          "description": "Turnstile verification failed"
        },
        "413": {
          "description": "Body exceeds the 4 KiB write cap (payload-too-large)"
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/api/turnstile/challenge",
    "summary": "Turnstile challenge page for the market card",
    "doc": "The Turnstile challenge page for the market cards",
    "status": "200",
    "operation": {
      "responses": {
        "200": {
          "description": "HTML challenge page"
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/api/telemetry/event",
    "summary": "Record one anonymous usage event (site pageview or plugin heartbeat)",
    "doc": "The anonymous usage statistics report (the site pageview / the plugin heartbeat, the entry holds name/version/channel). Only the salted hash of the random client ID, the UTC date and the entry name are stored, never the IP; the body limit is 16 KiB",
    "status": "200 / 400 / 413 / 503",
    "operation": {
      "requestBody": {
        "required": true,
        "content": {
          "application/json": {
            "schema": {
              "type": "object",
              "required": [
                "kind",
                "visitor"
              ],
              "properties": {
                "kind": {
                  "type": "string",
                  "enum": [
                    "pageview",
                    "heartbeat"
                  ]
                },
                "visitor": {
                  "type": "string",
                  "description": "Random client-generated id; hashed with a server salt before storage"
                },
                "path": {
                  "type": "string",
                  "description": "Site path, pageview kind only"
                },
                "items": {
                  "type": "array",
                  "description": "Reported package names, heartbeat kind only",
                  "items": {
                    "type": "object",
                    "required": [
                      "name"
                    ],
                    "properties": {
                      "name": {
                        "type": "string",
                        "description": "Package name or asset id (e.g. skin:harbor)"
                      },
                      "version": {
                        "type": "string"
                      },
                      "channel": {
                        "type": "string",
                        "enum": [
                          "market",
                          "npm",
                          "unknown"
                        ],
                        "description": "Install channel hint when determinable"
                      }
                    }
                  }
                }
              }
            }
          }
        }
      },
      "responses": {
        "200": {
          "description": "Event accepted (duplicates collapse per day)"
        },
        "400": {
          "description": "Invalid parameters or JSON"
        },
        "413": {
          "description": "Body exceeds the 16 KiB telemetry cap (payload-too-large)"
        },
        "503": {
          "description": "Storage unavailable (D1 overloaded); retry on a later mount"
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/api/telemetry/summary",
    "summary": "Aggregate UV/PV summary; counts only, never raw events",
    "doc": "The aggregated UV/PV summary (the counts only, the raw events are never exposed). The aggregation is provided by the daily rollup table (the cron rewrites today and yesterday on every tick and backfills the missing days, so the amount of a single aggregation is \"the number of days × the number of entries\" and it does not grow with the event table), and the result is provided by the per-window summary cache (the cron rotates the warmup and refreshes it on demand; a window of 30 days lags at most 30 minutes and a window of 90/365 days lags at most 12 hours; a failed live aggregation or a date that is still not backfilled in the window falls back to the previous cache). The daily series are the deduplicated daily counts; the active period, the channel and the version distributions are the sums of the deduplicated daily counts. The popular paths and the heartbeat entries support paging: <code>paths_limit</code>/<code>paths_offset</code> (the total is in <code>site.paths_total</code>) and <code>items_limit</code>/<code>items_offset</code> (the total is in <code>plugins.totals.items</code>). After <code>TELEMETRY_READ_KEY</code> is configured, the <code>x-telemetry-key</code> header is required (a URL parameter is not accepted, so that the key does not end up in the logs and in the browser history)",
    "status": "200 / 403 / 503",
    "operation": {
      "description": "Served from per-UTC-day rollup tables that the cron trigger rewrites and backfills; aggregation cost is days x catalog, not days x events. The daily series is an exact per-day distinct count, while interval item, channel and version numbers are the sum of the per-day distinct counts (a window-wide DISTINCT would need every day's visitor set in memory). Windows up to 30 days can lag 30 minutes, 90/365-day windows up to 12 hours; a stale cached window is served when the live aggregation cannot run, and a window whose days are still being backfilled keeps the previous cache row instead of a short series. Each payload carries generated_at (epoch ms when the rollup was computed) and degraded (labels of auxiliary breakdowns skipped: \"channels\" / \"versions\").",
      "parameters": [
        {
          "name": "x-telemetry-key",
          "in": "header",
          "required": false,
          "schema": {
            "type": "string"
          },
          "description": "Required when TELEMETRY_READ_KEY is configured; the key is never accepted as a URL query parameter"
        },
        {
          "name": "days",
          "in": "query",
          "required": false,
          "schema": {
            "type": "integer",
            "minimum": 1,
            "maximum": 365
          }
        },
        {
          "name": "paths_limit",
          "in": "query",
          "required": false,
          "schema": {
            "type": "integer",
            "minimum": 1,
            "maximum": 100,
            "default": 20
          },
          "description": "Hot-path page size"
        },
        {
          "name": "paths_offset",
          "in": "query",
          "required": false,
          "schema": {
            "type": "integer",
            "minimum": 0,
            "default": 0
          },
          "description": "Hot-path page offset; the full count is site.paths_total"
        },
        {
          "name": "items_limit",
          "in": "query",
          "required": false,
          "schema": {
            "type": "integer",
            "minimum": 1,
            "maximum": 200,
            "default": 200
          },
          "description": "Heartbeat-item page size"
        },
        {
          "name": "items_offset",
          "in": "query",
          "required": false,
          "schema": {
            "type": "integer",
            "minimum": 0,
            "default": 0
          },
          "description": "Heartbeat-item page offset; the full count is plugins.totals.items"
        }
      ],
      "responses": {
        "200": {
          "description": "Per-day and per-item aggregates for site pageviews and plugin heartbeats; hot paths and items are paginated, totals included"
        },
        "403": {
          "description": "TELEMETRY_READ_KEY configured and not presented"
        },
        "503": {
          "description": "Storage unavailable (D1 overloaded); retry later"
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/api/npm-badge/downloads",
    "summary": "Shields endpoint badge: monthly npm downloads summed over the current and legacy aggregate package names",
    "doc": "The Shields endpoint badge: the monthly download sum of the old and the new npm names of the aggregate package",
    "status": "200",
    "operation": {
      "responses": {
        "200": {
          "description": "Shields endpoint schema (schemaVersion 1)"
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/api/npm-badge/version",
    "summary": "Shields endpoint badge: latest aggregate version across the current and legacy package names",
    "doc": "The Shields endpoint badge: the latest version among the old and the new npm names of the aggregate package",
    "status": "200",
    "operation": {
      "responses": {
        "200": {
          "description": "Shields endpoint schema (schemaVersion 1)"
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/api/npm-badge/total",
    "summary": "Shields endpoint badge: all-time cumulative downloads summed over every published family package (both aggregate names and retired names included) across npm, the npmmirror registry, and GitHub release assets",
    "doc": "The Shields endpoint badge: the all-channel cumulative download sum of every published family package (including the old and the new aggregate package names and the retired package names): the official npm source + the npmmirror mirror source + the GitHub Releases attachments",
    "status": "200",
    "operation": {
      "responses": {
        "200": {
          "description": "Shields endpoint schema (schemaVersion 1)"
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/api/npm-downloads",
    "summary": "Last-30d npm downloads for every npm-backed plugin in the served manifest; npm registry public data, not Workshop install counts",
    "doc": "The npm downloads of every plugin with an npm package name of the manifest over the last 30 days (the public npm figure, not the Workshop install count)",
    "status": "200 / 503",
    "operation": {
      "responses": {
        "200": {
          "description": "JSON map of npm package name to last-30d download count"
        },
        "503": {
          "description": "Plugin manifest unreadable"
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/api/telemetry/badge/users",
    "summary": "Shields endpoint badge: all-time distinct heartbeat visitors (anonymous install count); aggregate only, no key required; served from a cron-precomputed D1 row plus a 30 min edge cache, falling back to the last good count under storage failures",
    "doc": "The Shields endpoint badge: the fully deduplicated instance count (the user count) of the anonymous heartbeat, the aggregated counts only, no key needed; it reads the single row cache that the cron precomputes and it goes through the edge cache for 30 minutes, and a D1 failure falls back to the last successful counts",
    "status": "200",
    "operation": {
      "responses": {
        "200": {
          "description": "Shields endpoint schema (schemaVersion 1)"
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/api/skin-center/v2/skins/{skinId}/{asset}",
    "summary": "Skin asset (stylesheet, patches, hooks.mjs, assets/*, preview/*)",
    "doc": "The skin assets: <code>stylesheet</code>, <code>patches</code>, <code>hooks.mjs</code>, <code>assets/*</code>, <code>preview/*</code>",
    "status": "200 / 404",
    "operation": {
      "parameters": [
        {
          "name": "skinId",
          "in": "path",
          "required": true,
          "schema": {
            "type": "string"
          }
        },
        {
          "name": "asset",
          "in": "path",
          "required": true,
          "schema": {
            "type": "string"
          }
        }
      ],
      "responses": {
        "200": {
          "description": "Skin asset"
        },
        "404": {
          "description": "Skin or asset not found"
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/api/asset-attest",
    "summary": "Asset provenance attestation for one published asset id",
    "doc": "The asset provenance attestation: it returns the source verification information for an asset identifier of the manifest",
    "status": "200 / 400 / 404",
    "operation": {
      "responses": {
        "200": {
          "description": "Attestation payload for the asset"
        },
        "400": {
          "description": "Missing or malformed asset id"
        },
        "404": {
          "description": "Asset is not a published manifest member"
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/api/install-batch",
    "summary": "Record one Workshop install covering a bounded set of asset ids; Turnstile-gated",
    "doc": "One Workshop install covers a batch of asset identifiers (the limit is in <code>MAX_INSTALL_BATCH</code>); verified by Turnstile, the fields: <code>kind</code>, <code>device_fp</code>, <code>install_id</code>, <code>asset_ids</code>, <code>turnstile_token</code>",
    "status": "200 / 400 / 403 / 413",
    "operation": {
      "requestBody": {
        "required": true,
        "content": {
          "application/json": {
            "schema": {
              "type": "object",
              "required": [
                "kind",
                "device_fp",
                "install_id",
                "asset_ids",
                "turnstile_token"
              ],
              "properties": {
                "kind": {
                  "type": "string"
                },
                "device_fp": {
                  "type": "string"
                },
                "install_id": {
                  "type": "string"
                },
                "asset_ids": {
                  "type": "array",
                  "items": {
                    "type": "string"
                  }
                },
                "turnstile_token": {
                  "type": "string"
                }
              }
            }
          }
        }
      },
      "responses": {
        "200": {
          "description": "Installs recorded"
        },
        "400": {
          "description": "Malformed body or too many assets"
        },
        "403": {
          "description": "Turnstile verification failed"
        },
        "413": {
          "description": "Body above the write cap"
        }
      }
    }
  },
  {
    "method": "PUT",
    "path": "/api/relay/register",
    "summary": "Register one stable-hostname relay id owned by the calling device",
    "doc": "Registers a relay id of a fixed domain (the owner is declared by the paired device fingerprint)",
    "status": "200 / 400 / 405",
    "operation": {
      "requestBody": {
        "required": true,
        "content": {
          "application/json": {
            "schema": {
              "type": "object",
              "required": [
                "id"
              ],
              "properties": {
                "id": {
                  "type": "string"
                },
                "owner": {
                  "type": "string"
                }
              }
            }
          }
        }
      },
      "responses": {
        "200": {
          "description": "Relay id registered"
        },
        "400": {
          "description": "Invalid JSON or missing id"
        },
        "405": {
          "description": "Wrong method"
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/api/relay/unregister",
    "summary": "Release a relay id registered by the calling device",
    "doc": "Releases the relay id that this device registered",
    "status": "200 / 400 / 405",
    "operation": {
      "requestBody": {
        "required": true,
        "content": {
          "application/json": {
            "schema": {
              "type": "object",
              "required": [
                "id"
              ],
              "properties": {
                "id": {
                  "type": "string"
                }
              }
            }
          }
        }
      },
      "responses": {
        "200": {
          "description": "Relay id released"
        },
        "400": {
          "description": "Invalid JSON or missing id"
        },
        "405": {
          "description": "Wrong method"
        }
      }
    }
  },
  {
    "method": "PUT",
    "path": "/api/relay/claim",
    "summary": "Claim one relay lease for an instance and report its transport mode",
    "doc": "Claims a lease for an instance (the tunnel, the ingress, the CNAME) and reports the transport mode of that instance",
    "status": "200 / 400 / 403 / 405 / 429 / 502 / 503",
    "operation": {
      "requestBody": {
        "required": true,
        "content": {
          "application/json": {
            "schema": {
              "type": "object",
              "required": [
                "id",
                "secret",
                "origin"
              ],
              "properties": {
                "id": {
                  "type": "string"
                },
                "secret": {
                  "type": "string"
                },
                "new_secret": {
                  "type": "string"
                },
                "origin": {
                  "type": "object"
                },
                "plugin": {
                  "type": "object"
                }
              }
            }
          }
        }
      },
      "responses": {
        "200": {
          "description": "Lease converged: mode, tunnel token, hostname and the bridge endpoint"
        },
        "400": {
          "description": "Invalid JSON or parameters"
        },
        "403": {
          "description": "Secret does not match the lease"
        },
        "405": {
          "description": "Wrong method"
        },
        "429": {
          "description": "Rate limited"
        },
        "502": {
          "description": "Cloudflare API unavailable"
        },
        "503": {
          "description": "Worker unconfigured or relay storage unavailable"
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/api/relay/release",
    "summary": "Mark one relay lease released without removing its account resources",
    "doc": "Marks the lease as released and keeps the resources of the account so that they can be claimed again",
    "status": "200 / 400 / 403 / 405 / 503",
    "operation": {
      "requestBody": {
        "required": true,
        "content": {
          "application/json": {
            "schema": {
              "type": "object",
              "required": [
                "id",
                "secret"
              ],
              "properties": {
                "id": {
                  "type": "string"
                },
                "secret": {
                  "type": "string"
                }
              }
            }
          }
        }
      },
      "responses": {
        "200": {
          "description": "Lease marked released"
        },
        "400": {
          "description": "Invalid JSON or parameters"
        },
        "403": {
          "description": "Secret does not match the lease"
        },
        "405": {
          "description": "Wrong method"
        },
        "503": {
          "description": "Relay storage unavailable"
        }
      }
    }
  },
  {
    "method": "POST",
    "path": "/api/relay/retire",
    "summary": "Remove one relay lease's DNS record, tunnel and row",
    "doc": "Deletes the DNS records, the tunnel and the data rows of the lease (the only path that removes the source of a relay)",
    "status": "200 / 400 / 403 / 405 / 502 / 503",
    "operation": {
      "requestBody": {
        "required": true,
        "content": {
          "application/json": {
            "schema": {
              "type": "object",
              "required": [
                "id",
                "secret"
              ],
              "properties": {
                "id": {
                  "type": "string"
                },
                "secret": {
                  "type": "string"
                }
              }
            }
          }
        }
      },
      "responses": {
        "200": {
          "description": "Lease removed"
        },
        "400": {
          "description": "Invalid JSON or parameters"
        },
        "403": {
          "description": "Secret does not match the lease"
        },
        "405": {
          "description": "Wrong method"
        },
        "502": {
          "description": "Cloudflare API unavailable"
        },
        "503": {
          "description": "Worker unconfigured or relay storage unavailable"
        }
      }
    }
  },
  {
    "method": "GET",
    "path": "/api/relay/bridge",
    "summary": "Open the bridge connector socket of one relay instance (WebSocket upgrade)",
    "doc": "Opens the bridge connector socket of an instance (a WebSocket upgrade, the credentials are the lease id and the secret)",
    "status": "101 / 403 / 426 / 429 / 503",
    "operation": {
      "responses": {
        "101": {
          "description": "Connector attached (the instance's object replaces any previous socket)"
        },
        "403": {
          "description": "Unknown id or wrong secret"
        },
        "426": {
          "description": "Upgrade required"
        },
        "429": {
          "description": "Rate limited"
        },
        "503": {
          "description": "Bridge not deployed or relay storage unavailable"
        }
      }
    }
  }
]
