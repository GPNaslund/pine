import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { buildCsharp } from "../src/csharp.ts";
import { buildProgramsWindows, elapsed, grouped, parseWindowsSnapshot, Programs, WINDOWS_SOURCE, windowsGroups, type WinRow } from "../src/programs.ts";
import { sandboxAvailable } from "../src/security.ts";
import { PineTui } from "../src/tui/app.ts";
import { Client } from "../src/tui/client.ts";
import { programName, since } from "../src/util.ts";
import { harness, mockMsg, notesOf, sleep, until } from "./support/harness.ts";
import { FakeTerminal } from "./support/terminal.ts";

const owner = { trust: "owner" as const };
const mac = { skip: !sandboxAvailable() };
/** Without a sandbox an agent of the owner's works with the owner's account (auto), as on Windows today: programs are found the same way. */
const windows = process.platform === "win32";
const everywhere = { skip: !sandboxAvailable() && !windows };
const call = (name: string, args: any) => ({ name, args });
/** A program that stays: the way an agent starts a development server and returns. */
const leave = (seconds: number) => `nohup sleep ${seconds} >/dev/null 2>&1 &`;

const apps: PineTui[] = [];
after(async () => {
	for (const app of apps) await app.stop().catch(() => {});
});

test("programs: how one is named and how long it has run", () => {
	assert.deepEqual(["00:07", "12:30", "01:02:03", "2-00:00:01"].map(elapsed), [7, 750, 3723, 172801]);
	assert.equal(programName("node /Users/x/project/node_modules/.bin/vite --port 5173 --host"), "vite --port 5173 --host");
	assert.equal(programName("/usr/bin/python3 -m http.server 8000"), "python3 -m http.server 8000");
	assert.equal(programName("sleep 60"), "sleep 60");
	assert.equal(programName('"C:\\Program Files\\Git\\usr\\bin\\sleep.exe" 301'), "sleep 301");
	assert.equal(programName('"C:\\Program Files\\nodejs\\node.exe" C:\\work\\node_modules\\.bin\\vite.js --port 5173'), "vite.js --port 5173");
	assert.equal(programName(`node ${"a".repeat(100)}`, 20).length, 20);
	assert.deepEqual([5, 61, 3600, 7800].map(since), ["5 s", "1 min", "1 h", "2 h 10 min"]);
});

test("programs: on Windows a program belongs to the shell it descends from, also once that shell has gone", () => {
	const row = (pid: number, parent: number, seconds: number) => ({ pid, parent, seconds, command: String(pid), group: 0 });
	// 10 is a noted shell that has gone; 20 its child; 21 a grandchild; 30 a shell still there with child 31;
	// 50 names 60 as its parent, but 60 is younger than 50: another process that got the old number. 70 is nobody's.
	const rows = grouped([row(20, 10, 100), row(21, 20, 90), row(30, 1, 50), row(31, 30, 40), row(60, 1, 5), row(50, 60, 30), row(70, 1, 1000)], new Set([10, 30, 60]));
	const groups = Object.fromEntries(rows.map((r) => [r.pid, r.group]));
	assert.deepEqual(groups, { 20: 10, 21: 10, 30: 30, 31: 30, 60: 60, 50: 0, 70: 0 });
});

