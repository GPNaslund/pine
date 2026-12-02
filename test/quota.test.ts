import assert from "node:assert/strict";
import { test } from "node:test";
import { fromHeaders, fromUsage, type QuotaAuth, Quotas, windowLabel } from "../src/quota.ts";
import { harness } from "./support/harness.ts";

// How much of a subscription's usage windows is used (src/quota.ts): read from the answers of Claude and
// ChatGPT sign-ins, asked of their usage address when the owner looks, and nothing for any other provider.

const CLAUDE = { provider: "anthropic", baseUrl: "https://api.anthropic.com" };
const CODEX = { provider: "openai-codex", baseUrl: "https://chatgpt.com/backend-api" };
const AT = Date.UTC(2026, 11, 2, 12, 0, 0);
const claudeHeaders = {
	"anthropic-ratelimit-unified-5h-utilization": "0.62",
	"anthropic-ratelimit-unified-5h-reset": String(AT / 1000 + 2 * 3600),
	"anthropic-ratelimit-unified-7d-utilization": "0.18",
	"anthropic-ratelimit-unified-7d-reset": String(AT / 1000 + 4 * 86_400),
	"anthropic-ratelimit-unified-representative-claim": "seven_day",
};
const codexHeaders = {
	"x-codex-primary-used-percent": "41",
	"x-codex-primary-window-minutes": "300",
	"x-codex-primary-reset-at": String(AT / 1000 + 3600),
	"x-codex-secondary-used-percent": "9",
	"x-codex-secondary-window-minutes": "10080",
	"x-codex-secondary-reset-after-seconds": "86400",
	"x-codex-plan-type": "plus",
};

test("a Claude subscription's answers say how much of its 5-hour and weekly windows is used, and which binds", () => {
	const q = fromHeaders(CLAUDE, claudeHeaders, AT)!;
	assert.deepEqual(q, {
		provider: "anthropic",
		windows: [
			{ label: "5h", used: 62, resetsAt: AT + 2 * 3600_000 },
			{ label: "Weekly", used: 18, resetsAt: AT + 4 * 86_400_000 },
		],
		binding: 1,
		at: AT,
	});
	// Without the provider naming one, the fullest binds.
	const { "anthropic-ratelimit-unified-representative-claim": _, ...unnamed } = claudeHeaders;
	assert.equal(fromHeaders(CLAUDE, unnamed, AT)!.binding, 0);
});

test("a ChatGPT sign-in's answers say the same of its windows, with the plan", () => {
	assert.deepEqual(fromHeaders(CODEX, codexHeaders, AT), {
		provider: "openai-codex",
		plan: "plus",
		windows: [
			{ label: "5h", used: 41, resetsAt: AT + 3600_000 },
			{ label: "Weekly", used: 9, resetsAt: AT + 86_400_000 },
		],
		binding: 0,
		at: AT,
	});
	assert.deepEqual([300, 1440, 10080, 43200, 480, 4320].map(windowLabel), ["5h", "Daily", "Weekly", "Monthly", "8h", "3d"]);
});

test("any other model has no quota, whatever headers it sends: a local server, an API key, a proxy", () => {
	const all = { ...claudeHeaders, ...codexHeaders };
	for (const model of [
		{ provider: "mock", baseUrl: "http://127.0.0.1:8080/v1" },
		{ provider: "openai", baseUrl: "https://api.openai.com/v1" },
		{ provider: "anthropic", baseUrl: "http://127.0.0.1:9000" },
		{ provider: "openai-codex", baseUrl: "https://proxy.example.com" },
		undefined,
	])
		assert.equal(fromHeaders(model, all, AT), undefined, `${model?.provider} at ${model?.baseUrl}`);
	// A subscription's answer without the headers says nothing either: nothing is made up.
	assert.equal(fromHeaders(CLAUDE, { "content-type": "text/event-stream" }, AT), undefined);
	assert.equal(fromHeaders(CODEX, {}, AT), undefined);
});

test("the usage addresses' answers are read the same way", () => {
	const claude = fromUsage("anthropic", { five_hour: { utilization: 37, resets_at: "2026-12-02T14:00:00Z" }, seven_day: { utilization: 5, resets_at: null }, seven_day_opus: null }, AT)!;
	assert.deepEqual(claude.windows, [
		{ label: "5h", used: 37, resetsAt: Date.UTC(2026, 11, 2, 14) },
		{ label: "Weekly", used: 5, resetsAt: undefined },
	]);
	const codex = fromUsage("openai-codex", { plan_type: "pro", rate_limit: { primary_window: { used_percent: 12, limit_window_seconds: 18000, reset_at: AT / 1000 + 60 }, secondary_window: { used_percent: 3, limit_window_seconds: 604800, reset_after_seconds: 7200 } } }, AT)!;
	assert.equal(codex.plan, "pro");
	assert.deepEqual(codex.windows, [
		{ label: "5h", used: 12, resetsAt: AT + 60_000 },
		{ label: "Weekly", used: 3, resetsAt: AT + 7_200_000 },
	]);
	assert.equal(fromUsage("anthropic", { error: "nope" }, AT), undefined);
	assert.equal(fromUsage("mock", { five_hour: { utilization: 1 } }, AT), undefined);
});

