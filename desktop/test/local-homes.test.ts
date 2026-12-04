// Local multi-home environments (`local:<path>`) and discovery of other running local daemons via
// `pine list --json` (src/machines.ts, electron/service.ts, electron/window-layout.ts).
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { hostOf, type Launch, listLocalDaemons, localHomeHost, readHosts, samePath } from "../electron/service.ts";
import { cleanWindows } from "../electron/window-layout.ts";
import { isLocalHome, localHomeLabel, localHomeOf, machineName } from "../src/machines.ts";

/** A Launch that runs an inline Node script instead of the real pine binary (cross-platform, no shell). */
const fakeLaunch = (script: string): Launch => ({
	argv: [process.execPath, "-e", script, "--"],
	env: { ...process.env },
	from: "test",
});

test("machines.ts: local:<path> helpers identify, extract, and name local home folders", () => {
	const dir = path.resolve(os.tmpdir(), "pine-work");
	const host = `local:${dir}`;

	assert.equal(isLocalHome(host), true);
	assert.equal(isLocalHome("local:"), false);
	assert.equal(isLocalHome("you@server"), false);
	assert.equal(isLocalHome("wsl:Ubuntu"), false);
	assert.equal(isLocalHome(undefined), false);

	assert.equal(localHomeOf(host), dir);
	assert.equal(localHomeOf("you@server"), undefined);

	assert.equal(localHomeLabel(host), "pine-work");
	assert.equal(localHomeLabel(`local:${dir}${path.sep}`), "pine-work");
	assert.equal(machineName(host), "pine-work");
	assert.equal(machineName(host, { [host]: "Work account" }), "Work account");
});

test("service.ts: localHomeHost, hostOf, and readHosts canonicalize, validate, and deduplicate local homes", () => {
	const workDir = path.resolve(os.tmpdir(), "pine-local-work");
	const workWithSlash = `${workDir}${path.sep}`;
	const homeSub = path.join(os.homedir(), ".pine-alt");

	assert.equal(localHomeHost(workWithSlash), `local:${workDir}`);
	assert.equal(localHomeHost("~/.pine-alt"), `local:${homeSub}`);
	assert.equal(localHomeHost(""), undefined);
	assert.equal(localHomeHost("   "), undefined);
	assert.equal(localHomeHost("relative/folder"), undefined);
	assert.equal(localHomeHost(`${workDir}\nmore`), undefined);
	assert.equal(localHomeHost(`${workDir}\0null`), undefined);

	assert.equal(hostOf(`local:${workWithSlash}`), `local:${workDir}`);
	assert.equal(hostOf("local:~/.pine-alt"), `local:${homeSub}`);
	assert.equal(hostOf("local:relative"), undefined);
	assert.equal(hostOf("you@server"), "you@server");
	assert.equal(hostOf("wsl:Ubuntu"), "wsl:Ubuntu");

	// readHosts deduplicates equivalent local: entries (trailing slash, ~ expansion) alongside SSH hosts.
	const list = readHosts([`local:${workDir}`, `local:${workWithSlash}`, "local:~/.pine-alt", `local:${homeSub}`, "build-box", "build-box", "local:not-abs"]);
	assert.deepEqual(list, [`local:${workDir}`, `local:${homeSub}`, "build-box"]);

	// samePath folds case on darwin/win32 and stays case-sensitive on linux.
	assert.equal(samePath("/Users/Dev/Pine", "/users/dev/pine/", "darwin"), true);
	assert.equal(samePath("/Users/Dev/Pine", "/users/dev/pine", "linux"), false);
});

test("service.ts: listLocalDaemons parses pine list --json, excludes primary and unreachable daemons, and deduplicates by home", async () => {
	const primary = path.resolve(os.tmpdir(), "pine-primary");
	const work = path.resolve(os.tmpdir(), "pine-work");
	const personal = path.resolve(os.tmpdir(), "pine-personal");
	const stuck = path.resolve(os.tmpdir(), "pine-stuck");

	const payload = [
		// Primary home: excluded
		{ pid: 100, command: "pine", how: "service", home: primary, base: "http://127.0.0.1:7463", portsKnown: true, age: 60, app: true },
		// Duplicate entries for the same home: keep the one with `base`
		{ pid: 101, command: "pine", how: "start", home: `${work}${path.sep}`, portsKnown: false, age: 50, app: false },
		{ pid: 102, command: "pine", how: "start", home: work, base: "http://127.0.0.1:7464", portsKnown: true, age: 40, app: false },
		// Second running local home (ports not inspected, still included)
		{ pid: 103, command: "pine", how: "tui", home: personal, portsKnown: false, age: 10, app: false },
		// Ports inspected and none listening (stuck/zombie process): excluded
		{ pid: 104, command: "pine", how: "start", home: stuck, portsKnown: true, age: 90, app: false },
	];

	const launch = fakeLaunch(`
		const args = process.argv.slice(1);
		if (args[0] !== "list" || args[1] !== "--json") process.exit(2);
		process.stdout.write(${JSON.stringify(JSON.stringify(payload))});
	`);

	const found = await listLocalDaemons(launch, { primaryHome: primary });
	assert.equal(found.length, 2);
	assert.deepEqual(found[0], {
		host: `local:${work}`,
		home: work,
		label: "pine-work",
		base: "http://127.0.0.1:7464",
		how: "start",
		pid: 102,
		age: 40,
		app: false,
	});
	assert.deepEqual(found[1], {
		host: `local:${personal}`,
		home: personal,
		label: "pine-personal",
		how: "tui",
		pid: 103,
		age: 10,
		app: false,
	});
});

test("service.ts: listLocalDaemons returns [] when pine list exits non-zero or writes invalid JSON", async () => {
	assert.deepEqual(await listLocalDaemons(fakeLaunch("process.exit(1)")), []);
	assert.deepEqual(await listLocalDaemons(fakeLaunch('process.stdout.write("not json")')), []);
});

test("window-layout.ts: cleanWindows keeps saved local: hosts and drops unsaved transient local: hosts back to primary", () => {
	const saved = `local:${path.resolve(os.tmpdir(), "pine-saved")}`;
	const unsaved = `local:${path.resolve(os.tmpdir(), "pine-unsaved")}`;
	const wins = cleanWindows(
		[
			{ host: saved, bounds: { x: 0, y: 0, width: 1000, height: 700 } },
			{ host: unsaved, bounds: { x: 20, y: 20, width: 1000, height: 700 } },
		],
		[saved],
	);
	assert.equal(wins.length, 2);
	assert.equal(wins[0].host, saved);
	assert.equal(wins[1].host, undefined);
});
