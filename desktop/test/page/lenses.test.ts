// Sidebar lenses tested through the real store on a real pine daemon (test/support/page.ts).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { sandboxAvailable } from "../../../src/security.ts";
import { automationSections, inScope, groupings, groupLabel, projectKey, projects, scheduleAgents, worktreeKey } from "../../src/lenses.ts";
import { mockMsg } from "../../../test/support/harness.ts";
import { openPage, type Page } from "../support/page.ts";

const SCOUT = { agent: { description: "Looks things up on the web" } };
// pine makes a worktree with git in its sandbox, so without one (Windows) none is made.
const worktrees = { skip: !sandboxAvailable() && "a worktree needs pine's sandbox, and this computer has none" };

test("switching lenses, pinning projects/worktrees, and revealing a project update store and window layout", async (t) => {
	const p = await openPage({ agents: { main: {}, scout: SCOUT } });
	t.after(() => p.close());

	assert.equal(p.store.lens, "all", "Conversations is the default");
	p.store.setLens("automations");
	assert.equal(p.store.lens, "automations");
	assert.equal(localStorage.getItem("pine.lens"), "automations");

	const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pine-lens-proj-")));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

	p.store.toggleLensPin(projectKey(dir));
	assert.ok(p.store.lensPins.has(projectKey(dir)));
	assert.deepEqual(JSON.parse(localStorage.getItem("pine.lensPins") ?? "[]"), [projectKey(dir)]);

	p.store.toggleFold(projectKey(dir));
	assert.ok(p.store.folded.has(projectKey(dir)));
	p.store.pickScope("projects", "scout");
	(p.store.clearFilters("projects"), p.store.setFilter("projects", "pinned", true));
	p.store.sidebar = false;

	p.store.showProject(dir);
	assert.equal(p.store.sidebar, true);
	assert.equal(p.store.lens, "projects");
	assert.deepEqual(p.store.lensFilters.projects.agents, []);
	assert.deepEqual(p.store.lensFilters.projects.filters, []);
	assert.equal(p.store.folded.has(projectKey(dir)), false);
	assert.equal(p.store.consumeProjectReveal(), dir);
	assert.equal(p.store.consumeProjectReveal(), undefined);

	p.store.toggleLensPin(projectKey(dir));
	assert.equal(p.store.lensPins.has(projectKey(dir)), false);
	assert.deepEqual(JSON.parse(localStorage.getItem("pine.lensPins") ?? "[]"), []);
});

test("allEntries aggregates across agents and projects() groups folders and named worktrees", worktrees, async (t) => {
	const p = await openPage({ agents: { main: {}, scout: SCOUT } });
	t.after(() => p.close());

	const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pine-lens-repo-")));
	t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
	fs.writeFileSync(path.join(repo, "README.md"), "# repo\n");
	const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@pine.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: repo, stdio: "ignore" });
	git("init", "-b", "main");
	git("add", ".");
	git("commit", "-m", "init");

	await p.store.openFolder(repo, "scout");
	const tab = p.tab();
	await p.store.submit(tab, "hello in repo");
	await p.until(() => p.answers(tab).length === 1 && !tab.busy, "answer in repo");

	await p.store.openFolder(repo, "main", "dark-mode");
	const wtTab = p.tab();
	await p.store.submit(wtTab, "hello in worktree");
	await p.until(() => p.answers(wtTab).length === 1 && !wtTab.busy, "answer in worktree");

	await p.store.refreshConversations();
	const entries = p.store.allEntries();
	assert.ok(entries.some((e) => e.agent === "scout" && e.c.session === tab.session));
	assert.ok(entries.some((e) => e.agent === "main" && e.c.session === wtTab.session));

	const grouped = projects(entries);
	const proj = grouped.find((g) => g.folder === repo);
	assert.ok(proj, `expected project for ${repo}`);
	assert.equal(proj.entries.length, 1);
	assert.equal(proj.worktrees.length, 1);
	assert.equal(proj.worktrees[0].branch, "pine/dark-mode");

	// Pinning the worktree persists its key cleanly.
	const wtKey = worktreeKey(proj.worktrees[0].path);
	p.store.toggleLensPin(wtKey);
	assert.ok(p.store.lensPins.has(wtKey));
});

