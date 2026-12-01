import assert from "node:assert/strict";
import { test } from "node:test";
import type { Conversation } from "../src/api.ts";
import { inScope, automationSections, routeAgents, scheduleAgents, sourceAgents, agentGroups, agentOrder, dayOf, DEFAULT_LENS, defaultGroupBy, groupByIn, groupings, groupLabel, type Entry, GROUPINGS, isGroupedLens, isLens, LENS_LABEL, LENSES, projects, sections, threaded, timeline, woken, worktreeGroups } from "../src/lenses.ts";

const HOUR = 3_600_000;
const NOW = new Date(2026, 10, 30, 15, 0, 0).getTime();

const said = (agent: string, session: string, hoursAgo: number, more: Partial<Conversation> = {}): Entry => ({ agent, c: { session, tasks: 2, last: NOW - hoursAgo * HOUR, pinned: false, open: false, ...more } });
const tree = (name: string, repo: string) => ({ branch: `pine/${name}`, base: "main", path: `${repo}/.pine/worktrees/${name}`, repo });
const keys = (entries: Entry[]) => entries.map((e) => `${e.agent}:${e.c.session}`);

test("a lens is one of the three names and nothing else; the Agents lens is gone into Conversations, the default", () => {
	assert.deepEqual(LENSES, ["all", "projects", "automations"]);
	assert.equal(LENS_LABEL.all, "Conversations");
	assert.equal(DEFAULT_LENS, "all");
	assert.equal(isLens("projects"), true);
	assert.equal(isLens("agents"), false);
	assert.equal(isLens("worktrees"), false);
	assert.equal(isLens("Projects"), false);
	assert.equal(isLens(null), false);
	assert.equal(isLens(undefined), false);
});

test("the All lens puts what is pinned first, then each day's conversations of every agent, the newest first", () => {
	assert.equal(dayOf(NOW - HOUR, NOW), "today");
	assert.equal(dayOf(NOW - 20 * HOUR, NOW), "yesterday");
	assert.equal(dayOf(NOW - 4 * 24 * HOUR, NOW), "week");
	assert.equal(dayOf(NOW - 30 * 24 * HOUR, NOW), "earlier");
	const shown = timeline([said("main", "old", 300), said("scout", "kept", 50, { pinned: true }), said("main", "first", 1), said("scout", "second", 2), said("books", "evening", 20)], NOW);
	assert.deepEqual(keys(shown.pinned), ["scout:kept"]);
	assert.deepEqual(shown.days.map((d) => [d.day, keys(d.entries)]), [["today", ["main:first", "scout:second"]], ["yesterday", ["books:evening"]], ["earlier", ["main:old"]]]);
});

test("the Projects lens groups by folder across agents, a worktree under its repository, and leaves out what has no folder", () => {
	const list = projects([
		said("main", "main", 1),
		said("main", "notes", 9, { folder: "/dev/pine" }),
		said("scout", "proto", 3, { folder: "/dev/pine", worktree: tree("proto", "/dev/pine") }),
		said("books", "tax", 2, { folder: "/docs/finance" }),
	]);
	assert.deepEqual(list.map((p) => p.folder), ["/docs/finance", "/dev/pine"]);
	const pine = list[1];
	assert.equal(pine.count, 2);
	assert.deepEqual(keys(pine.entries), ["main:notes"]);
	assert.deepEqual(pine.worktrees.map((w) => [w.branch, keys(w.entries)]), [["pine/proto", ["scout:proto"]]]);
});

test("a worktree has one line, with every conversation that works in it", () => {
	const groups = worktreeGroups([said("main", "a", 5, { worktree: tree("x", "/r") }), said("scout", "b", 1, { worktree: tree("x", "/r") }), said("main", "c", 2, { worktree: tree("y", "/r") }), said("main", "plain", 0)]);
	assert.deepEqual(groups.map((g) => [g.branch, keys(g.entries)]), [["pine/x", ["scout:b", "main:a"]], ["pine/y", ["main:c"]]]);
});

test("the conversations automations wake are those they name in which something was said, the newest first", () => {
	const entries = [said("inbox", "main", 4), said("scout", "main", 1), said("scout", "other", 0), said("books", "main", 2, { tasks: 0 })];
	assert.deepEqual(keys(woken([{ agent: "inbox", session: "main" }, { agent: "scout", session: "main" }, { agent: "books", session: "main" }, { agent: "gone", session: "main" }], entries)), ["scout:main", "inbox:main"]);
});

const cut = (list: ReturnType<typeof sections>) => list.map((s) => [s.name, s.label, s.agent, keys(s.entries)]);

