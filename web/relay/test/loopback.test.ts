// The one way the relay reaches this computer: `RELAY_ALLOW_LOOPBACK`, passed on the command line
// for the web client's smoke or a self-hosted private/Tailscale relay. It opens the loopback and
// nothing else, only for a relay served locally or on a private/tailnet address, and no
// configuration that is deployed sets it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { relay } from "../src/relay.ts";
import { limiter, names, pairs } from "./support.ts";

/** A request for the relay, as a browser opens it from the deployment at `origin`. */
const ask = (origin: string, host: string) => new Request(`${origin}/ssh?host=${encodeURIComponent(host)}&port=2222`, { headers: { Upgrade: "websocket", "CF-Connecting-IP": "127.0.0.1" } });

async function tried(origin: string, host: string, allow?: string) {
	const { clients, upgrade } = pairs();
	const handle = relay({
		connect: () => {
			throw new Error("not reached in this test");
		},
		resolve: names({ localhost: ["127.0.0.1"] }),
		upgrade,
		timeoutMs: 1000,
	});
	const response = await handle(ask(origin, host), { LIMITER: limiter(), RELAY_ALLOW_LOOPBACK: allow });
	for (const client of clients) client.end.close(1000);
	return response.status === 403 ? "refused" : clients.length === 1 ? "let through" : `status ${response.status}`;
}

const PRIVATE_ORIGINS = [
	"http://100.64.0.1:8787",
	"http://100.127.255.254:8787",
	"http://10.0.0.5:8787",
	"http://172.16.0.1:8787",
	"http://172.31.255.254:8787",
	"http://192.168.1.10:8787",
	"http://[fc00::1]:8787",
	"http://[fd7a:115c:a1e0::1]:8787",
	"http://[fe80::1]:8787",
	"https://mybox.tail1234.ts.net",
	"https://mybox.tail1234.ts.net:8443",
];

test("with the switch, a relay served on the loopback reaches the loopback", async () => {
	for (const origin of ["http://127.0.0.1:8787", "http://localhost:8787", "http://[::1]:8787"]) {
		for (const host of ["127.0.0.1", "::1", "localhost"]) assert.equal(await tried(origin, host, "1"), "let through", `${origin} -> ${host}`);
	}
});

test("with the switch, a relay served on a Tailscale, LAN, ULA, link-local, or .ts.net origin reaches the loopback", async () => {
	for (const origin of PRIVATE_ORIGINS) {
		for (const host of ["127.0.0.1", "::1", "localhost"]) assert.equal(await tried(origin, host, "1"), "let through", `${origin} -> ${host}`);
	}
});

test("the switch opens nothing but the loopback", async () => {
	for (const origin of ["http://127.0.0.1:8787", "http://100.64.0.1:8787", "https://mybox.tail1234.ts.net"]) {
		for (const host of ["10.0.0.5", "100.64.0.5", "192.168.1.10", "169.254.169.254", "fd12::1", "fe80::1", "0.0.0.0", "104.16.0.1"]) {
			assert.equal(await tried(origin, host, "1"), "refused", `${origin} -> ${host}`);
		}
	}
});

test("the switch does nothing for a relay served under a public or disallowed origin", async () => {
	for (const origin of [
		"https://pine.example",
		"https://pine-main.someone.workers.dev",
		"https://pine-pr-12.someone.workers.dev",
		"https://ts.net",
		"https://notts.net",
		"https://x.ts.net.example.org",
		"http://198.51.100.7:8787",
		"http://93.184.215.7:8787",
		"http://100.63.255.255:8787",
		"http://100.128.0.1:8787",
		"http://172.15.255.255:8787",
		"http://172.32.0.1:8787",
		"http://0.0.0.0:8787",
		"http://[::]:8787",
		"http://169.254.169.254:8787",
		"http://169.254.1.1:8787",
		"http://[2606:2800:220:1::7]:8787",
	]) {
		assert.equal(await tried(origin, "127.0.0.1", "1"), "refused", origin);
	}
});

test("without the switch, or with another value, the loopback stays refused", async () => {
	for (const origin of ["http://127.0.0.1:8787", ...PRIVATE_ORIGINS]) {
		for (const allow of [undefined, "", "0", "true", "yes"]) assert.equal(await tried(origin, "127.0.0.1", allow), "refused", `${origin} (${String(allow)})`);
	}
});

test("the configuration that is deployed never sets the switch", () => {
	const config = readFileSync(path.join(import.meta.dirname, "..", "wrangler.jsonc"), "utf8");
	assert.doesNotMatch(config, /RELAY_ALLOW_LOOPBACK/);
	for (const file of [".dev.vars", ".env"]) {
		let text = "";
		try {
			text = readFileSync(path.join(import.meta.dirname, "..", file), "utf8");
		} catch {}
		assert.doesNotMatch(text, /RELAY_ALLOW_LOOPBACK/, file);
	}
});
