// Store behavior for local multi-home environments: discovering running local daemons, deduplicating
// against saved prefs.hosts, and keeping local capabilities (remote === undefined) while hiding
// primary-only Browser access when switched to another local home.
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { harness } from "../../../test/support/harness.ts";
import type { LocalDaemon } from "../../src/bridge.ts";
import { openPage } from "../support/page.ts";

test("store discovers running local daemons, deduplicates saved local homes, and stays local when switched", async (t) => {
	const work = path.resolve(os.tmpdir(), "pine-env-work");
	const personal = path.resolve(os.tmpdir(), "pine-env-personal");
	const workHost = `local:${work}`;
	const personalHost = `local:${personal}`;

	const daemons: LocalDaemon[] = [
		{ host: workHost, home: work, label: "pine-env-work", base: "http://127.0.0.1:7464", how: "start", pid: 2001, age: 30, app: false },
		{ host: personalHost, home: personal, label: "pine-env-personal", base: "http://127.0.0.1:7465", how: "start", pid: 2002, age: 15, app: false },
	];

	const p = await openPage({
		agents: { main: {} },
		prefs: { hosts: [workHost] },
		localDaemons: daemons,
	});
	t.after(() => p.close());

	await p.until(() => p.store.localDaemons.length === 2, "local daemons discovered at start");
	assert.equal(p.store.isLocalDaemonRunning(workHost), true);
	assert.equal(p.store.isLocalDaemonRunning(`local:${path.resolve(os.tmpdir(), "pine-not-running")}`), false);
	// workHost is already in prefs.hosts, so only personalHost appears as an unsaved running daemon.
	assert.deepEqual(
		p.store.runningLocalDaemons.map((d) => d.host),
		[personalHost],
	);
	assert.equal(p.store.nameOf(personalHost), "pine-env-personal");

	// Switching to a local: home keeps store.remote undefined (local terminal, Run, folder picker remain enabled).
	await p.store.useMachine(personalHost);
	assert.equal(p.store.service.host, personalHost);
	assert.equal(p.store.remote, undefined);

	// Switching back to the primary local pine clears service.host.
	await p.store.useMachine(undefined);
	assert.equal(p.store.service.host, undefined);
	assert.equal(p.store.remote, undefined);
});