/** A stand-in for the network that notes every call. */
function network(answer: (url: string) => { status: number; body?: unknown } | Error) {
	const calls: Array<{ url: string; init: RequestInit }> = [];
	const fetcher = (async (url: string, init: RequestInit) => {
		calls.push({ url, init });
		const a = answer(url);
		if (a instanceof Error) throw a;
		return new Response(JSON.stringify(a.body ?? {}), { status: a.status });
	}) as unknown as typeof fetch;
	return { calls, fetcher };
}
const signedIn = (oauth: Record<string, string>): QuotaAuth => ({
	isUsingOAuth: (provider) => provider in oauth,
	getAuth: async (provider) => ({ auth: { apiKey: oauth[provider] } }),
});
const jwt = (claims: object) => `e30.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.sig`;

test("the usage address is asked only for a subscription sign-in, once a minute at most, with the token on its own host", async () => {
	const net = network((url) => (url.includes("anthropic") ? { status: 200, body: { five_hour: { utilization: 50 }, seven_day: { utilization: 20 } } } : { status: 200, body: { rate_limit: { primary_window: { used_percent: 70, limit_window_seconds: 18000 } } } }));
	const quotas = new Quotas(net.fetcher);
	const token = jwt({ "https://api.openai.com/auth": { chatgpt_account_id: "acct-123" } });
	const auth = signedIn({ anthropic: "sk-ant-oat-secret", "openai-codex": token });
	// A local model, another provider, or none: nothing is asked.
	for (const provider of ["mock", "openai", undefined]) assert.equal(await quotas.ask(provider, auth), undefined);
	// Claude with an API key has no subscription windows: nothing is asked.
	assert.equal(await quotas.ask("anthropic", signedIn({})), undefined);
	assert.equal(net.calls.length, 0);

	const claude = await quotas.ask("anthropic", auth);
	assert.deepEqual(claude?.windows.map((w) => w.used), [50, 20]);
	assert.equal(net.calls[0].url, "https://api.anthropic.com/api/oauth/usage");
	assert.equal((net.calls[0].init.headers as any).authorization, "Bearer sk-ant-oat-secret");
	assert.equal(net.calls[0].init.redirect, "error", "no redirect takes the token elsewhere");
	// Asked again within the minute: the same, without a call.
	assert.equal(await quotas.ask("anthropic", auth), claude);
	assert.equal(net.calls.length, 1);

	const codex = await quotas.ask("openai-codex", auth);
	assert.equal(codex?.windows[0].used, 70);
	assert.equal(net.calls[1].url, "https://chatgpt.com/backend-api/wham/usage");
	assert.equal((net.calls[1].init.headers as any)["chatgpt-account-id"], "acct-123");
	assert.equal(net.calls[1].init.redirect, "error");
	assert.ok(net.calls.every((c) => !String((c.init.headers as any).authorization).includes("sk-ant") || c.url.startsWith("https://api.anthropic.com/")), "Claude's token goes to Claude's host alone");
});

test("a failed ask keeps what the answers said, and makes nothing up", async () => {
	const net = network(() => new Error("offline"));
	const quotas = new Quotas(net.fetcher);
	assert.equal(await quotas.ask("anthropic", signedIn({ anthropic: "t" })), undefined, "nothing known, nothing shown");
	const fresh = new Quotas(network(() => ({ status: 500 })).fetcher);
	assert.ok(fresh.note(CLAUDE, claudeHeaders));
	const known = fresh.get("anthropic");
	assert.equal(await fresh.ask("anthropic", signedIn({ anthropic: "t" })), known);
});

test("a local model is left alone: its answers carry no quota, even with a subscription's headers, and nothing is asked", async (t) => {
	const h = await harness({ pine: { http: { port: 0 } }, agents: { main: {} }, mockOptions: { headers: { ...claudeHeaders, ...codexHeaders } } });
	t.after(() => h.close());
	// pi hands every answer's headers to pine (after_provider_response), with the model they came from.
	const seen: Array<{ provider?: string; headers?: Record<string, string> }> = [];
	const note = h.pine.agents.quotas.note.bind(h.pine.agents.quotas);
	h.pine.agents.quotas.note = (model, headers) => (seen.push({ provider: model?.provider, headers }), note(model, headers));
	const said: Array<{ payload: unknown }> = [];
	t.after(h.pine.bus.subscribe("agent/main/message", (e) => void said.push(e)));
	const task = h.pine.agents.submit({ agent: "main", prompt: "hello", trust: "owner" });
	assert.equal((await h.pine.agents.wait(task.id)).status, "done");
	assert.ok(said.length > 0, "the answer was reported");
	assert.ok(said.every((e) => (e.payload as any).quota === undefined));
	assert.ok(seen.some((x) => x.provider === "mock" && x.headers?.["x-codex-primary-used-percent"] === "41"), "the answer's headers reached pine");
	assert.equal(h.pine.agents.quotas.get("mock"), undefined);
	const res = await fetch(`http://127.0.0.1:${h.pine.http!.port}/agents/main/quota?session=main`, { headers: { authorization: `Bearer ${h.pine.token}` } });
	assert.equal(res.status, 200);
	assert.deepEqual(await res.json(), {});
	// And the overview says nothing of one.
	assert.ok(h.pine.agents.status().sessions.every((s) => s.quota === undefined));
});