test("renaming or removing an agent updates lens agent filters", async (t) => {
	const p = await openPage({ agents: { main: {}, scout: SCOUT } });
	t.after(() => p.close());

	p.store.updateAllFilter({ agents: ["main", "scout"] });
	p.store.updateProjectsFilter({ agents: ["scout"] });
	assert.equal(await p.store.renameAgent("scout", "finder"), true);
	assert.deepEqual(p.store.lensFilters.all.agents, ["main", "finder"]);
	assert.deepEqual(p.store.lensFilters.projects.agents, ["finder"]);

	// Removed, it leaves every scope it was in; the others stay.
	const removed = p.store.removeAgent("finder");
	await p.until(() => p.store.picker && !p.store.picker.loading, "the question before removing");
	p.store.picker!.done("erase");
	assert.equal(await removed, true);
	assert.deepEqual(p.store.lensFilters.all.agents, ["main"]);
	assert.deepEqual(p.store.lensFilters.projects.agents, []);

});

test("a lens's scope: a pick shows one agent, a tick (the plus or minus, or a click with ⌘) adds or takes one away, All agents clears it", async (t) => {
	const p = await openPage({ agents: { main: {}, scout: SCOUT, books: {} } });
	t.after(() => p.close());
	const agentsListed = () => [...new Set(p.store.scopedEntries("all").map((e) => e.agent))].sort();
	for (const id of ["main", "scout", "books"]) {
		await p.store.newConversation(id);
		const tab = p.tab();
		await p.store.submit(tab, `hello ${id}`);
		await p.until(() => p.answers(tab).length === 1 && !tab.busy, `answer from ${id}`);
	}
	await p.store.refreshConversations();
	assert.deepEqual(agentsListed(), ["books", "main", "scout"]);

	// A plain click on a row: that agent alone, the chip already pressed kept.
	(p.store.clearFilters("all"), p.store.setFilter("all", "working", true));
	p.store.pickScope("all", "scout");
	assert.deepEqual(p.store.lensFilters.all, { agents: ["scout"], filters: ["working"] });
	p.store.clearFilters("all");
	assert.equal(p.store.soleScope("all"), "scout");
	assert.deepEqual(agentsListed(), ["scout"]);

	// A tick (on the box, or the row with ⌘ or Ctrl: the picker calls the same method) adds an agent; another takes it away.
	p.store.toggleScope("all", "books");
	assert.deepEqual(p.store.lensFilters.all.agents, ["scout", "books"]);
	assert.equal(p.store.soleScope("all"), undefined);
	assert.deepEqual(agentsListed(), ["books", "scout"]);
	p.store.toggleScope("all", "scout");
	assert.deepEqual(p.store.lensFilters.all.agents, ["books"]);

	// A plain click after ticks picks that one alone again.
	p.store.toggleScope("all", "main");
	p.store.pickScope("all", "main");
	assert.deepEqual(p.store.lensFilters.all.agents, ["main"]);

	// All agents clears the scope, and every agent's conversations are listed.
	p.store.pickScope("all", undefined);
	assert.deepEqual(p.store.lensFilters.all.agents, []);
	assert.deepEqual(agentsListed(), ["books", "main", "scout"]);

	// The Projects lens has a scope of its own: ticking there leaves the All lens's alone.
	p.store.toggleScope("projects", "main");
	p.store.toggleScope("projects", "scout");
	assert.deepEqual(p.store.lensFilters.projects.agents, ["main", "scout"]);
	assert.deepEqual(p.store.lensFilters.all.agents, []);
	assert.deepEqual([...new Set(p.store.scopedEntries("projects").map((e) => e.agent))].sort(), ["main", "scout"]);
	p.store.pickScope("projects", undefined);
	assert.deepEqual(p.store.lensFilters.projects.agents, []);
});

test("a lens kept by an older app that is gone (Agents) opens as Conversations", async (t) => {
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	localStorage.setItem("pine.lens", "agents");
	const again = await p.reload();
	t.after(() => again.close());
	assert.equal(again.store.lens, "all");
});