test("programs: on Windows a command's programs are matched by PINE_GROUP, live leaders, and parent chains without PID-reuse confusion", () => {
	// Output as src/programs.cs `list` produces it: P rows for processes, L rows for listening TCP ports.
	const raw = [
		"P\t7100\t9070\t30\t9060\t0\t\"C:\\Program Files\\Git\\usr\\bin\\sleep.exe\" 301",
		"P\t7200\t1\t9000\t0\t0\tbash",
		"P\t7300\t9070\t30\t9060\t0\tnode -e server",
		// 7400 cleared its environment (pineGroup = 0), but its parent is 7300 (in group 9060).
		"P\t7400\t7300\t20\t0\t0\tnode worker",
		// 7450 cleared its environment too, and its direct parent is the dead noted shell 9060.
		"P\t7450\t9060\t25\t0\t0\tpython -m http.server",
		"P\t7500\t1\t5\t0\t0\tother",
		"L\t7300\t5173",
		"L\t7300\t5173",
		"L\t7450\t8000",
	].join("\r\n");
	const parsed = parseWindowsSnapshot(raw);
	assert.equal(parsed.rows.length, 6);
	assert.deepEqual(parsed.ports.get(7300), [5173]);
	assert.deepEqual(parsed.ports.get(7450), [8000]);

	// The shell 9060 (and intermediate nohup 9070) have gone: what it started stays in group 9060.
	const left = windowsGroups(parsed.rows, new Set([9060]));
	assert.deepEqual(left.map((r) => [r.pid, r.group]).sort((a, b) => a[0] - b[0]), [[7100, 9060], [7300, 9060], [7400, 9060], [7450, 9060]]);
	assert.equal(left.find((r) => r.pid === 7300)!.command, "node -e server");
	assert.deepEqual(windowsGroups(parsed.rows, new Set([4100])), [], "a group nobody is in");

	// While the leader shell is still alive (marked by PINE_GROUP_LEADER=1, even if stdin-fed with no PINE_GROUP in argv).
	const liveLeader: WinRow = { pid: 9060, parent: 1, seconds: 31, pineGroup: 0, leader: true, command: "bash.exe -s" };
	const live = windowsGroups([...parsed.rows, liveLeader], new Set([9060]));
	assert.deepEqual(live.map((r) => [r.pid, r.group]).sort((a, b) => a[0] - b[0]), [[7100, 9060], [7300, 9060], [7400, 9060], [7450, 9060], [9060, 9060]]);

	// PID reuse: an unrelated notepad.exe later gets dead PID 9060 and spawns calc.exe. Neither is claimed.
	const reused: WinRow[] = [
		{ pid: 9060, parent: 1, seconds: 4, pineGroup: 0, leader: false, command: "notepad.exe" },
		{ pid: 9999, parent: 9060, seconds: 2, pineGroup: 0, leader: false, command: "calc.exe" },
	];
	const afterReuse = windowsGroups([...parsed.rows, ...reused], new Set([9060]));
	assert.equal(afterReuse.some((r) => r.pid === 9060), false, "reused PID is not mistaken for the leader");
	assert.equal(afterReuse.some((r) => r.pid === 9999), false, "child of unrelated reused PID is not claimed");
	assert.equal(afterReuse.some((r) => r.pid === 7300), true, "real PINE_GROUP member is still tracked");

	// A background command's shell is noted by its Windows id and carries pine-background / PINE_GROUP_LEADER=1.
	const bgLeader: WinRow = { pid: 8100, parent: 1, seconds: 10, pineGroup: 0, leader: true, command: "bash.exe -c WATCH pine-background tok.exit" };
	const bgChild: WinRow = { pid: 8110, parent: 8100, seconds: 9, pineGroup: 8100, leader: false, command: "sleep 30" };
	const job = windowsGroups([bgLeader, bgChild], new Set([8100]));
	assert.deepEqual(job.map((r) => [r.pid, r.group]).sort((a, b) => a[0] - b[0]), [[8100, 8100], [8110, 8100]]);
});

test("programs: dead noted groups are pruned when the snapshot succeeds with no matches, and kept when it fails", (t) => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pine-prog-prune-"));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	let calls = 0;
	let answer: { rows: Array<{ pid: number; group: number; seconds: number; command: string }> } | undefined = undefined;
	const programs = new Programs(dir, { snapshot: () => (++calls, answer) });
	const file = path.join(dir, encodeURIComponent("main:main"));
	fs.writeFileSync(file, "9060\n");

	// Snapshot failed (undefined): keep the noted group so nothing is lost on a transient error.
	assert.deepEqual(programs.list("main:main"), []);
	assert.equal(calls, 1);
	assert.equal(fs.existsSync(file), true, "file stays after a failed snapshot");

	// Snapshot succeeded with zero matching rows (as on Windows once a command has exited): prune the file.
	answer = { rows: [] };
	assert.deepEqual(programs.list("main:main"), []);
	assert.equal(calls, 2);
	assert.equal(fs.existsSync(file), false, "dead group file is removed");

	// Subsequent polls return immediately without querying the OS again.
	assert.deepEqual(programs.list("main:main"), []);
	assert.equal(calls, 2, "no OS query once dead groups are pruned");
});