test("switching environments preserves per-environment sidebar config and unsent drafts without cross-env leakage", async (t) => {
	const studio = await harness({ agents: { main: {}, ops: {} }, pine: { http: { port: 0 } } });
	t.after(() => studio.close());

	let p = await openPage({
		agents: { main: {}, dev: {} },
		prefs: { hosts: ["studio"] },
		hosts: { studio },
		desktopLayout: true,
	});
	t.after(() => p.close());

	// Configure local sidebar: scoped to agent "dev", custom view settings, folded section, pin, custom folder name, and lens.
	p.store.setScope(["dev"]);
	p.store.setGroupBy("agent", "all");
	p.store.setSort({ by: "name", up: true });
	p.store.toggleLensFilter("working", "all");
	p.store.toggleFold("section:all:agent:main");
	p.store.toggleLensPin("project:/tmp/local-repo");
	p.store.nameProject("/tmp/local-repo", "Local App");
	p.store.setLens("work");

	// Open main:main and dev:main on local and leave unsent drafts, attachments, quotes, and stashes.
	await p.store.openTab("dev", "main");
	const localMain = p.store.tabs.find((x) => x.key === "main:main")!;
	const localDev = p.store.tabs.find((x) => x.key === "dev:main")!;
	localMain.draft = "unsent local main message";
	localDev.draft = "stashed local dev thought";
	localDev.stash();
	localDev.draft = "unsent local dev message";
	localDev.attachments = [{ name: "note.txt", size: 4, data: "dGVzdA==" }];
	localDev.quotes = [{ id: 1, tab: "dev:main", text: "quoted bit", source: { task: 1, part: "answer" } }];
	// Wait for desktop windowLayout sync to persist local's open tabs to its daemon.
	await p.until(async () => ((await p.call("GET", "/ui/tabs")) as { tabs: Array<{ agent: string }> }).tabs.some((x) => x.agent === "dev"), "local tabs synced");

	// Switch to studio: starts with fresh "All agents" sidebar and never receives local's drafts.
	await p.store.useMachine("studio");
	await p.until(() => p.store.opened && p.store.agents.some((a) => a.id === "ops"), "studio loaded");
	assert.deepEqual(p.store.scope, []);
	assert.equal(p.store.lens, "all");
	assert.equal(p.store.groupBy("all"), "agent");
	assert.deepEqual(p.store.lensView("all").filters, []);
	assert.equal(p.store.folded.has("section:all:agent:main"), false);
	assert.equal(p.store.lensPins.has("project:/tmp/local-repo"), false);
	assert.equal(p.store.projectNames.has("/tmp/local-repo"), false);

	const studioMain = p.store.tabs.find((x) => x.key === "main:main")!;
	assert.equal(studioMain.draft, "", "local main:main draft must not leak into studio main:main");

	// Configure studio's own sidebar and type an unsent draft there.
	p.store.setGroupBy("time", "all");
	p.store.toggleLensFilter("unread", "all");
	p.store.toggleFold("section:all:today");
	studioMain.draft = "unsent studio message";

	// Switch back to local: local's sidebar config (agent "dev") and all unsent drafts/stashes are restored.
	await p.store.useMachine(undefined);
	await p.until(() => p.store.opened && p.store.agents.some((a) => a.id === "dev"), "local reloaded");
	assert.deepEqual(p.store.scope, ["dev"]);
	assert.equal(p.store.lens, "work");
	assert.equal(p.store.groupBy("all"), "agent");
	assert.deepEqual(p.store.sort(), { by: "name", up: true });
	assert.deepEqual(p.store.lensView("all").filters, ["working"]);
	assert.equal(p.store.folded.has("section:all:agent:main"), true);
	assert.equal(p.store.folded.has("section:all:today"), false);
	assert.equal(p.store.lensPins.has("project:/tmp/local-repo"), true);
	assert.equal(p.store.projectNames.get("/tmp/local-repo"), "Local App");

	const restoredMain = p.store.tabs.find((x) => x.key === "main:main")!;
	const restoredDev = p.store.tabs.find((x) => x.key === "dev:main")!;
	assert.equal(restoredMain.draft, "unsent local main message");
	assert.equal(restoredDev.draft, "unsent local dev message");
	assert.deepEqual(restoredDev.attachments.map((a) => a.name), ["note.txt"]);
	assert.deepEqual(restoredDev.quotes.map((q) => q.text), ["quoted bit"]);
	assert.deepEqual(restoredDev.stashes.map((s) => s.draft), ["stashed local dev thought"]);

	// Switch back to studio: studio's own sidebar config and draft are still there too.
	await p.store.useMachine("studio");
	await p.until(() => p.store.opened && p.store.agents.some((a) => a.id === "ops"), "studio reloaded");
	assert.deepEqual(p.store.scope, []);
	assert.equal(p.store.lens, "all");
	assert.equal(p.store.groupBy("all"), "time");
	assert.deepEqual(p.store.lensView("all").filters, ["unread"]);
	assert.equal(p.store.folded.has("section:all:today"), true);
	assert.equal(p.store.tabs.find((x) => x.key === "main:main")!.draft, "unsent studio message");

	// Reload while on studio (emulating app restart): studio keeps its sidebar on remote boot, and switching back to local still restores local's sidebar.
	p.store.setScope(["ops"]);
	p = await p.reload();
	assert.equal(p.store.service.host, "studio");
	assert.deepEqual(p.store.scope, ["ops"], "booting directly on a remote host must not wipe its restored scope");
	await p.store.useMachine(undefined);
	await p.until(() => p.store.opened && p.store.agents.some((a) => a.id === "dev"), "local loaded after restart");
	assert.deepEqual(p.store.scope, ["dev"], "local sidebar config survives a restart while viewing another environment");
	assert.equal(p.store.lens, "work");
	assert.equal(p.store.groupBy("all"), "agent");
	assert.deepEqual(p.store.lensView("all").filters, ["working"]);
});

test("web/mobile localStorage persists per-environment sidebar config across switches and reload", async (t) => {
	const studio = await harness({ agents: { main: {}, ops: {} }, pine: { http: { port: 0 } } });
	t.after(() => studio.close());

	let p = await openPage({
		agents: { main: {}, dev: {} },
		prefs: { hosts: ["studio"] },
		hosts: { studio },
	});
	t.after(() => p.close());

	p.store.setScope(["dev"]);
	p.store.setGroupBy("time", "all");
	await p.store.useMachine("studio");
	await p.until(() => p.store.opened && p.store.agents.some((a) => a.id === "ops"), "studio loaded");
	assert.deepEqual(p.store.scope, []);
	p.store.setScope(["ops"]);

	// Reload while on studio, then switch back to local: both environments keep their sidebar config via localStorage.
	p = await p.reload();
	assert.deepEqual(p.store.scope, ["ops"]);
	await p.store.useMachine(undefined);
	await p.until(() => p.store.opened && p.store.agents.some((a) => a.id === "dev"), "local loaded");
	assert.deepEqual(p.store.scope, ["dev"]);
	assert.equal(p.store.groupBy("all"), "time");
});