/** Three agents, each with a conversation in which something was said. */
async function talked(p: Page, ids: string[]): Promise<void> {
	for (const id of ids) {
		await p.store.newConversation(id);
		const tab = p.tab();
		await p.store.submit(tab, `hello ${id}`);
		await p.until(() => p.answers(tab).length === 1 && !tab.busy, `answer from ${id}`);
	}
	await p.store.refreshConversations();
}

test("the Conversations lens is grouped by agent for one agent and by time for several, until the owner picks a way, which then stays", async (t) => {
	const p = await openPage({ agents: { main: {}, scout: SCOUT, books: {} } });
	t.after(() => p.close());
	await talked(p, ["books", "main", "scout"]);
	// Every agent: by time; nothing was picked.
	assert.equal(p.store.groupByOf(), "time");
	assert.equal(p.store.lensFilters.all.groupBy, undefined);
	// One agent: by agent, which is that agent's own groups under no heading, and the rows need no avatar.
	p.store.pickScope("all", "scout");
	assert.equal(p.store.groupByOf(), "agent");
	assert.deepEqual(p.store.groupsAgents(), ["scout"]);
	assert.equal(p.store.rowsNameAgent("all"), false);
	// Several: by time again, and the rows say whose they are.
	p.store.toggleScope("all", "books");
	assert.equal(p.store.groupByOf(), "time");
	assert.equal(p.store.rowsNameAgent("all"), true);
	// Picked, a way stays whatever the scope becomes.
	p.store.setGroupBy("all", "none");
	p.store.pickScope("all", "main");
	assert.equal(p.store.groupByOf(), "none");
	p.store.pickScope("all", undefined);
	assert.equal(p.store.groupByOf(), "none");
	p.store.setGroupBy("all", "time");
	p.store.pickScope("all", "main");
	assert.equal(p.store.groupByOf(), "time", "time picked by the owner stays for one agent too");
	// A way the lens does not offer is not taken.
	p.store.setGroupBy("all", "groups" as never);
	assert.equal(p.store.groupByOf(), "time");
});

test("by agent with several agents, a section for each in the scope's order (else main first, then by name), each with its own groups", async (t) => {
	const p = await openPage({ agents: { main: {}, scout: SCOUT, books: {} } });
	t.after(() => p.close());
	await talked(p, ["books", "main", "scout"]);
	const said = p.store.allEntries().find((e) => e.agent === "books" && e.c.session !== "main")!;
	await p.store.moveToGroup("books", said.c.session, "Taxes");
	await p.store.refreshConversations("books");
	p.store.setGroupBy("all", "agent");
	assert.deepEqual(p.store.groupsAgents(), ["main", "books", "scout"]);
	assert.equal(p.store.rowsNameAgent("all"), false, "the section names the agent");
	// Its section holds what the Agents lens held: the main conversation, then the group, the conversation in it.
	assert.deepEqual(p.store.groups.get("books")?.groups.map((g) => g.name), ["Taxes"]);
	assert.equal(p.store.agentRows("books").find((c) => c.session === said.c.session)?.group, "Taxes");
	assert.equal(p.store.agentRows("books")[0].session, "main");
	// Ticked agents: their sections in the order they were ticked, and no other.
	p.store.toggleScope("all", "scout");
	p.store.toggleScope("all", "books");
	assert.deepEqual(p.store.groupsAgents(), ["scout", "books"]);
	// A chip that leaves an agent with nothing leaves its section out.
	(p.store.clearFilters("all"), p.store.setFilter("all", "pinned", true));
	assert.deepEqual(p.store.groupsAgents(), []);
	assert.deepEqual(p.store.allSections().map((x) => x.name), []);
});

const ASKS = { agents: { main: {}, scout: { agent: { approve: ["bash"] } }, books: {} } };