test("Conversations is grouped by agent, time or nothing, Projects by folder or agent, Automations by kind, agent or nothing", () => {
	assert.deepEqual(GROUPINGS, { all: ["agent", "time", "none"], projects: ["folder", "agent"], automations: ["kind", "agent", "none"] });
	assert.equal(isGroupedLens("all"), true);
	assert.equal(isGroupedLens("projects"), true);
	assert.equal(isGroupedLens("automations"), true);
	assert.equal(defaultGroupBy("automations", []), "kind");
	assert.deepEqual(groupings("automations", []), ["kind", "agent", "none"]);
	// Until one is picked: Conversations by agent for one agent and by time otherwise; Projects by folder.
	assert.equal(defaultGroupBy("all", ["scout"]), "agent");
	assert.equal(defaultGroupBy("all", []), "time");
	assert.equal(defaultGroupBy("all", ["scout", "books"]), "time");
	assert.equal(defaultGroupBy("projects", []), "folder");
	assert.equal(defaultGroupBy("projects", ["scout"]), "folder");
});

test("with one agent, Projects offers no Agent and draws a pick of it by folder; Conversations calls Agent Groups", () => {
	assert.deepEqual(groupings("projects", []), ["folder", "agent"]);
	assert.deepEqual(groupings("projects", ["scout", "books"]), ["folder", "agent"]);
	assert.deepEqual(groupings("projects", ["scout"]), ["folder"]);
	assert.deepEqual(groupings("all", ["scout"]), ["agent", "time", "none"]);
	// A pick the scope does not offer is drawn as the default, and comes back with a wider scope.
	assert.equal(groupByIn("projects", "agent", ["scout"]), "folder");
	assert.equal(groupByIn("projects", "agent", []), "agent");
	assert.equal(groupByIn("all", undefined, ["scout"]), "agent");
	assert.equal(groupByIn("all", "none", ["scout"]), "none");
	// The same way underneath, named for what it shows.
	assert.equal(groupLabel("all", "agent", ["scout"]), "Groups");
	assert.equal(groupLabel("all", "agent", []), "Agent");
	assert.equal(groupLabel("all", "agent", ["scout", "books"]), "Agent");
	assert.equal(groupLabel("projects", "agent", []), "Agent");
	assert.equal(groupLabel("all", "time", ["scout"]), "Time");
});

const conv = (session: string, hoursAgo: number, more: Partial<Conversation> = {}): Conversation => ({ session, tasks: 2, last: NOW - hoursAgo * HOUR, pinned: false, open: false, ...more });

test("a branch comes right under the conversation it was made from, the newest branch first", () => {
	const rows = [conv("a", 5), conv("b", 1), conv("a1", 3, { branch: { from: "a" } }), conv("a2", 2, { branch: { from: "a" } }), conv("a2x", 0, { branch: { from: "a2" } })];
	assert.deepEqual(threaded(rows).map((r) => [r.c.session, r.depth]), [["a", 0], ["a2", 1], ["a2x", 2], ["a1", 1], ["b", 0]]);
});

test("an agent's conversations by its own groups: its main one with its branches on top, each group, then the rest", () => {
	const rows = [conv("main", 9), conv("side", 7, { branch: { from: "main" } }), conv("vat", 3, { group: "Taxes" }), conv("receipts", 1, { group: "Taxes" }), conv("payroll", 2), conv("kept", 20, { pinned: true }), conv("draft", 4, { group: "Gone" }), conv("in-main", 0, { group: "Taxes", branch: { from: "main" } })];
	const grouping = { order: "recent" as const, groups: [{ name: "Taxes", conversations: 2 }, { name: "Empty", conversations: 0 }] };
	const { head, groups, rest } = agentGroups(rows, grouping, (s) => s);
	// A branch of the main conversation stays with it, even where it names a group.
	assert.deepEqual(head.map((r) => [r.c.session, r.depth]), [["main", 0], ["in-main", 1], ["side", 1]]);
	// The group used last first; a group with nothing in it is kept: the owner made it.
	assert.deepEqual(groups.map((g) => [g.name, g.rows.map((c) => c.session)]), [["Taxes", ["receipts", "vat"]], ["Empty", []]]);
	// What is pinned first, then the newest; a group the agent no longer has puts nothing in it.
	assert.deepEqual(rest.map((r) => r.c.session), ["kept", "payroll", "draft"]);
	// Sorted by name, the groups and the rows are by name too.
	const byName = agentGroups(rows, { ...grouping, order: "name" }, (s) => s);
	assert.deepEqual(byName.groups.map((g) => g.name), ["Empty", "Taxes"]);
	assert.deepEqual(byName.groups[1].rows.map((c) => c.session), ["receipts", "vat"]);
	assert.deepEqual(byName.rest.map((r) => r.c.session), ["kept", "draft", "payroll"]);
});

test("grouped by time, the sections are the timeline's: Pinned, then each day, and no empty one", () => {
	const entries = [said("main", "old", 300), said("scout", "kept", 50, { pinned: true }), said("main", "first", 1), said("scout", "second", 2)];
	assert.deepEqual(cut(sections(entries, "time", NOW)), [
		["pinned", "Pinned", undefined, ["scout:kept"]],
		["today", "Today", undefined, ["main:first", "scout:second"]],
		["earlier", "Earlier", undefined, ["main:old"]],
	]);
	const { pinned, days } = timeline(entries, NOW);
	assert.deepEqual(sections(entries, "time", NOW).map((s) => keys(s.entries)), [keys(pinned), ...days.map((d) => keys(d.entries))]);
});

