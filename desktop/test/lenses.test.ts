// Sidebar lens grouping defaults, automations ownership/errors/woke targets, and Work lens sections (src/lenses.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { BoardBrief, GoalInfo, Route, Schedule, SourceInfo, SwarmInfo } from "../src/api.ts";
import { automationSections, defaultGroupBy, EVERY, folderView, groupByOf, groupByOptions, ownersOf, sourceFailing, viewKey, viewKeyAgent, viewKeyLens, wokeTargets, workActive, workNeeds, workSections, workStanding } from "../src/lenses.ts";

const makeSource = (over: Partial<SourceInfo> = {}): SourceInfo => ({
	name: "s1",
	scope: "global",
	type: "http",
	trust: "untrusted",
	running: true,
	subscribers: [],
	topic: "source/s1",
	events: 0,
	...over,
});

const makeSchedule = (over: Partial<Schedule> = {}): Schedule => ({
	name: "t1",
	scope: "ops",
	when: "every 1h",
	topic: "timer/t1@ops",
	...over,
});

const makeRoute = (over: Partial<Route> = {}): Route => ({
	name: "r1",
	on: ["source/#"],
	...over,
});

const makeBoard = (over: Partial<BoardBrief> = {}): BoardBrief => ({
	id: 1,
	scope: "local",
	agent: "dev",
	session: "main",
	name: "",
	counts: { open: 1, taken: 0, done: 0, failed: 0, blocked: 0, notes: 0 },
	...over,
});

const makeGoal = (over: Partial<GoalInfo> = {}): GoalInfo => ({
	agent: "dev",
	session: "main",
	objective: "Ship feature",
	status: "active",
	round: 1,
	until: 5,
	note: "",
	...over,
});

const makeSwarm = (over: Partial<SwarmInfo> = {}): SwarmInfo => ({
	agent: "ops",
	session: "s1",
	objective: "Audit repos",
	status: "active",
	round: 1,
	until: 4,
	note: "",
	...over,
});

test("Agents lens defaults to Agent for all or several agents, and Folder for one agent alone", () => {
	assert.equal(defaultGroupBy("all", []), "agent");
	assert.equal(defaultGroupBy("all", ["main", "dev"]), "agent");
	assert.equal(defaultGroupBy("all", ["dev"]), "folder");

	assert.equal(groupByOf("all", [], undefined), "agent");
	assert.equal(groupByOf("all", ["dev"], undefined), "folder");
	assert.equal(groupByOf("all", ["dev"], "agent"), "agent");
	assert.equal(groupByOf("all", ["dev"], "time"), "time");

	assert.deepEqual(
		groupByOptions("all", []).map((o) => o.value),
		["agent", "folder", "time", "none"],
	);
	assert.deepEqual(
		groupByOptions("all", ["dev"]).map((o) => o.value),
		["folder", "agent", "time", "none"],
	);
});

test("Automations and Work lenses default to Kind and drop Agent for one agent alone", () => {
	for (const lens of ["automations", "work"] as const) {
		assert.equal(defaultGroupBy(lens, []), "kind");
		assert.equal(defaultGroupBy(lens, ["dev"]), "kind");
		assert.equal(groupByOf(lens, ["dev"], "agent"), "kind");
		assert.deepEqual(
			groupByOptions(lens, ["dev"]).map((o) => o.value),
			["kind", "none"],
		);
		assert.deepEqual(
			groupByOptions(lens, []).map((o) => o.value),
			["kind", "agent", "none"],
		);
	}
});

