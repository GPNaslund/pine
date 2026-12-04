# Working on pine's web client and relay

Browser client for connecting to an owner's pine over SSH or a paired desktop's access host over WebRTC, plus the Cloudflare Worker (`relay/`) that serves the build, relays SSH, and runs the meeting service.

Run `npm install` in `web/`, `web/relay/`, and `desktop/` (needed for peer-to-peer access host tests) once.

## Commands

| Command | What it does |
|---|---|
| `npm test` / `npm run check` | Web bridge tests in Node (stand-in SSH) + SSH core & peer-to-peer pairing in headless Chrome for Testing against a local `sshd` and real `desktop/electron/access/`, plus type check. Run after changing `web/`, `desktop/electron/access/`, `desktop/src/bridge.ts`, or what the page reads from it. |
| `npm run build` | Build web bridge + desktop page (`web/dist`, page under `page/`). |
| `npm run smoke` | Full deployment under `wrangler dev` in headless Chrome for Testing: real `pine service` over local `sshd` + second browser paired peer-to-peer. Only test of iframe isolation and end-to-end pairing. Run before releasing `web/`, `web/relay/`, or `desktop/electron/access/`. |
| `npm test` / `npm run check` / `npm run dev` (in `relay/`) | Relay fetch handler, meeting module, App Links statement, type check, and local `wrangler dev` serving relay + meeting + `web/dist`. |

## Layout

- `src/` — Top-level bridge (`bridge-main.ts`, `host.ts`, `serve.ts`, `protocol.ts`), browser SSH (`ssh.ts`, `tunnel.ts`, `remote-command.ts`), iframe bridge (`frame-bridge.ts`, `page-*.ts`), pairing & WebRTC (`pairing.ts`, `peer.ts`, `app-choice.ts`).
- `scripts/` — Build and smoke scripts.
- `relay/` — Cloudflare Worker (`wrangler.jsonc` — one config deployed as `pine-main`, `pine-next`, or `pine-pr-<n>` by `.github/workflows/web-preview.yml`): SSH relay, static assets, meeting service (`meet.ts`, `meet-object.ts`), and `/.well-known/assetlinks.json` (`site.ts`).

## Further reading

- [docs/dev/web.md](../docs/dev/web.md) — Architecture, deploying, previews, working on it.
- [docs/dev/invariants.md](../docs/dev/invariants.md) — Rule 10 (sandboxed opaque-origin iframe without `allow-same-origin`, non-extractable WebCrypto key, relay public-only & `RELAY_ALLOW_LOOPBACK` guard, pairing & meeting limits).
- [docs/dev/testing.md](../docs/dev/testing.md) — Web & relay test harnesses and `test/web-remote.test.ts`.
- [docs/references/web.md](../docs/references/web.md) — Owner-facing docs; ADRs `0003`, `0004`.
