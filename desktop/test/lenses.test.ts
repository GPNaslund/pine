// Sidebar lens grouping defaults and option ordering (src/lenses.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultGroupBy, folderView, groupByOf, groupByOptions, viewKey, viewKeyAgent, viewKeyLens } from "../src/lenses.ts";

test("Agents lens defaults to Agent for all or several agents, and Folder for one agent alone", () => {
	assert.equal(defaultGroupBy("all", []), "agent");
	assert.equal(defaultGroupBy("all", ["main", "dev"]), "agent");
	assert.equal(defaultGroupBy("all", ["dev"]), "folder");

	assert.equal(groupByOf("all", [], undefined), "agent");
	assert.equal(groupByOf("all", ["dev"], undefined), "folder");
	assert.equal(groupByOf("all", ["dev"], "agent"), "agent");
	assert.equal(groupByOf("all", ["dev"], "time"), "time");

	assert.deepEqual(groupByOptions("all", []), [
		{ value: "agent", label: "Agent" },
		{ value: "folder", label: "Folder" },
		{ value: "time", label: "Time" },
		{ value: "none", label: "None" },
	]);
	assert.deepEqual(groupByOptions("all", ["dev"]), [
		{ value: "folder", label: "Folder" },
		{ value: "agent", label: "Groups" },
		{ value: "time", label: "Time" },
		{ value: "none", label: "None" },
	]);
});

test("Automations lens defaults to Kind and drops Agent for one agent alone", () => {
	assert.equal(defaultGroupBy("automations", []), "kind");
	assert.equal(defaultGroupBy("automations", ["dev"]), "kind");
	assert.equal(groupByOf("automations", ["dev"], "agent"), "kind");
	assert.deepEqual(groupByOptions("automations", ["dev"]), [
		{ value: "kind", label: "Kind" },
		{ value: "none", label: "None" },
	]);
});

test("viewKey separates All agents from each single agent", () => {
	assert.equal(viewKey("all", []), "all");
	assert.equal(viewKey("all", ["main", "dev"]), "all");
	assert.equal(viewKey("all", ["dev"]), "all:dev");
	assert.equal(viewKey("automations", ["dev"]), "automations:dev");

	assert.equal(viewKeyLens("all"), "all");
	assert.equal(viewKeyLens("all:dev"), "all");
	assert.equal(viewKeyLens("automations:dev"), "automations");
	assert.equal(viewKeyLens("bad:dev"), undefined);
	assert.equal(viewKeyLens("all:"), undefined);

	assert.equal(viewKeyAgent("all"), undefined);
	assert.equal(viewKeyAgent("all:dev"), "dev");
	assert.equal(viewKeyAgent("bad:dev"), undefined);
});

test("folderView lists worktree conversations directly under their parent repository folder", () => {
	const repo = "/Users/me/dev/pine";
	const entries = [
		{ agent: "dev", c: { session: "s1", tasks: 2, last: 200, pinned: false, open: false, folder: repo } },
		{
			agent: "dev",
			c: {
				session: "s2",
				tasks: 0,
				last: 300,
				pinned: false,
				open: true,
				folder: `${repo}/.pine/worktrees/s2`,
				worktree: { branch: "pine/s2", base: "main", path: `${repo}/.pine/worktrees/s2`, repo },
			},
		},
		{ agent: "dev", c: { session: "main", tasks: 1, last: 100, pinned: false, open: false } },
	];
	const view = folderView(entries, { filters: [], standing: () => undefined, pins: new Set() });
	assert.equal(view.projects.length, 1);
	assert.equal(view.projects[0].folder, repo);
	assert.deepEqual(view.projects[0].entries.map((e) => e.c.session), ["s2", "s1"]);
	assert.equal(view.projects[0].count, 2);
	assert.deepEqual(view.loose.map((e) => e.c.session), ["main"]);
});