test("viewKey separates All agents from each single agent", () => {
	assert.equal(viewKey("all", []), "all");
	assert.equal(viewKey("all", ["main", "dev"]), "all");
	assert.equal(viewKey("all", ["dev"]), "all:dev");
	assert.equal(viewKey("work", ["dev"]), "work:dev");
	assert.equal(viewKey("automations", ["dev"]), "automations:dev");

	assert.equal(viewKeyLens("all"), "all");
	assert.equal(viewKeyLens("all:dev"), "all");
	assert.equal(viewKeyLens("work:dev"), "work");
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

test("sourceFailing separates real start/poll errors from disabled sources", () => {
	assert.equal(sourceFailing(makeSource({ error: "disabled", running: false })), false);
	assert.equal(sourceFailing(makeSource({ error: "connect ECONNREFUSED", running: false })), true);
	assert.equal(sourceFailing(makeSource({ running: true, status: "failing since 10:00 (3 tries): timeout" })), true);
	assert.equal(sourceFailing(makeSource({ running: true, status: "watching /tmp" })), false);
});

test("ownersOf attributes routes by of, wake target, and run sandbox agent before falling back to main", () => {
	assert.deepEqual(ownersOf({ kind: "route", route: makeRoute({ agent: "dev" }) }, "main"), ["dev"]);
	assert.deepEqual(ownersOf({ kind: "route", route: makeRoute({ run: { command: "echo hi", agent: "ops" } }) }, "main"), ["ops"]);
	assert.deepEqual(ownersOf({ kind: "route", route: makeRoute({ of: "ops", agent: "dev" }) }, "main"), ["ops", "dev"]);
	assert.deepEqual(ownersOf({ kind: "route", route: makeRoute({ set: { k: 1 } }) }, "main"), ["main"]);

	const sections = automationSections("agent", { sources: [makeSource({ name: "disabled-one", error: "disabled", running: false }), makeSource({ name: "poll-fail", status: "failing since 10:00: 500" })], schedules: [], routes: [makeRoute({ name: "wake-dev", agent: "dev" })] }, { scope: ["dev"], order: ["dev"], filters: [], main: "main" });
	assert.deepEqual(
		sections.map((s) => [s.agent, s.items.map((i) => (i.kind === "source" ? i.source.name : i.kind === "route" ? i.route.name : i.schedule.name))]),
		[
			[EVERY, ["disabled-one", "poll-fail"]],
			["dev", ["wake-dev"]],
		],
	);

	const errorsOnly = automationSections("kind", { sources: [makeSource({ name: "disabled-one", error: "disabled", running: false }), makeSource({ name: "poll-fail", status: "failing since 10:00: 500" })], schedules: [], routes: [] }, { scope: [], order: ["main", "dev"], filters: ["errors"], main: "main" });
	assert.deepEqual(errorsOnly[0]?.items.map((i) => (i.kind === "source" ? i.source.name : "")), ["poll-fail"]);
});

test("wokeTargets expands all-agents source subscribers and skips synthetic new-conversation targets", () => {
	const targets = wokeTargets(
		{
			sources: [
				makeSource({ name: "global-sub", subscribers: [EVERY, "dev (a fresh conversation each time)", "ops/alerts"] }),
			],
			schedules: [
				makeSchedule({ name: "fresh-sched", scope: "dev", session: "new" }),
				makeSchedule({ name: "fixed-sched", scope: "ops", session: "daily" }),
			],
			routes: [
				makeRoute({ name: "fresh-route", agent: "dev", session: "new" }),
				makeRoute({ name: "fixed-route", agent: "dev", session: "work" }),
			],
		},
		["main", "dev", "ops"],
	);
	assert.deepEqual(targets, [
		{ agent: "main", session: "main" },
		{ agent: "dev", session: "main" },
		{ agent: "ops", session: "main" },
		{ agent: "ops", session: "alerts" },
		{ agent: "ops", session: "daily" },
		{ agent: "dev", session: "work" },
	]);
});

test("Work lens classifies standing, active/needs filters, and groups by kind, agent, or none", () => {
	const lists = {
		boards: [
			makeBoard({ id: 1, scope: "global", name: "Shared", counts: { open: 0, taken: 0, done: 2, failed: 0, blocked: 0, notes: 0 } }),
			makeBoard({ id: 2, scope: "local", agent: "dev", session: "s1", counts: { open: 1, taken: 1, done: 0, failed: 0, blocked: 1, notes: 0 } }),
		],
		todos: [
			{ agent: "dev", session: "s1", items: [{ text: "Step 1", status: "done" as const }, { text: "Step 2", status: "in_progress" as const }] },
			{ agent: "ops", session: "main", items: [{ text: "Done", status: "done" as const }] },
		],
		goals: [
			makeGoal({ agent: "dev", session: "g1", status: "blocked" }),
			makeGoal({ agent: "ops", session: "g2", status: "met" }),
		],
		swarms: [
			makeSwarm({ agent: "ops", session: "sw1", status: "limit" }),
			makeSwarm({ agent: "ops", session: "sw2", status: "done" }),
		],
	};

	assert.equal(workStanding({ kind: "board", board: lists.boards[0] }), undefined);
	assert.equal(workStanding({ kind: "board", board: lists.boards[1] }), "waits");
	assert.equal(workStanding({ kind: "todos", todos: lists.todos[0] }), "working");
	assert.equal(workStanding({ kind: "todos", todos: lists.todos[1] }), undefined);
	assert.equal(workStanding({ kind: "goal", goal: lists.goals[0] }), "waits");
	assert.equal(workStanding({ kind: "swarm", swarm: lists.swarms[0] }), "failed");

	assert.equal(workActive({ kind: "board", board: lists.boards[0] }), false);
	assert.equal(workActive({ kind: "board", board: lists.boards[1] }), true);
	assert.equal(workNeeds({ kind: "board", board: lists.boards[1] }), true);
	assert.equal(workNeeds({ kind: "swarm", swarm: lists.swarms[0] }), true);
	assert.equal(workNeeds({ kind: "todos", todos: lists.todos[0] }), false);

	const byKind = workSections("kind", lists, { scope: [], order: ["main", "dev", "ops"], filters: [] });
	assert.deepEqual(byKind.map((s) => [s.kind, s.items.length]), [["board", 2], ["todos", 2], ["goal", 2], ["swarm", 2]]);

	const byAgent = workSections("agent", lists, { scope: [], order: ["dev", "ops"], filters: ["active"] });
	assert.deepEqual(byAgent.map((s) => [s.agent, s.items.length]), [["dev", 3], ["ops", 1]]);

	// Global boards stay visible under single-agent scope.
	const scoped = workSections("none", lists, { scope: ["dev"], order: ["dev"], filters: [] });
	assert.equal(scoped[0]?.items.length, 4);

	const needsOnly = workSections("none", lists, { scope: [], order: ["dev", "ops"], filters: ["needs"] });
	assert.equal(needsOnly[0]?.items.length, 3);
});
