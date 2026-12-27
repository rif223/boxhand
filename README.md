# Boxhand

Web UI for [tsbox](https://github.com/rif223/tsbox), inspired by Dockhand. A single Go binary with a built-in web
frontend (React, Mantine, Vite) that talks to the tsbox daemon (`tsboxd`).

**Pages:**

- **Dashboard:** key figures, environments with CPU/RAM, what needs attention, storage, recent activity and upcoming schedules, tag filter
- **Logs:** pick several boxes on the left, one shared live console on the right
- **Projects:** projects with their boxes as a table or cards, state filter, driver, live CPU/RAM, multiple selection, log bar; a window for a box (overview with health per script and "Check now", logs, websites outgoing (`http`) and incoming (reachable through the tsboxd gateway at `/<box>/`), limits and health checks, events, inspect; send inbox messages; boxes without a project: change limits and parameters in place, open and edit the script) and one for a project (files with code editor, history, `up`/`down`); "Run script" for single files, including cron schedules
- **Network:** the gateway of tsboxd, the exposed boxes with their endpoints and URLs (copy), and the websites each box may reach
- **Schedules:** boxes and projects on a cron schedule
- **Activity:** daemon events (crashes, OOM, watchdog …) and Boxhand actions (who triggered what)
- **Storage** (kv data, read-only) and **SDKs**
- **Settings:** general, environments, notifications, users, API tokens, security, about (`tsbox doctor`)
- **Notifications:** crashes, OOM, unhealthy scripts, circuit breaker, quarantine, violations and failed schedules to ntfy, Discord, Slack, Gotify or a webhook (the same message at most once per minute)

Pick the environment at the top left; search with Ctrl+K; light/dark at the bottom left, English/German in the
settings.

## Environments

Every box picks its own driver (`driver` per box in `tsbox.json` or when running a script) and, if the daemon allows a
choice (tsbox 0.10+), its JavaScript runtime (`runtime`: `v8`, `quickjs` or `deno`). A tsbox daemon on Linux
can thus run `gvisor`, `firecracker` and `dev` at the same time; the system daemon (tsbox 0.8+) refuses `dev`. An environment is a daemon Boxhand talks to; add
several under **Settings → Environments**:

- **Managed by Boxhand:** its own user daemon with its own state directory, optionally without idle shutdown.
- **Existing daemon:** a fixed address, e.g. `unix:///run/tsbox/tsboxd.sock`.
- **Automatic:** like the tsbox CLI.
- **Remote:** another Boxhand or a [Boxhand-Agent](https://github.com/rif223/boxhand-agent) on the network, over
  HTTPS with an API token and certificate fingerprint.

Every project belongs to one environment; `up`/`down` run there. The environment shown is picked at the top of the
sidebar.

## Running

```bash
boxhand                       # http://127.0.0.1:7878
```

| Flag / environment | Meaning |
|---|---|
| `--listen` / `BOXHAND_LISTEN` | address, default `127.0.0.1:7878` |
| `--host` / `TSBOX_HOST` | daemon address (`unix:///run/tsbox/tsboxd.sock`, `npipe://…`); empty = like the tsbox CLI |
| `--tsbox` / `BOXHAND_TSBOX` | path to the tsbox CLI (for `up`/`down`, `doctor`, daemon autostart) |
| `--data` / `BOXHAND_DATA` | where the project list is stored |
| `--tls-cert`, `--tls-key` / `BOXHAND_TLS_CERT`, `BOXHAND_TLS_KEY` | HTTPS; required on network addresses, unless `--insecure-http` behind a TLS reverse proxy |
| `BOXHAND_PASSWORD` | one-time takeover: becomes the account `admin` on the first start |

**Accounts:** on first opening you create the first admin account; until then Boxhand stays locked. On a network
address this also needs the one-time code from the start log. Roles: admin and read-only. Lost password:
`boxhand user reset-password <name>`.

Platforms: Linux (system daemon via `/run/tsbox/tsboxd.sock`, group `tsbox`, or user daemon), macOS and Windows
(user daemon, driver `dev` without isolation; Boxhand then shows a warning).

**Security:** access to the tsbox socket equals the rights of the user `tsbox` (tsbox 0.9+; root with an older
system daemon), like the docker group. Boxhand therefore listens only locally
by default, checks the Host header on loopback (against DNS rebinding) and requires the header `X-Boxhand: 1` for
mutating API calls (against CSRF). For remote access use HTTPS, directly or through a reverse proxy.

## Development

```bash
make build                    # build web/ and embed it in the binary
go run ./cmd/boxhand --dev    # API only
cd web && npm run dev         # Vite on :5173, forwards /api to :7878
```

Examples in `examples/`:

- **Projects** (a `tsbox.json` with one or more boxes, start with Up; driver `dev` so they run everywhere, on Linux
  better set `gvisor` or `firecracker`, which the system daemon requires):
  - `demo`: one box with a ticker script (kv + log) and a script that crashes on purpose
  - `shop`: three boxes (`orders`, `mailer`, `reports`); `reports` runs two scripts
  - `monitoring`: `heartbeat`, `checks` (two scripts, warnings and errors in the log) and `migrate`, a one-off job that is "exited" afterwards
- **Single scripts without a project** in `examples/single/` (via "Run script" or `tsbox run`):
  `hello.ts`, `counter.ts` (kv), `clock.ts` (runs forever), `crashy.ts` (crashes, start with `on-failure:3`)

## License

MIT, see [LICENSE](LICENSE).