test("programs: on Windows the helper is built once as /target:winexe (GUI subsystem, no console)", { skip: process.platform === "win32" && "the real compiler is used on Windows, in the test below" }, (t) => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pine-prog-build-"));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	const log = path.join(dir, "csc.log");
	const compiler = path.join(dir, "csc.exe");
	fs.writeFileSync(compiler, `#!${process.execPath}\nconst fs = require("fs");\nfs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)) + "\\n");\nconst out = process.argv.find((a) => a.startsWith("/out:"));\nfs.writeFileSync(out.slice(5), "exe");\n`);
	fs.chmodSync(compiler, 0o755);
	const built = path.join(dir, "built");
	const exe = buildProgramsWindows(built, { compiler });
	assert.match(path.basename(exe), /^pine-programs-[0-9a-f]{12}\.exe$/);
	const [args] = fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l) as string[]);
	assert.ok(args.includes("/target:winexe"), `must compile as GUI subsystem to avoid console flashes: ${args.join(" ")}`);
	assert.equal(args.at(-1), WINDOWS_SOURCE);
	assert.equal(buildProgramsWindows(built, { compiler }), exe, "cached, not rebuilt");
	assert.equal(fs.readFileSync(log, "utf8").trim().split("\n").length, 1);
});

test("programs: Windows regression — detached daemon polling creates no console window, does not steal focus, and prunes dead groups", { skip: process.platform !== "win32" && "Windows only" }, async (t) => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pine-prog-win-"));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

	// 1. Real helper compiles as IMAGE_SUBSYSTEM_WINDOWS_GUI (2), never CUI (3), and reads this process.
	const exe = buildProgramsWindows(path.join(dir, "helper"));
	const pe = fs.readFileSync(exe);
	const peOffset = pe.readUInt32LE(0x3c);
	const subsystem = pe.readUInt16LE(peOffset + 24 + 68);
	assert.equal(subsystem, 2, `expected IMAGE_SUBSYSTEM_WINDOWS_GUI (2), got ${subsystem}`);
	const selfSnap = parseWindowsSnapshot(execFileSync(exe, ["list"], { encoding: "utf8", windowsHide: true }));
	assert.ok(selfSnap.rows.some((r) => r.pid === process.pid), "helper lists current process");

	// Tiny GUI-subsystem probe to sample GetForegroundWindow() without itself creating a console or touching focus.
	const fgSource = path.join(dir, "fg.cs");
	fs.writeFileSync(
		fgSource,
		[
			"using System;",
			"using System.IO;",
			"using System.Runtime.InteropServices;",
			"using System.Text;",
			"static class Program {",
			'\t[DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();',
			"\tstatic void Main() {",
			"\t\tusing (StreamWriter w = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false))) {",
			"\t\t\tw.WriteLine(GetForegroundWindow().ToInt64());",
			"\t\t}",
			"\t}",
			"}",
		].join("\n"),
	);
	const fgExe = buildCsharp(fgSource, "pine-fg-probe", "foreground probe", [], { dir: path.join(dir, "probe") });
	const foreground = () => execFileSync(fgExe, [], { encoding: "utf8", windowsHide: true }).trim();

	// 2. Spawn `pine service --keep` detached, exactly as desktop/electron/service.ts does.
	const h = await harness({ pine: { defaults: { mode: undefined }, http: { port: 0 } }, agents: { main: {} } });
	const home = h.home;
	// Close the in-process daemon so the detached `pine service --keep` owns this home.
	await h.pine.stop();
	const binPine = path.join(import.meta.dirname, "..", "bin", "pine.js");
	const daemon = spawn(process.execPath, [binPine, "service", "--home", home, "--keep"], {
		stdio: ["ignore", "pipe", "ignore"],
		detached: true,
		windowsHide: true,
	});
	t.after(() => {
		try {
			if (daemon.pid) execFileSync(exe, ["kill", String(daemon.pid)], { stdio: "ignore", windowsHide: true });
		} catch {}
		void h.close();
	});
	const line = await new Promise<string>((resolve, reject) => {
		let buf = "";
		const timer = setTimeout(() => reject(new Error(`detached service did not answer: ${buf}`)), 30_000);
		daemon.stdout!.on("data", (d: Buffer) => {
			buf += d.toString("utf8");
			const nl = buf.indexOf("\n");
			if (nl >= 0) {
				clearTimeout(timer);
				resolve(buf.slice(0, nl));
			}
		});
		daemon.once("error", (e) => (clearTimeout(timer), reject(e)));
		daemon.once("close", (code) => (clearTimeout(timer), reject(new Error(`service exited ${code}: ${buf}`))));
	});
	daemon.stdout?.destroy();
	const svc = JSON.parse(line) as { base: string; token: string };
	const headers = { authorization: `Bearer ${svc.token}`, "content-type": "application/json" };
	const daemonPid = daemon.pid!;

	// Run one short bash command so `data/programs/main%3Amain` is written, then poll repeatedly.
	const promptRes = await fetch(`${svc.base}/agents/main/prompt`, {
		method: "POST",
		headers,
		body: JSON.stringify({ session: "main", text: mockMsg([{ tools: [call("bash", { command: "echo ok" })] }, { text: "done" }]) }),
	});
	assert.equal(promptRes.status, 200);
	const { task } = (await promptRes.json()) as { task: number };
	await until(async () => {
		const res = await fetch(`${svc.base}/tasks/${task}`, { headers });
		const tinfo = (await res.json()) as { status: string };
		return tinfo.status === "done";
	}, 15_000, "the short command task to finish");

	const fgBefore = foreground();
	const badChildren: string[] = [];
	const poll = async () => {
		const res = await fetch(`${svc.base}/agents/main/programs?session=main`, { headers });
		assert.equal(res.status, 200);
		return (await res.json()) as Array<{ id: number; ports: number[] }>;
	};
	for (let i = 0; i < 4; i++) {
		assert.deepEqual(await poll(), []);
		const snap = parseWindowsSnapshot(execFileSync(exe, ["list"], { encoding: "utf8", windowsHide: true }));
		for (const r of snap.rows) {
			if (r.parent === daemonPid && /(powershell|ps|netstat|taskkill|conhost)(\.exe)?\b/i.test(r.command)) badChildren.push(r.command);
		}
		await sleep(100);
	}
	assert.deepEqual(badChildren, [], `detached daemon spawned console children during polling: ${badChildren.join(", ")}`);
	assert.equal(fs.existsSync(path.join(home, "data", "programs", encodeURIComponent("main:main"))), false, "dead group file was pruned on first poll");
	if (fgBefore !== "0") assert.equal(foreground(), fgBefore, "polling must not steal foreground window focus");

	// Also verify a left-running server is found with its port and stopped cleanly without focus steal.
	const serverCmd = `nohup "${process.execPath.replace(/\\/g, "/")}" -e "require('http').createServer().listen(0, '127.0.0.1')" >/dev/null 2>&1 &`;
	const startRes = await fetch(`${svc.base}/agents/main/prompt`, {
		method: "POST",
		headers,
		body: JSON.stringify({ session: "main", text: mockMsg([{ tools: [call("bash", { command: serverCmd })] }, { text: "started" }]) }),
	});
	assert.equal(startRes.status, 200);
	let found: Array<{ id: number; ports: number[] }> = [];
	await until(async () => {
		found = await poll();
		return found.length === 1 && found[0].ports.length === 1;
	}, 15_000, "the server to appear with its listening port");
	if (fgBefore !== "0") assert.equal(foreground(), fgBefore, "polling a tracked program must not steal foreground focus");
	const stopRes = await fetch(`${svc.base}/agents/main/programs/stop`, {
		method: "POST",
		headers,
		body: JSON.stringify({ session: "main", id: found[0].id }),
	});
	assert.deepEqual(await stopRes.json(), { stopped: true });
	await until(async () => (await poll()).length === 0, 10_000, "the stopped server to disappear");
	if (fgBefore !== "0") assert.equal(foreground(), fgBefore, "stopping a program must not steal foreground focus");
});