test("the activity row lists who needs the owner, then who works, but the agent shown alone; picked, an agent shows its groups", async (t) => {
	const p = await openPage(ASKS);
	t.after(() => p.close());
	await talked(p, ["books"]);
	// Nobody is active: no row.
	assert.deepEqual(p.store.activeAgents("all"), []);
	// Books at work on a long answer, scout waiting for a yes.
	const books = p.tab();
	void p.store.submit(books, mockMsg([{ text: "counting the receipts ".repeat(40), chunkDelayMs: 60 }], "count "));
	await p.store.openTab("scout", "asks");
	const tab = p.tab();
	await p.store.submit(tab, mockMsg([{ tools: [{ name: "bash", args: { command: "echo asked" } }] }, { text: "done" }], "run it "));
	await p.until(() => p.store.standing("scout") === "waits" && p.store.standing("books") === "working", "scout to wait and books to work");
	// Who needs the owner first, in every lens; the agent a lens shows alone is left out.
	assert.deepEqual(p.store.activeAgents("all"), [{ id: "scout", standing: "waits" }, { id: "books", standing: "working" }]);
	p.store.pickScope("projects", "books");
	assert.deepEqual(p.store.activeAgents("projects").map((a) => a.id), ["scout"]);
	p.store.pickScope("automations", "scout");
	p.store.toggleScope("automations", "books");
	assert.deepEqual(p.store.activeAgents("automations").map((a) => a.id), ["scout", "books"], "several picked: all are listed");
	// A click on scout's avatar (or its row in the picker): scout alone, by its groups, and out of the row.
	p.store.pickScope("all", "scout");
	assert.equal(p.store.groupByOf("all"), "agent");
	assert.equal(groupLabel("all", p.store.groupByOf("all"), p.store.lensFilters.all.agents), "Groups");
	assert.deepEqual(p.store.groupsAgents(), ["scout"]);
	assert.deepEqual(p.store.activeAgents("all").map((a) => a.id), ["books"]);
	// +N opens the picker of the lens in front.
	p.store.showScopePicker(true);
	assert.equal(p.store.scopePicker, true);
	p.store.showScopePicker(false);
	// What waits is Unread, not Working.
	p.store.pickScope("all", undefined);
	p.store.setFilter("all", "unread", true);
	assert.ok(p.store.allShown().some((e) => `${e.agent}:${e.c.session}` === "scout:asks"));
	p.store.clearFilters("all");
	p.store.setFilter("all", "working", true);
	assert.ok(!p.store.allShown().some((e) => e.c.session === "asks"));
	// A click in the row opens the conversation that calls, and leaves the scope as it is.
	p.store.pickScope("all", undefined);
	p.store.goToActivity("scout");
	await p.until(() => p.tab()?.agent === "scout" && p.tab()?.session === "asks", "scout's asking conversation in front");
	assert.deepEqual(p.store.lensFilters.all.agents, []);
	// Answered and done: nobody waits or works any more; what is left is a new answer, which the row still lists.
	await p.store.decide(p.store.asking!, true);
	await p.until(() => !tab.busy && !books.busy && !p.store.activeAgents("all").some((a) => a.standing === "waits" || a.standing === "working"), "both runs to end");
	assert.ok(p.store.activeAgents("all").every((a) => a.standing === "unread" || a.standing === "failed"));
});

