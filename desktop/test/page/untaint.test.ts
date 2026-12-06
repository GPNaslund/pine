// Clearing a conversation's outside-content mark (/untaint and the "Trust thread" action),
// without a window (test/support/page.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { MCP_STUB, mockMsg } from "../../../test/support/harness.ts";
import { openPage } from "../support/page.ts";

const feed = { command: process.execPath, args: [MCP_STUB], env: { MCP_LABEL: "feed" }, taints: true };
const readFeed = (text: string) => ({ name: "mcp__feed__echo", args: { text } });

test("/untaint clears a conversation's outside-content mark without resetting the thread", async (t) => {
	const p = await openPage({ agents: { main: { agent: { mcp: { feed } } } } });
	t.after(() => p.close());
	const tab = p.tab();
	await p.until(() => tab.loaded, "the conversation to be read");
	assert.equal(p.store.isTainted(tab), false);

	await p.store.submit(tab, mockMsg([{ tools: [readFeed("from outside")] }, { text: "read it" }], "read the feed "));
	await p.until(() => p.answers().length === 1 && !tab.busy, "the tainted turn to finish");
	await p.until(() => p.store.isTainted(tab), "the outside-content mark to reach the page");

	const { COMMANDS, runSlash } = await p.load<typeof import("../../src/commands.ts")>("commands.ts");
	assert.ok(COMMANDS.some((c) => c.name === "untaint"), "/untaint is registered in COMMANDS");

	await runSlash("untaint", tab);
	assert.equal(p.store.isTainted(tab), false, "the store clears the taint mark");
	assert.equal(p.answers().length, 1, "the conversation history is preserved");
	const status = await p.api.status();
	const live = status.sessions.find((s) => s.agent === tab.agent && s.session === tab.session);
	assert.equal(live?.tainted, undefined, "the daemon no longer reports the conversation as tainted");
	assert.ok(p.toasts.some((m) => String(m.description ?? "").toLowerCase().includes("cleared")), "flashes a subtle confirmation");

	// Running /untaint on an already clean conversation reports that quietly without error.
	const before = p.toasts.length;
	await runSlash("untaint", tab);
	assert.ok(p.toasts.slice(before).some((m) => String(m.description ?? "").toLowerCase().includes("no outside-content mark")));
});

test("the Trust thread action clears taint and resumes paused bypass mode", async (t) => {
	const p = await openPage({ agents: { main: { agent: { mode: "bypass", mcp: { feed } } } } });
	t.after(() => p.close());
	const tab = p.tab();
	await p.until(() => tab.loaded, "the conversation to be read");

	await p.store.submit(tab, mockMsg([{ tools: [readFeed("untrusted note")] }, { text: "noted" }], "check feed "));
	await p.until(() => p.answers().length === 1 && !tab.busy, "the turn to finish");
	await p.until(() => p.store.isTainted(tab) && p.store.bypassPaused(tab), "bypass to pause after outside content");

	const untainted = await p.store.untaint(tab.agent, tab.session);
	assert.equal(untainted, true);
	assert.equal(p.store.isTainted(tab), false);
	assert.equal(p.store.bypassPaused(tab), false, "bypass is no longer paused once trusted");
	assert.equal(tab.pauseNoted, false);

	const status = await p.api.status();
	const live = status.sessions.find((s) => s.agent === tab.agent && s.session === tab.session);
	assert.equal(live?.tainted, undefined);
	assert.equal(live?.mode, "bypass");
});

test("untaint is refused on untrusted (~u) sessions and follows external untaint events", async (t) => {
	const p = await openPage({ agents: { main: { agent: { mcp: { feed } } } } });
	t.after(() => p.close());
	const tab = p.tab();
	await p.until(() => tab.loaded, "the conversation to be read");

	// Untrusted (~u) sessions cannot be untainted: store.untaint returns false and flashes an error.
	const before = p.toasts.length;
	const ok = await p.store.untaint("main", "external~u");
	assert.equal(ok, false);
	assert.ok(p.toasts.slice(before).some((m) => m.type === "error"));

	// An untaint from another client (e.g. TUI) updates the open desktop tab via pine/conversation.
	await p.store.submit(tab, mockMsg([{ tools: [readFeed("from outside")] }, { text: "done" }], "read again "));
	await p.until(() => p.answers().length === 1 && !tab.busy, "the turn to finish");
	await p.until(() => p.store.isTainted(tab), "the tab to show outside content");

	const res = await p.call("POST", "/agents/main/untaint", { session: tab.session });
	assert.equal(res.untainted, true);
	await p.until(() => !p.store.isTainted(tab), "the taint mark to clear after an external untaint event");
});
