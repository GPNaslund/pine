// Store behavior for local multi-home environments: discovering running local daemons, deduplicating
// against saved prefs.hosts, and keeping local capabilities (remote === undefined) while hiding
// primary-only Browser access when switched to another local home.
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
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
