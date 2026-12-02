import assert from "node:assert/strict";
import { test } from "node:test";
import type { Quota } from "../../../src/quota.ts";
import { openPage } from "../support/page.ts";

// The usage windows of a conversation's provider (src/quota.ts), as the page holds them for Context's card:
// what each answer says, asked again when the owner looks, and nothing where the provider has none.

test("a conversation on a local model holds no quota, and looking asks the daemon and finds none", async (t) => {
	const p = await openPage({ agents: { main: {} }, mockOptions: { headers: { "x-codex-primary-used-percent": "41", "anthropic-ratelimit-unified-5h-utilization": "0.5" } } });
	t.after(() => p.close());
	const tab = p.tab();
	await p.until(() => tab.loaded, "the conversation to be read");
	await p.store.submit(tab, "hello");
	await p.until(() => p.answers().length === 1 && !tab.busy, "the answer");
	await p.until(() => tab.context !== undefined, "the context to be known");
	assert.equal(tab.quota, undefined);
	await p.store.lookAtQuota(tab);
	assert.equal(tab.quota, undefined);
});

test("a subscription's quota follows each answer, goes when the provider has none, and is asked for when the owner looks", async (t) => {
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	const agents = p.h.pine.agents;
	const quota = (used: number, at = Date.now()): Quota => ({ provider: "anthropic", windows: [{ label: "5h", used }, { label: "Weekly", used: 10 }], binding: 0, at });
	// The daemon's side is tested in test/quota.test.ts: here it says what a Claude sign-in would.
	let current: Quota | undefined = quota(62);
	agents.quotas.get = () => current;
	let asked = 0;
	agents.quotaOf = async () => (asked++, current);
	const tab = p.tab();
	await p.until(() => tab.loaded, "the conversation to be read");
	await p.store.submit(tab, "hello");
	await p.until(() => p.answers().length === 1 && !tab.busy, "the answer");
	await p.until(() => tab.quota?.windows[0].used === 62, "the quota of the answer");
	// Fresh: looking asks nothing.
	await p.store.lookAtQuota(tab);
	assert.equal(asked, 0);
	// Older than a minute: looking asks, and takes what the daemon says.
	tab.quota = quota(62, Date.now() - 120_000);
	current = quota(80);
	await p.store.lookAtQuota(tab);
	assert.equal(asked, 1);
	assert.equal(tab.quota?.windows[0].used, 80);
	// The conversation moved to a model without windows: the next answer takes the quota away.
	current = undefined;
	await p.store.submit(tab, "again");
	await p.until(() => p.answers().length === 2 && !tab.busy, "the second answer");
	await p.until(() => tab.quota === undefined, "the quota to be gone");
});
