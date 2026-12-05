import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildProgramsWindows, elapsed, grouped, parseWindowsSnapshot, Programs, WINDOWS_SOURCE, windowsGroups, type WinRow } from "../src/programs.ts";
import { sandboxAvailable } from "../src/security.ts";
import { programName, since } from "../src/util.ts";
import { harness, mockMsg, notesOf, until } from "./support/harness.ts";

const owner = { trust: "owner" as const };
/** Without a sandbox an agent of the owner's works with the owner's account (auto), as on Windows today: programs are found the same way. */
const windows = process.platform === "win32";
const everywhere = { skip: !sandboxAvailable() && !windows };
const call = (name: string, args: any) => ({ name, args });
/** A long-lived Node child: native Win32 binary on Windows (populates Win32 PEB PINE_GROUP unlike MSYS2 sleep.exe) and portable everywhere. */
const nodeBin = process.execPath.replace(/\\/g, "/");
const leave = (ms: number) => `nohup "${nodeBin}" -e "setTimeout(() => {}, ${ms})" >/dev/null 2>&1 &`;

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

test("programs: Windows helper compiles as GUI subsystem (no console) and lists current process", { skip: process.platform !== "win32" && "Windows only" }, (t) => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pine-prog-win-"));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));

	// Real helper compiles as IMAGE_SUBSYSTEM_WINDOWS_GUI (2), never CUI (3), so it never flashes a console window.
	const exe = buildProgramsWindows(path.join(dir, "helper"));
	const pe = fs.readFileSync(exe);
	const peOffset = pe.readUInt32LE(0x3c);
	const subsystem = pe.readUInt16LE(peOffset + 24 + 68);
	assert.equal(subsystem, 2, `expected IMAGE_SUBSYSTEM_WINDOWS_GUI (2), got ${subsystem}`);
	const selfSnap = parseWindowsSnapshot(execFileSync(exe, ["list"], { encoding: "utf8", windowsHide: true }));
	assert.ok(selfSnap.rows.some((r) => r.pid === process.pid), "helper lists current process");
});

test("programs: what a command leaves running is listed for its conversation, the agent is told, and the owner or the agent stops it", everywhere, async (t) => {
	// The agent as pine ships it: with the owner's account, so that a server of its own can listen.
	const h = await harness({ pine: { defaults: { mode: undefined }, http: { port: 0 } }, agents: { main: {} } });
	const list = (session = "main") => h.pine.agents.programsOf("main", session);
	t.after(async () => {
		for (const session of ["main", "other"]) for (const p of list(session)) h.pine.agents.stopProgram("main", session, p.id);
		await h.close();
	});
	const run = (steps: any[], session?: string) => h.pine.agents.run({ agent: "main", prompt: mockMsg(steps), ...(session ? { session } : {}), ...owner });
	const server = `nohup "${nodeBin}" -e "require('http').createServer().listen(0, '127.0.0.1')" >/dev/null 2>&1 &`;

	// A command that ends leaves nothing; one that puts a program into the background leaves that.
	await run([{ tools: [call("bash", { command: "echo done" })] }]);
	assert.deepEqual(list(), []);
	await run([{ tools: [call("bash", { command: server })] }, { tools: [call("bash", { command: leave(301000) })] }]);
	await until(() => list().length === 2 && list().some((p) => p.ports.length === 1), 8000, "both programs, one of them listening");
	const [web, sleeper] = [list().find((p) => p.ports.length)!, list().find((p) => !p.ports.length)!];
	assert.ok(web.command.includes("createServer") && web.ports[0] > 0 && (web.processes === 1 || windows), JSON.stringify(web));
	assert.ok(sleeper.command.includes("301000"), JSON.stringify(sleeper));
	assert.deepEqual(list("other"), [], "another conversation has none of it");

	// The agent knows without looking, and has a tool for it.
	await run([{ tools: [call("stop_program", {})] }, { tools: [call("stop_program", { id: sleeper.id }), call("stop_program", { id: 1 })] }]);
	const note = notesOf(h.mock.state.requests.at(-1)).join("\n");
	assert.ok(note.includes("Programs your commands left running") && note.includes("301000") && note.includes(`port ${web.ports[0]}`) && note.includes(`(id ${sleeper.id})`), note);
	const out = h.toolResults().slice(-3);
	assert.ok(out[0].includes(`id ${web.id}`) && out[0].includes("301000"), out[0]);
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
	await run([{ tools: [call("bash", { command: leave(302000) })] }], "other");
	await until(() => list("other").length === 1, 8000, "the program of the other conversation");
	await h.pine.agents.resetSession("main", "other");
	await until(() => list("other").length === 0, 5000, "the program of the reset conversation to be gone");
});