test("programs: what a command leaves running is listed for its conversation, the agent is told, and the owner or the agent stops it", everywhere, async (t) => {
	// The agent as pine ships it: with the owner's account, so that a server of its own can listen.
	const h = await harness({ pine: { defaults: { mode: undefined }, http: { port: 0 } }, agents: { main: {} } });
	const list = (session = "main") => h.pine.agents.programsOf("main", session);
	t.after(() => {
		for (const session of ["main", "other"]) for (const p of list(session)) h.pine.agents.stopProgram("main", session, p.id);
	});
	const run = (steps: any[], session?: string) => h.pine.agents.run({ agent: "main", prompt: mockMsg(steps), ...(session ? { session } : {}), ...owner });
	const server = `nohup ${process.execPath.replace(/\\/g, "/")} -e "require('http').createServer().listen(0, '127.0.0.1')" >/dev/null 2>&1 &`;

	// A command that ends leaves nothing; one that puts a program into the background leaves that.
	await run([{ tools: [call("bash", { command: "echo done" })] }]);
	assert.deepEqual(list(), []);
	await run([{ tools: [call("bash", { command: server })] }, { tools: [call("bash", { command: leave(301) })] }]);
	await until(() => list().length === 2 && list().some((p) => p.ports.length === 1), 5000, "both programs, one of them listening").catch((e) => {
		// What was noted and what was found, to see where it went wrong on a system of its own (Windows).
		const dir = path.join(h.home, "data", "programs");
		const noted = fs.existsSync(dir) ? fs.readdirSync(dir).map((f) => `${f}: ${fs.statSync(path.join(dir, f)).isFile() ? fs.readFileSync(path.join(dir, f), "utf8").trim() : "(folder)"}`) : [];
		const probe = h.pine.agents.run({ agent: "main", prompt: mockMsg([{ tools: [call("bash", { command: "echo pid=$$; cat /proc/$$/winpid; echo; tr '\\0' ' ' < /proc/$$/cmdline | head -c 800" })] }]), ...owner });
		return probe.then(() => {
			throw new Error(`${e.message}\nnoted: ${noted.join(" | ")}\nlisted: ${JSON.stringify(list())}\nresults: ${h.toolResults().join(" | ").slice(0, 600)}\nnote: ${h.pine.agents.programs.note("main:main")}`);
		});
	});
	const [web, sleeper] = [list().find((p) => p.ports.length)!, list().find((p) => !p.ports.length)!];
	assert.ok(web.command.includes("createServer") && web.ports[0] > 0 && (web.processes === 1 || windows), JSON.stringify(web));
	// (Windows' command line names the program by its path, in quotes: "...\sleep.exe" 301.)
	assert.ok(/sleep(\.exe")? 301/.test(sleeper.command), JSON.stringify(sleeper));
	assert.deepEqual(list("other"), [], "another conversation has none of it");

	// The agent knows without looking, and has a tool for it.
	await run([{ tools: [call("stop_program", {})] }, { tools: [call("stop_program", { id: sleeper.id }), call("stop_program", { id: 1 })] }]);
	const note = notesOf(h.mock.state.requests.at(-1)).join("\n");
	assert.ok(note.includes("Programs your commands left running") && note.includes("sleep 301") && note.includes(`port ${web.ports[0]}`) && note.includes(`(id ${sleeper.id})`), note);
	const out = h.toolResults().slice(-3);
	assert.ok(out[0].includes(`id ${web.id}`) && out[0].includes("sleep 301"), out[0]);
	assert.match(out[1], new RegExp(`Stopped the program ${sleeper.id}`));
	assert.match(out[2], /there is no running program with the id 1/);
	await until(() => list().length === 1, 5000, "the stopped one to be gone");

	// The owner's side: the control API lists and stops, and only what belongs to that conversation.
	const base = `http://127.0.0.1:${h.pine.http!.port}`;
	const headers = { authorization: `Bearer ${h.pine.token}`, "content-type": "application/json" };
	const got = (await (await fetch(`${base}/agents/main/programs?session=main`, { headers })).json()) as any[];
	assert.deepEqual(got.map((p) => p.id), [web.id]);
	assert.equal((await fetch(`${base}/agents/main/programs?session=main`)).status, 401);
	const stop = async (session: string, id: number) => ((await (await fetch(`${base}/agents/main/programs/stop`, { method: "POST", headers, body: JSON.stringify({ session, id }) })).json()) as any).stopped;
	assert.equal(await stop("other", web.id), false, "not through another conversation");
	assert.equal(await stop("main", process.pid), false, "and nothing that no command of the conversation started");
	assert.equal(await stop("main", web.id), true);
	await until(() => list().length === 0, 5000, "the server to be gone");

	// Resetting a conversation stops what it left running.
	await run([{ tools: [call("bash", { command: leave(302) })] }], "other");
	await until(() => list("other").length === 1);
	await h.pine.agents.resetSession("main", "other");
	await until(() => list("other").length === 0, 5000, "the program of the reset conversation to be gone");
	await h.close();
});

test("tui: the code pane lists what the agent left running and stops it on a click", mac, async (t) => {
	// With the owner's account, as pine ships the main agent. (In the workspace sandbox Linux ends
	// what a command leaves behind together with the command; see security.md, "On Linux".)
	const h = await harness({ pine: { main: "main", defaults: { mode: undefined }, http: { port: 0 } }, agents: { main: {} } });
	t.after(() => {
		for (const p of h.pine.agents.programsOf("main", "main")) h.pine.agents.stopProgram("main", "main", p.id);
	});
	const term = new FakeTerminal(130, 36);
	const client = new Client(`http://127.0.0.1:${h.pine.http!.port}`, h.pine.token);
	const app = new PineTui({ client, terminal: term, mode: "test" });
	apps.push(app);
	await app.start();
	const text = () => app.screen().join("\n");
	const sees = (what: string | RegExp, ms = 5000) => until(() => (typeof what === "string" ? text().includes(what) : what.test(text())), ms, `the screen to show ${what}\n--- screen ---\n${text()}`);
	const send = async (line: string) => {
		term.type(line);
		term.type(["\r"]);
		await sleep(15);
	};
	const click = async (needle: string) => {
		await sees(needle);
		const lines = app.screen();
		const y = lines.findIndex((l) => l.includes(needle));
		term.click(lines[y].lastIndexOf(needle) + 1, y);
		await sleep(15);
	};

	await send("/code running");
	await until(() => app.state().pane, 5000, "the pane to open");
	assert.deepEqual(await client.programs("main", "main"), []);
	await send(mockMsg([{ tools: [call("bash", { command: leave(303) })] }, { text: "started" }]));
	await until(async () => (await client.programs("main", "main")).length === 1, 8000, "the program that was left running");
	// It follows what the agent does, like the other views.
	await sees("● sleep 303");
	await sees(/running for \d+ s/);
	await click("■ stop");
	await until(async () => (await client.programs("main", "main")).length === 0, 6000, "the program to be stopped");
	await until(() => !text().includes("● sleep 303"), 5000, "its line to go");
	await h.close();
});