test("the Filter menu: several filters on at once, each counted; Unread or Working keep what either keeps, Pinned keeps of that what is pinned", async (t) => {
	const p = await openPage({ agents: { main: {}, scout: SCOUT } });
	t.after(() => p.close());
	await talked(p, ["main", "scout"]);
	const said = p.store.allEntries().find((e) => e.agent === "scout" && e.c.tasks > 0)!;
	await p.store.pin({ agent: "scout", session: said.c.session }, true);
	await p.until(() => p.store.allEntries().some((e) => e.agent === "scout" && e.c.pinned), "the pin to show");
	assert.deepEqual(p.store.lensFilters.all.filters, []);
	assert.equal(p.store.filtering("all"), false);
	assert.equal(p.store.filterCounts("all").pinned, 1);
	p.store.setFilter("all", "pinned", true);
	assert.deepEqual(p.store.allShown().map((e) => e.agent), ["scout"]);
	assert.equal(p.store.filtering("all"), true);
	// With Working too: of the pinned, what works; nothing does.
	p.store.setFilter("all", "working", true);
	assert.deepEqual(p.store.lensFilters.all.filters, ["working", "pinned"]);
	assert.deepEqual(p.store.allShown(), []);
	// A filter the lens does not offer is not taken; Clear filters turns them all off.
	p.store.setFilter("all", "errors", true);
	assert.deepEqual(p.store.lensFilters.all.filters, ["working", "pinned"]);
	p.store.clearFilters("all");
	assert.deepEqual(p.store.lensFilters.all.filters, []);
	assert.equal(p.store.allShown().length, p.store.allEntries().length);
	// Out of the scope, it is not counted; the Projects lens's filters are its own.
	p.store.pickScope("all", "main");
	assert.equal(p.store.filterCounts("all").pinned, 0);
	assert.deepEqual(p.store.lensFilters.projects.filters, []);
	// Automations: With errors, and nothing else.
	p.store.setFilter("automations", "errors", true);
	p.store.setFilter("automations", "pinned", true);
	assert.deepEqual(p.store.lensFilters.automations.filters, ["errors"]);
});

test("Projects by folder or by agent: a section of each agent's projects; with one agent no Agent, and a pick of it comes back with a wider scope", async (t) => {
	const p = await openPage({ agents: { main: {}, scout: SCOUT } });
	t.after(() => p.close());
	const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pine-lens-by-agent-")));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	for (const id of ["scout", "main"]) {
		await p.store.openFolder(dir, id);
		const tab = p.tab();
		await p.store.submit(tab, `hello ${id}`);
		await p.until(() => p.answers(tab).length === 1 && !tab.busy, `answer from ${id}`);
	}
	await p.store.refreshConversations();
	// By folder, the default: one project, both agents' conversations in it, each row with its agent's avatar.
	assert.equal(p.store.groupByOf("projects"), "folder");
	assert.deepEqual(p.store.projectSections().map((x) => [x.agent, x.projects.map((pr) => pr.folder)]), [[undefined, [dir]]]);
	assert.equal(p.store.rowsNameAgent("projects"), true);
	// By agent: a section for each, main first, each with the project as that agent has it; the rows need no avatar.
	p.store.setGroupBy("projects", "agent");
	assert.deepEqual(p.store.projectSections().map((x) => [x.agent, x.projects.map((pr) => [pr.folder, pr.count])]), [["main", [[dir, 1]]], ["scout", [[dir, 1]]]]);
	assert.equal(p.store.rowsNameAgent("projects"), false);
	// One agent: the menu has no Agent, the list is by folder, the pick is kept.
	p.store.pickScope("projects", "scout");
	assert.deepEqual(groupings("projects", p.store.lensFilters.projects.agents), ["folder"]);
	assert.equal(p.store.groupByOf("projects"), "folder");
	assert.equal(p.store.lensFilters.projects.groupBy, "agent");
	assert.deepEqual(p.store.projectSections().map((x) => x.agent), [undefined]);
	// Wider again, by agent again.
	p.store.toggleScope("projects", "main");
	assert.equal(p.store.groupByOf("projects"), "agent");
	assert.deepEqual(p.store.projectSections().map((x) => x.agent), ["scout", "main"]);
	// The Conversations lens's way is its own.
	assert.equal(p.store.groupByOf("all"), "time");
});

