// The Files tab: pine's home, read-only, as the page asks for it (`GET /home/tree`, `/home/file`) without a window.
import assert from "node:assert/strict";
import { test } from "node:test";
import { openPage } from "../support/page.ts";

test("Files opens one tab on pine's home, whose folders and files the page reads", async (t) => {
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	// The icon rail's Files, the palette's command.
	await p.store.command("files");
	const tab = p.tab();
	assert.equal(tab.kind, "files");
	await p.store.command("files");
	assert.equal(p.store.active, tab);
	assert.equal(p.store.tabs.filter((x) => x.kind === "files").length, 1);
	// What the tree and the file view ask for.
	const top = (await p.call("GET", "/home/tree?path=")) as { entries: Array<{ name: string; secret?: true }> };
	assert.ok(top.entries.some((e) => e.name === "pine.json"));
	assert.ok(typeof ((await p.call("GET", "/home/file?path=pine.json")) as { text?: string }).text === "string");
});

test("the status bar says which sources fail, which schedule comes next and how many runs wait for a model", async (t) => {
	const p = await openPage({
		pine: {
			sources: {
				drop: { type: "folder", dir: "./drop", start: "always" },
				gone: { type: "folder", dir: "./no-such-folder", start: "always" },
				off: { type: "folder", dir: "./drop", enabled: false },
			},
		},
		files: { "drop/keep.txt": "x" },
		agents: { main: {} },
	});
	t.after(() => p.close());
	await p.call("POST", "/schedules", { name: "morning-digest", task: "Summarise the night", every: "2h", agent: "main" });
	// What the bar reads every few seconds, read now.
	await p.store.refreshFoot();
	const foot = p.store.foot!;
	assert.equal(foot.sources, 3);
	assert.deepEqual(foot.failing, ["gone"], "a source that could not start fails; one switched off does not");
	assert.equal(foot.next?.name, "morning-digest");
	assert.ok(foot.next!.at > Date.now());
	assert.equal(foot.queued, 0);
});