test("grouped by agent, a section for each agent with conversations, main first then by name, or in the scope's order", () => {
	const entries = [said("scout", "a", 3), said("books", "b", 1), said("main", "c", 5), said("scout", "d", 0, { pinned: true }), said("main", "e", 2)];
	assert.deepEqual(cut(sections(entries, "agent", NOW)), [
		["agent:main", "main", "main", ["main:e", "main:c"]],
		["agent:books", "books", "books", ["books:b"]],
		["agent:scout", "scout", "scout", ["scout:d", "scout:a"]],
	]);
	// The scope's order where one is set; an agent of the scope without a conversation has no section.
	assert.deepEqual(sections(entries, "agent", NOW, ["scout", "idle", "main"]).map((s) => s.name), ["agent:scout", "agent:main", "agent:books"]);
	assert.deepEqual(agentOrder(["zed", "alpha", "main"]), ["main", "alpha", "zed"]);
	assert.deepEqual(sections([], "agent", NOW), []);
});

test("grouped by nothing, one unnamed list, the newest first, with what is pinned in its place by time", () => {
	const entries = [said("main", "old", 300), said("scout", "kept", 50, { pinned: true }), said("main", "first", 1)];
	assert.deepEqual(cut(sections(entries, "none", NOW)), [["all", undefined, undefined, ["main:first", "scout:kept", "main:old"]]]);
	assert.deepEqual(sections([], "none", NOW), []);
});

test("an automation is under the agents it is for: a source's subscribers, a schedule's agent, a route's own agent, else every agent or the main one", () => {
	assert.deepEqual(sourceAgents({ scope: "global", subscribers: ["scout/news", "books", "scout"] }), ["scout", "books"]);
	assert.equal(sourceAgents({ scope: "scout", subscribers: ["all agents"] }), "all");
	assert.deepEqual(sourceAgents({ scope: "scout", subscribers: [] }), ["scout"]);
	assert.equal(sourceAgents({ scope: "global", subscribers: [] }), "all");
	assert.equal(scheduleAgents({ scope: "global" }), "all");
	assert.deepEqual(scheduleAgents({ scope: "books" }), ["books"]);
	assert.deepEqual(routeAgents({ of: "scout" }, "main"), ["scout"]);
	assert.deepEqual(routeAgents({}, "main"), ["main"]);
});

test("the Automations lens by kind, by agent (All agents first, an item under each agent it is for) or in one list", () => {
	const items = [
		{ kind: "route" as const, name: "door", agents: ["main"] },
		{ kind: "source" as const, name: "news", agents: ["scout", "books"] },
		{ kind: "schedule" as const, name: "morning", agents: "all" as const },
		{ kind: "source" as const, name: "inbox", agents: "all" as const },
		{ kind: "schedule" as const, name: "taxes", agents: ["books"] },
	];
	const cut = (by: Parameters<typeof automationSections>[1]) => automationSections(items, by).map((x) => [x.name, x.label, x.items.map((i) => i.name)]);
	assert.deepEqual(cut("kind"), [["sources", "Sources", ["news", "inbox"]], ["schedules", "Schedules", ["morning", "taxes"]], ["routes", "Routes", ["door"]]]);
	assert.deepEqual(cut("agent"), [["every", "All agents", ["inbox", "morning"]], ["agent:main", "main", ["door"]], ["agent:books", "books", ["news", "taxes"]], ["agent:scout", "scout", ["news"]]]);
	assert.deepEqual(cut("none"), [["all", undefined, ["news", "inbox", "morning", "taxes", "door"]]]);
	assert.equal(automationSections(items, "agent")[0].every, true);
	assert.deepEqual(automationSections([], "none"), []);
	assert.deepEqual(automationSections(items.filter((i) => i.kind === "route"), "kind").map((x) => x.name), ["routes"]);
});

test("an automation is in a scope when it is for an agent picked, or for every agent; by agent only the agents picked have a section, in their order", () => {
	assert.equal(inScope({ agents: ["scout"] }, []), true);
	assert.equal(inScope({ agents: ["scout"] }, ["books"]), false);
	assert.equal(inScope({ agents: ["scout", "books"] }, ["books"]), true);
	assert.equal(inScope({ agents: "all" }, ["books"]), true);
	const items = [{ kind: "source" as const, name: "news", agents: ["scout", "books"] }, { kind: "schedule" as const, name: "tidy", agents: "all" as const }];
	assert.deepEqual(automationSections(items, "agent", ["scout"]).map((x) => [x.name, x.items.map((i) => i.name)]), [["every", ["tidy"]], ["agent:scout", ["news"]]]);
	assert.deepEqual(automationSections(items, "agent", ["scout", "books"]).map((x) => x.name), ["every", "agent:scout", "agent:books"]);
	assert.deepEqual(groupings("automations", ["scout"]), ["kind", "none"]);
});