test("a section folds and opens by its label, for its lens alone and by name; every section is open at a start, and a conversation brought to the front opens the sections that hold it", async (t) => {
	const p = await openPage({ agents: { main: {}, scout: SCOUT } });
	t.after(() => p.close());
	const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pine-lens-fold-")));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	await p.store.openFolder(dir, "scout");
	const inFolder = p.tab();
	await p.store.submit(inFolder, "hello in a folder");
	await p.until(() => p.answers(inFolder).length === 1 && !inFolder.busy, "the answer in the folder");
	await p.store.newConversation("main");
	const other = p.tab();
	await p.store.submit(other, "hello elsewhere");
	await p.until(() => p.answers(other).length === 1 && !other.busy, "the other answer");
	await p.store.refreshConversations();

	// Open until folded; the same name in another lens is another section.
	assert.equal(p.store.sectionOpen("all", "agent:scout"), true);
	p.store.setSectionOpen("all", "agent:scout", false);
	assert.equal(p.store.sectionOpen("all", "agent:scout"), false);
	assert.equal(p.store.sectionOpen("projects", "agent:scout"), true);
	assert.equal(p.store.sectionOpen("automations", "agent:scout"), true);
	p.store.setSectionOpen("all", "agent:scout", true);
	assert.equal(p.store.sectionOpen("all", "agent:scout"), true);

	// Projects by folder: each project is a section of its own, named after its folder's key, folded by the same method.
	assert.equal(p.store.groupByOf("projects"), "folder");
	assert.deepEqual(p.store.projectSections()[0].projects.map((x) => x.folder), [dir]);
	p.store.setSectionOpen("projects", projectKey(dir), false);
	assert.equal(p.store.sectionOpen("projects", projectKey(dir)), false);
	assert.equal(p.store.sectionOpen("all", projectKey(dir)), true);
	// Changing how a lens is grouped and back keeps what was folded.
	p.store.setGroupBy("projects", "agent");
	p.store.setGroupBy("projects", "folder");
	assert.equal(p.store.sectionOpen("projects", projectKey(dir)), false);
	// Showing a project (from a conversation's folder) opens its section.
	p.store.showProject(dir);
	assert.equal(p.store.sectionOpen("projects", projectKey(dir)), true);

	// Folded while it holds the conversation in front, a section stays folded: that is the owner's word.
	p.store.activate(inFolder);
	const day = p.store.allSections().find((x) => x.entries.some((e) => e.c.session === inFolder.session))!.name;
	for (const [lens, name] of [["all", "agent:scout"], ["all", day], ["projects", projectKey(dir)], ["projects", "agent:scout"]] as const) p.store.setSectionOpen(lens, name, false);
	p.store.setSectionOpen("all", "agent:main", false);
	assert.equal(p.store.sectionOpen("all", "agent:scout"), false);
	// Another conversation brought to the front opens what holds it and nothing else; this one back opens its own.
	p.store.activate(other);
	assert.equal(p.store.sectionOpen("all", "agent:main"), true);
	assert.equal(p.store.sectionOpen("projects", projectKey(dir)), false);
	p.store.activate(inFolder);
	for (const [lens, name] of [["all", "agent:scout"], ["all", day], ["projects", projectKey(dir)], ["projects", "agent:scout"]] as const) assert.equal(p.store.sectionOpen(lens, name), true, `${lens} ${name}`);
});

test("Projects' filters keep the projects with a conversation that passes, and in them only those; Pinned also keeps a pinned project whole", async (t) => {
	const p = await openPage({ agents: { main: {}, scout: SCOUT } });
	t.after(() => p.close());
	const one = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pine-lens-chip-a-")));
	const two = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pine-lens-chip-b-")));
	t.after(() => [one, two].forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
	const sessions: string[] = [];
	for (const [dir, id] of [[one, "main"], [one, "scout"], [two, "main"]] as const) {
		await p.store.openFolder(dir, id);
		const tab = p.tab();
		sessions.push(tab.session);
		await p.store.submit(tab, `hello ${id}`);
		await p.until(() => p.answers(tab).length === 1 && !tab.busy, `answer from ${id}`);
	}
	await p.store.refreshConversations();
	const listed = () => p.store.projectSections().flatMap((x) => x.projects.map((pr) => [pr.folder, pr.entries.map((e) => e.agent).sort()]));
	assert.deepEqual(listed().map(([f]) => f).sort(), [one, two].sort());
	// Pinned: the pinned conversation alone, in its project; the other project is gone.
	await p.store.pin({ agent: "scout", session: sessions[1] }, true);
	await p.until(() => p.store.allEntries().some((e) => e.agent === "scout" && e.c.pinned), "the pin to show");
	(p.store.clearFilters("projects"), p.store.setFilter("projects", "pinned", true));
	assert.deepEqual(listed(), [[one, ["scout"]]]);
	// A pinned project: all of it.
	p.store.toggleLensPin(projectKey(two));
	assert.deepEqual(listed().sort(), [[one, ["scout"]], [two, ["main"]]].sort());
	// Working: nothing works, nothing is listed.
	(p.store.clearFilters("projects"), p.store.setFilter("projects", "working", true));
	assert.deepEqual(listed(), []);
	p.store.clearFilters("projects");
	assert.equal(listed().length, 2);
});

test("Automations by kind until the owner picks by agent, where a schedule is under its agent and one of all agents under All agents", async (t) => {
	const p = await openPage({ agents: { main: {}, scout: SCOUT } });
	t.after(() => p.close());
	await p.api.addSchedule({ name: "digest", task: "Sum up the news", every: "1d", agent: "scout" });
	await p.api.addSchedule({ name: "tidy", task: "Tidy up", every: "1d" });
	const items = (await p.api.schedules()).map((x) => ({ kind: "schedule" as const, name: x.name, agents: scheduleAgents(x) }));
	const cut = () => automationSections(items, p.store.groupByOf("automations")).map((x) => [x.name, x.items.map((i) => i.name).sort()]);
	assert.equal(p.store.groupByOf("automations"), "kind");
	assert.deepEqual(cut(), [["schedules", ["digest", "tidy"]]]);
	p.store.setGroupBy("automations", "agent");
	assert.deepEqual(cut(), [["every", ["tidy"]], ["agent:scout", ["digest"]]]);
	p.store.setGroupBy("automations", "none");
	assert.deepEqual(cut(), [["all", ["digest", "tidy"]]]);
	// Its filter is kept beside the grouping, and the grouping beside it.
	p.store.setFilter("automations", "errors", true);
	assert.deepEqual(p.store.lensFilters.automations, { agents: [], filters: ["errors"], groupBy: "none" });
	p.store.setGroupBy("automations", "time" as never);
	assert.equal(p.store.groupByOf("automations"), "none");
});

test("Automations has a scope of its own: what is every agent's stays, an agent's own is listed for it alone, and with one agent Agent is not offered", async (t) => {
	const p = await openPage({ agents: { main: {}, scout: SCOUT, books: {} } });
	t.after(() => p.close());
	await p.api.addSchedule({ name: "digest", task: "Sum up the news", every: "1d", agent: "scout" });
	await p.api.addSchedule({ name: "taxes", task: "File the VAT", every: "30d", agent: "books" });
	await p.api.addSchedule({ name: "tidy", task: "Tidy up", every: "1d" });
	const all = (await p.api.schedules()).map((x) => ({ kind: "schedule" as const, name: x.name, agents: scheduleAgents(x) }));
	const shown = () => {
		const scope = p.store.lensFilters.automations.agents;
		return automationSections(all.filter((x) => inScope(x, scope)), p.store.groupByOf("automations"), scope).map((x) => [x.name, x.items.map((i) => i.name).sort()]);
	};
	p.store.setGroupBy("automations", "agent");
	assert.deepEqual(shown(), [["every", ["tidy"]], ["agent:books", ["taxes"]], ["agent:scout", ["digest"]]]);
	// Two agents: their sections, in the order they were picked, and every agent's.
	p.store.pickScope("automations", "scout");
	p.store.toggleScope("automations", "books");
	assert.deepEqual(shown(), [["every", ["tidy"]], ["agent:scout", ["digest"]], ["agent:books", ["taxes"]]]);
	// One agent: no Agent in the menu, the list by kind, the pick kept.
	p.store.pickScope("automations", "scout");
	assert.deepEqual(groupings("automations", p.store.lensFilters.automations.agents), ["kind", "none"]);
	assert.equal(p.store.groupByOf("automations"), "kind");
	assert.equal(p.store.lensFilters.automations.groupBy, "agent");
	assert.deepEqual(shown(), [["schedules", ["digest", "tidy"]]]);
	// The other lenses' scopes are their own; a renamed agent is followed.
	assert.deepEqual(p.store.lensFilters.all.agents, []);
	assert.equal(await p.store.renameAgent("scout", "finder"), true);
	assert.deepEqual(p.store.lensFilters.automations.agents, ["finder"]);
});
