import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { applySetting, checkSetting } from "../src/admin.ts";
import { capCaches, emptyTrash, nameIn, removeOld, rollLog, toTrash } from "../src/cleanup.ts";
import { cleanupOf, ConfigError, loadConfig, sweepFolder } from "../src/config.ts";
import { Notices } from "../src/notices.ts";
import { sandboxAvailable } from "../src/security.ts";
import { compact, openDb } from "../src/store.ts";
import net from "node:net";
import { harness, mockMsg, until } from "./support/harness.ts";

const DAY = 86_400_000;
const owner = { trust: "owner" as const };
const call = (name: string, args: any = {}) => ({ name, args });

/** A port nothing listens on, for a source of the test's own. */
const freePort = () =>
	new Promise<number>((resolve) => {
		const srv = net.createServer();
		srv.listen(0, "127.0.0.1", () => {
			const { port } = srv.address() as net.AddressInfo;
			srv.close(() => resolve(port));
		});
	});

/** A folder of the test's own, gone with the test. */
function scratch(t: { after(fn: () => void): void }, where = os.tmpdir()): string {
	const dir = fs.realpathSync(fs.mkdtempSync(path.join(where, "pine-cleanup-")));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	return dir;
}

/** pine's database in a folder of the test's own. It is closed before the folder goes: after-hooks run in the order they
 * were added, and Windows does not remove a folder with an open file in it. */
function scratchDb(t: { after(fn: () => void): void }): { dir: string; db: ReturnType<typeof openDb> } {
	const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pine-cleanup-")));
	const db = openDb(dir);
	t.after(() => {
		db.close();
		fs.rmSync(dir, { recursive: true, force: true });
	});
	return { dir, db };
}

/** Write a file and say it was last written `days` ago. */
function aged(file: string, days: number, content: string | Buffer = "x"): void {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, content);
	const at = new Date(Date.now() - days * DAY);
	fs.utimesSync(file, at, at);
}

test("cleanup: the log keeps its newer half, from the start of a line", (t) => {
	const dir = scratch(t);
	const file = path.join(dir, "pine.log");
	const lines = Array.from({ length: 3000 }, (_, i) => `line ${String(i).padStart(4, "0")} ${"x".repeat(60)}`);
	fs.writeFileSync(file, `${lines.join("\n")}\n`);
	assert.equal(rollLog(file, 10), false, "under its cap it stays as it is");
	assert.equal(rollLog(file, 0.1), true);
	const kept = fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
	assert.ok(fs.statSync(file).size <= 0.05 * 1024 * 1024 + 80, "half the cap is left");
	assert.match(kept[0], /^line \d{4} x+$/, "it begins with a whole line");
	assert.equal(kept.at(-1), lines.at(-1), "the newest line is the last");
	// The log is appended to by its path: the next line goes into the new file.
	fs.appendFileSync(file, "after\n");
	assert.equal(fs.readFileSync(file, "utf8").trimEnd().split("\n").at(-1), "after");
	assert.deepEqual(fs.readdirSync(dir), ["pine.log"]);
});

test("cleanup: the database gives back what deleted events held", (t) => {
	const { dir, db } = scratchDb(t);
	const add = db.prepare("INSERT INTO events (ts, topic, source, payload) VALUES (?, 't', 's', ?)");
	for (let i = 0; i < 4000; i++) add.run(1, "p".repeat(2000));
	assert.equal(compact(db), false, "nothing is free yet");
	db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
	const full = fs.statSync(path.join(dir, "pine.db")).size;
	db.prepare("DELETE FROM events").run();
	assert.equal(compact(db), true);
	assert.ok(fs.statSync(path.join(dir, "pine.db")).size < full / 4, "the file is smaller");
});

test("cleanup: old files go from a folder; what is new, kept, or behind a link stays", async (t) => {
	const base = scratch(t);
	const outside = scratch(t);
	aged(path.join(outside, "victim.txt"), 30);
	const dir = path.join(base, "tmp");
	aged(path.join(dir, "old.txt"), 10);
	aged(path.join(dir, "new.txt"), 0);
	aged(path.join(dir, "deep", "er", "old.txt"), 10);
	aged(path.join(dir, "mixed", "old.txt"), 10);
	aged(path.join(dir, "mixed", "new.txt"), 0);
	aged(path.join(dir, "background", "running.log"), 10);
	// A link to a folder elsewhere: what lies there is not the folder's.
	fs.symlinkSync(outside, path.join(dir, "elsewhere"));

	assert.equal(await removeOld(base, dir, 0), 0, "0 days is never");
	assert.equal(await removeOld(base, dir, 3, [path.join(dir, "background", "running.log")]), 3);
	assert.deepEqual(fs.readdirSync(dir).sort(), ["background", "elsewhere", "mixed", "new.txt"], "an emptied folder goes too");
	assert.deepEqual(fs.readdirSync(path.join(dir, "mixed")), ["new.txt"]);
	assert.ok(fs.existsSync(path.join(dir, "background", "running.log")), "what is named to stay stays, whatever its age");
	assert.ok(fs.existsSync(path.join(outside, "victim.txt")), "nothing behind a link is touched");

	// A folder that is itself a link out of its base is not swept at all.
	fs.symlinkSync(outside, path.join(base, "out"));
	assert.equal(await removeOld(base, path.join(base, "out"), 3), 0);
	assert.ok(fs.existsSync(path.join(outside, "victim.txt")));
});

test("cleanup: caches above their cap lose the ones written longest ago, and nothing that is no cache", async (t) => {
	const home = scratch(t);
	const mb = (n: number) => Buffer.alloc(n * 1024 * 1024);
	aged(path.join(home, ".npm", "_cacache", "blob"), 20, mb(2));
	aged(path.join(home, ".cache", "pip", "wheel"), 10, mb(1));
	aged(path.join(home, ".cache", "browser", "build"), 1, mb(1));
	aged(path.join(home, "notes.txt"), 40, mb(1));
	aged(path.join(home, "tmp", "big"), 40, mb(1));

	assert.equal(await capCaches(home, 0), 0, "0 is no limit");
	assert.equal(await capCaches(home, 8), 0, "under the cap nothing goes");
	assert.equal(await capCaches(home, 2), 2 * 1024 * 1024, "the oldest went, and then it fits");
	assert.ok(!fs.existsSync(path.join(home, ".npm")));
	assert.ok(fs.existsSync(path.join(home, ".cache", "pip", "wheel")) && fs.existsSync(path.join(home, ".cache", "browser", "build")));
	assert.equal(await capCaches(home, 1), 1024 * 1024);
	assert.deepEqual(fs.readdirSync(path.join(home, ".cache")), ["browser"], "the one written last is the one that stays");
	assert.ok(fs.existsSync(path.join(home, "notes.txt")) && fs.existsSync(path.join(home, "tmp", "big")), "only caches are capped");
});

test("cleanup: tidied files wait in the workspace's trash, where they lay, and go when their time is up", async (t) => {
	const ws = scratch(t);
	const outside = scratch(t);
	aged(path.join(ws, "audio", "a.mp3"), 5);
	aged(path.join(ws, "audio", "b.mp3"), 5);
	aged(path.join(ws, "report.pdf"), 5);
	aged(path.join(outside, "victim.txt"), 5);
	fs.symlinkSync(path.join(outside, "victim.txt"), path.join(ws, "pointer"));

	assert.throws(() => nameIn(ws, "nothing.txt"), /there is no nothing\.txt/);
	assert.throws(() => nameIn(ws, "../x"), /not a name in the workspace/);
	assert.throws(() => nameIn(ws, ""), /a path from the top/);
	const at = Date.now() - 3 * DAY;
	const where = await toTrash(ws, [nameIn(ws, "audio/a.mp3"), nameIn(ws, "report.pdf"), nameIn(ws, "pointer")], at);
	assert.equal(where, `.trash/${at}`);
	assert.deepEqual(fs.readdirSync(ws).sort(), [".trash", "audio"]);
	assert.ok(fs.existsSync(path.join(ws, where, "audio", "a.mp3")) && fs.existsSync(path.join(ws, where, "report.pdf")), "each lies in the trash where it lay in the workspace");
	assert.ok(fs.lstatSync(path.join(ws, where, "pointer")).isSymbolicLink() && fs.existsSync(path.join(outside, "victim.txt")), "a link is moved itself, not what it points at");

	assert.equal(await emptyTrash(ws, 7), 0, "three days are not seven");
	assert.equal(await emptyTrash(ws, 2), 1);
	assert.deepEqual(fs.readdirSync(path.join(ws, ".trash")), []);
	assert.ok(fs.existsSync(path.join(outside, "victim.txt")));

	// A trash that is a link somewhere else takes nothing.
	fs.rmSync(path.join(ws, ".trash"), { recursive: true });
	fs.symlinkSync(outside, path.join(ws, ".trash"));
	await assert.rejects(toTrash(ws, [nameIn(ws, "audio/b.mp3")]), /is not a folder; nothing was moved/);
	assert.ok(fs.existsSync(path.join(ws, "audio", "b.mp3")));
	assert.deepEqual(fs.readdirSync(outside), ["victim.txt"]);
});

test("cleanup: pine.json and an agent's own file say what goes; the old names are still read, and what is no number is refused", async (t) => {
	const h = await harness({ pine: { limits: { conversationDays: 3, eventRetentionDays: 9 }, cleanup: { cacheMb: 50 } }, agents: { main: {}, voice: { agent: { cleanup: { conversationDays: 1, tidy: "ask", idleDays: 30, folders: { "audio/": 2 } } } } } } as any);
	t.after(() => h.close());
	const cfg = h.pine.cfg;
	assert.deepEqual([cfg.cleanup.conversationDays, cfg.cleanup.eventDays, cfg.cleanup.cacheMb, cfg.cleanup.runDays, cfg.cleanup.worktreeDays], [3, 9, 50, 7, 7]);
	assert.deepEqual([cfg.cleanup.reviewDays, cfg.cleanup.tidy, cfg.cleanup.idleDays, cfg.cleanup.receivedDays], [7, "auto", 14, 7]);
	assert.deepEqual(cleanupOf(cfg, cfg.agents.main), { conversationDays: 3, runDays: 7, scratchDays: 7, cacheMb: 50, trashDays: 7, idleDays: 14, receivedDays: 7, tidy: "auto", folders: {}, protect: [] });
	assert.deepEqual(cleanupOf(cfg, cfg.agents.voice), { conversationDays: 1, runDays: 7, scratchDays: 7, cacheMb: 50, trashDays: 7, idleDays: 30, receivedDays: 7, tidy: "ask", folders: { audio: 2 }, protect: [] });
	assert.deepEqual([sweepFolder("out/sound"), sweepFolder("../x"), sweepFolder("/etc"), sweepFolder("."), sweepFolder(".trash/x"), sweepFolder("")], ["out/sound", undefined, undefined, undefined, undefined, undefined]);

	const file = path.join(h.home, "pine.json");
	const raw = JSON.parse(fs.readFileSync(file, "utf8"));
	fs.writeFileSync(file, JSON.stringify({ ...raw, cleanup: { cacheMb: "lots", sweep: 1, logMb: 0, tidy: "sometimes" } }));
	assert.throws(() => loadConfig(h.home), (e: unknown) => e instanceof ConfigError && /cleanup\.tidy is one of auto, ask, off/.test(e.message) && /cleanup\.cacheMb is a number/.test(e.message) && /cleanup\.sweep is not a setting/.test(e.message) && /cleanup\.logMb is above 0/.test(e.message));
	fs.writeFileSync(file, JSON.stringify(raw));
	const agentFile = path.join(h.home, "agents", "voice", "agent.json");
	fs.writeFileSync(agentFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(agentFile, "utf8")), cleanup: { eventDays: 3, folders: { "../outside": 1, ok: 0 } } }));
	assert.throws(() => loadConfig(h.home), (e: unknown) => e instanceof ConfigError && /cleanup\.eventDays is not a setting of an agent/.test(e.message) && /"\.\.\/outside" is not a folder of the workspace/.test(e.message) && /"ok" needs a number of days above 0/.test(e.message));
});

test("cleanup: the owner sets it for all agents and for one; an agent's own number decides when its conversations go", async (t) => {
	const h = await harness({ pine: { main: "main" }, agents: { main: {}, voice: { files: { "skills/x/SKILL.md": "---\nname: x\ndescription: d\n---\nx" }, agent: { skills: ["workspace/skills"] } } } } as any);
	t.after(() => h.close());
	const cfg = h.pine.cfg;
	const m = h.pine.agents;

	applySetting(cfg, checkSetting(cfg, "cleanup.cacheMb", "200", []));
	assert.equal(cfg.cleanup.cacheMb, 200);
	assert.equal(JSON.parse(fs.readFileSync(path.join(h.home, "pine.json"), "utf8")).cleanup.cacheMb, 200);
	assert.throws(() => checkSetting(cfg, "cleanup.eventDays", "0", []), /whole number from 1/);
	applySetting(cfg, checkSetting(cfg, "cleanup.cacheMb", "default", []));
	assert.equal(cfg.cleanup.cacheMb, 1024);

	const done = await m.updateAgent("voice", { cleanup: { conversationDays: 2, trashDays: "0", folders: { audio: 1 } } });
	assert.match(done.lines.join("\n"), /Delete unused conversations: 7 days \(default\) -> 2 days/);
	assert.match(done.lines.join("\n"), /Empty trash after: 7 days \(default\) -> 0 \(delete immediately\)/);
	assert.match(done.warnings.join("\n"), /all files in audio are deleted permanently/);
	assert.deepEqual(cfg.agents.voice.cleanup, { conversationDays: 2, trashDays: 0, folders: { audio: 1 }, protect: [] });
	await assert.rejects(m.updateAgent("voice", { cleanup: { folders: { "..": 1 } } }), /not a folder of the workspace/);
	await assert.rejects(m.updateAgent("voice", { cleanup: { folders: { skills: 1 } } }), /holds skills of the agent's/);
	await assert.rejects(m.updateAgent("voice", { cleanup: { eventDays: 1 } }), /no cleanup setting "eventDays" for an agent/);
	await assert.rejects(m.updateAgent("voice", { cleanup: { cacheMb: -1 } }), /a number from 0/);

	// Three days without a word: gone for the agent that keeps two, kept by the one that keeps seven.
	for (const agent of ["main", "voice"]) await m.run({ agent, session: "old", prompt: "x", ...owner });
	(h.pine.tasks as any).db.prepare("UPDATE tasks SET created = ?").run(Date.now() - 3 * DAY);
	assert.deepEqual([typeof m.conversations("voice").find((c) => c.session === "old")!.expires, m.conversations("voice").find((c) => c.session === "old")!.expires! < Date.now(), m.conversations("main").find((c) => c.session === "old")!.expires! > Date.now()], ["number", true, true]);
	assert.equal((await m.tidy()).conversations, 1);
	assert.deepEqual([m.conversations("voice").some((c) => c.session === "old"), m.conversations("main").some((c) => c.session === "old")], [false, true]);

	await m.updateAgent("voice", { cleanup: { conversationDays: "default", trashDays: "default", folders: {} } });
	assert.deepEqual(cfg.agents.voice.cleanup, { folders: {}, protect: [] });
	assert.equal(JSON.parse(fs.readFileSync(path.join(h.home, "agents", "voice", "agent.json"), "utf8")).cleanup, undefined, "nothing of its own is left in its file");
});

test("cleanup: what a sub-agent did step by step goes with its task, or when its time is up", async (t) => {
	const h = await harness({ pine: { cleanup: { runDays: 5 } }, agents: { main: {} } } as any);
	t.after(() => h.close());
	const m = h.pine.agents;
	const runs = path.join(h.home, "agents", "main", "sessions", "_tasks");
	await m.tidy();
	// Two one-off runs, and a conversation that started a third.
	const a = await m.run({ agent: "main", session: "new", prompt: "one", ...owner });
	const b = await m.run({ agent: "main", session: "new", prompt: "two", ...owner });
	const talk = await m.run({ agent: "main", session: "talk", prompt: "x", ...owner });
	const c = await m.run({ agent: "main", session: "new", prompt: "three", parent: h.pine.tasks.get(talk.id), ...owner } as any);
	fs.mkdirSync(path.join(runs, "999999"));
	assert.deepEqual(fs.readdirSync(runs).sort(), [String(a.id), String(b.id), String(c.id), "999999"].sort());

	// What a taken-back message's tasks did waits with them for a redo.
	fs.mkdirSync(path.join(runs, "888888"));
	(h.pine as any).agents.kv.set("undone:main:talk", [{ task: 888887, rows: [{ id: 888888 }], marks: {} }]);
	assert.equal(m.tidyRuns(h.pine.cfg.agents.main), 1, "a folder no task has goes");
	assert.ok(fs.existsSync(path.join(runs, "888888")));
	(h.pine as any).agents.kv.set("undone:main:talk", null);
	assert.equal(m.tidyRuns(h.pine.cfg.agents.main), 1, "the redo is off: it goes too");
	(h.pine.tasks as any).db.prepare("UPDATE tasks SET finished = ? WHERE id = ?").run(Date.now() - 6 * DAY, a.id);
	assert.equal(m.tidyRuns(h.pine.cfg.agents.main), 1, "six days are more than five");
	assert.deepEqual(fs.readdirSync(runs).sort(), [String(b.id), String(c.id)].sort());
	assert.ok(h.pine.tasks.get(a.id), "its answer stays in the list");

	// Removed with the conversation that started it.
	await m.removeSession("main", "talk");
	assert.deepEqual(fs.readdirSync(runs), [String(b.id)]);

	h.pine.cfg.cleanup.runDays = 0;
	(h.pine.tasks as any).db.prepare("UPDATE tasks SET finished = ? WHERE id = ?").run(Date.now() - 600 * DAY, b.id);
	assert.equal(m.tidyRuns(h.pine.cfg.agents.main), 0, "0 keeps them as long as their task");
});

test("cleanup: an agent's temp files, the workspace folders named for it and its trash go by its settings, and nothing else in its workspace", async (t) => {
	const h = await harness({ agents: { main: {}, voice: { agent: { cleanup: { scratchDays: 2, trashDays: 1, folders: { audio: 3 } } }, files: { "MEMORY.md": "the intro is audio/intro.mp3", "audio/intro.mp3": "new" } } } } as any);
	t.after(() => h.close());
	const ws = h.workspace("voice");
	const tmp = path.join(h.home, "sandbox", "voice", "tmp");
	// (The tidying of the start is over before anything old is put there.)
	await h.pine.agents.tidy();
	aged(path.join(tmp, "old.wav"), 5);
	aged(path.join(tmp, "fresh.wav"), 0);
	aged(path.join(ws, "audio", "said-last-week.mp3"), 8);
	aged(path.join(ws, "old-report.pdf"), 400);
	aged(path.join(ws, ".trash", String(Date.now() - 2 * DAY), "gone.txt"), 2);
	aged(path.join(ws, ".trash", String(Date.now()), "just-now.txt"), 0);

	assert.deepEqual(await h.pine.agents.tidyAgent(h.pine.cfg.agents.voice), { scratch: 1, caches: 0, folders: 1, trash: 1 });
	assert.deepEqual(fs.readdirSync(tmp), ["fresh.wav"]);
	assert.deepEqual(fs.readdirSync(path.join(ws, "audio")), ["intro.mp3"]);
	assert.ok(fs.existsSync(path.join(ws, "old-report.pdf")), "what lies in the workspace outside the named folders is the agent's to keep, however old");
	assert.equal(fs.readdirSync(path.join(ws, ".trash")).length, 1);
	// The other agent has none of these settings: its files stay.
	aged(path.join(h.workspace("main"), "audio", "old.mp3"), 50);
	assert.deepEqual(await h.pine.agents.tidyAgent(h.pine.cfg.agents.main), { scratch: 0, caches: 0, folders: 0, trash: 0 });
	assert.ok(fs.existsSync(path.join(h.workspace("main"), "audio", "old.mp3")));

	const st = await h.pine.agents.storage();
	const voice = st.agents.find((x) => x.id === "voice")!;
	assert.deepEqual([voice.own.sort(), voice.cleanup.folders, voice.scratch > 0, voice.trash > 0, voice.workspace > 0], [["folders", "scratchDays", "trashDays"], { audio: 3 }, true, true, true]);
	assert.equal(st.total, Object.values(st.pine).reduce((x, y) => x + y, 0) + st.agents.reduce((n, x) => n + x.conversations + x.runs + x.workspace + x.trash + x.scratch + x.caches + x.home, 0));
	assert.equal(await h.pine.agents.clearStorage("voice", "scratch") > 0, true);
	assert.deepEqual(fs.readdirSync(tmp), []);
});

test("cleanup: where the owner is asked, the main agent looks at a workspace by name and takes away only what is there and not the agent's own, after the owner's yes", async (t) => {
	const h = await harness({
		pine: { main: "main" },
		agents: {
			main: {},
			voice: { files: { "MEMORY.md": "The jingle is jingle.mp3. Keep it.", "jingle.mp3": "j", "said/one.mp3": "1", "said/two.mp3": "22", "report.pdf": "pdf", "skills/x/SKILL.md": "---\nname: x\ndescription: d\n---\nx" }, agent: { skills: ["workspace/skills"], cleanup: { tidy: "ask" } } },
		},
	} as any);
	t.after(() => h.close());
	const asked: any[] = [];
	let yes = true;
	h.pine.bus.subscribe("approval/requested", (e) => {
		asked.push(e.payload);
		h.pine.approvals.decide((e.payload as any).id, yes, "test");
	});
	const as = (agent: string, session: string) => async (...tools: any[]) => {
		await h.pine.agents.run({ agent, session, prompt: mockMsg([{ tools }]), ...owner });
		return h.toolResults().slice(-tools.length);
	};
	const main = as("main", "tidy");
	const ws = h.workspace("voice");
	// The agent read one of them in a conversation that is kept, and spoke of "said" as a word, not as a folder.
	await h.pine.agents.run({ agent: "voice", session: "talk", prompt: mockMsg([{ tools: [call("read", { path: "report.pdf" })] }, { text: "As I said, the old-jingle.mp3 is gone." }]), ...owner });

	let [out] = await main(call("workspace_files", { agent: "voice" }));
	assert.match(out, /The workspace of voice: \d+ files/);
	assert.match(out, /^MEMORY\.md .* STAYS: one of the agent's own files/m);
	assert.match(out, /^skills\/ .* STAYS: a skill folder of the agent's$/m);
	assert.match(out, /^jingle\.mp3 .* named in MEMORY\.md$/m, "named by its memory, and not used: old-jingle.mp3 is another name");
	assert.match(out, /^report\.pdf .* · voice used it in 1 conversation that is kept, last today$/m);
	assert.match(out, /^said\/ {2}folder, 2 files, 3 bytes.* nothing pine knows of names it/m);
	assert.match(out, /voice has to say what it no longer needs: call this again with "ask": true\. Your owner confirms what goes/);
	assert.match(h.pine.agents.conversations("main").find((c) => c.session === "tidy")!.outside ?? "", /names of the files in the workspace of voice/, "names are the agent's, and what it read may have chosen them");
	[out] = await main(call("workspace_files", { agent: "voice", folder: "said" }));
	assert.match(out, /^said\/two\.mp3 {2}2 bytes/m);
	assert.equal(asked.length, 0, "looking asks nobody");

	// A name that is not there (a list written from memory), the agent's own file, its skills: refused before anybody is asked.
	[out] = await main(call("clean_workspace", { agent: "voice", remove: ["said/one.mp3", "said/three.mp3"] }));
	assert.match(out, /Nothing was removed\. These are not in the workspace of voice: said\/three\.mp3/);
	[out] = await main(call("clean_workspace", { agent: "voice", remove: ["MEMORY.md"] }));
	assert.match(out, /These stay whatever is asked: MEMORY\.md \(one of the agent's own files\)/);
	[out] = await main(call("clean_workspace", { agent: "voice", remove: ["skills/x/SKILL.md"] }));
	assert.match(out, /in a skill folder of the agent's/);
	[out] = await main(call("clean_workspace", { agent: "voice", remove: ["../main"] }));
	assert.match(out, /not a name in the workspace/);
	assert.equal(asked.length, 0);
	assert.deepEqual(fs.readdirSync(path.join(ws, "said")).sort(), ["one.mp3", "two.mp3"]);

	// The owner says no: nothing moves.
	yes = false;
	[out] = await main(call("clean_workspace", { agent: "voice", remove: ["said"], why: "old recordings voice says it does not need" }));
	assert.match(out, /nothing was removed/);
	assert.equal(asked.length, 1);
	assert.match(asked[0].summary, /tidy the workspace of voice: take away 1 file or folder, 3 bytes in all\nsaid\/ {2}\(folder, 2 files\) {2}3 bytes\nThey go into the trash of that workspace \(\.trash\) and are deleted for good after 7 days/);
	assert.match(asked[0].why, /The reason given: old recordings voice says it does not need.*this conversation has read outside content/);
	assert.equal(asked[0].tainted, true);
	assert.ok(fs.existsSync(path.join(ws, "said", "one.mp3")));

	// Yes: into the trash, where they lay.
	yes = true;
	[out] = await main(call("clean_workspace", { agent: "voice", remove: ["said/", "said/one.mp3", "report.pdf"] }));
	assert.match(out, /Your owner confirmed it\. 2 files or folders \(6 bytes\) are in \.trash\/\d+ of the workspace of voice now/);
	const batch = fs.readdirSync(path.join(ws, ".trash"))[0];
	assert.deepEqual(fs.readdirSync(path.join(ws, ".trash", batch)).sort(), ["report.pdf", "said"]);
	assert.deepEqual(fs.readdirSync(ws).sort(), [".trash", "MEMORY.md", "jingle.mp3", "skills"].sort().filter((n) => fs.existsSync(path.join(ws, n))));
	[out] = await main(call("workspace_files", { agent: "voice" }));
	assert.doesNotMatch(out, /^\.trash/m);
	assert.match(out, /Its trash \(\.trash\) holds 3 files/);
	[out] = await main(call("clean_workspace", { agent: "voice", remove: [`.trash/${batch}/report.pdf`] }));
	assert.match(out, /in the trash already/);

	// An agent whose trash keeps nothing: the owner is told that this cannot be undone.
	await h.pine.agents.updateAgent("voice", { cleanup: { trashDays: 0 } });
	[out] = await main(call("clean_workspace", { agent: "voice", remove: ["jingle.mp3"] }));
	assert.match(asked.at(-1).summary, /DELETED at once/);
	assert.ok(!fs.existsSync(path.join(ws, "jingle.mp3")) && fs.readdirSync(path.join(ws, ".trash")).length === 1);

	// What takes how much, and what goes by itself for whom.
	[out] = await main(call("storage"));
	assert.match(out, /^pine's home holds /);
	assert.match(out, /^- voice: .* workspace \S+ \S+ · trash \S+ \S+ · temp files/m);
	assert.match(out, /removed by itself: unused conversations after 7 days · sub-agent records after 7 days · temp files after 7 days · caches above 1024 MB · trash at once \(its own\) · received files after 7 days\n {4}its workspace is tidied: with your owner's yes to each list \(its own\)/);

	// These are the main agent's alone.
	await h.pine.agents.run({ agent: "voice", prompt: "hello", ...owner });
	const offered = JSON.stringify(h.mock.state.requests.at(-1));
	assert.ok(!offered.includes("clean_workspace") && !offered.includes("workspace_files"));
	assert.match(await h.about("clean_workspace"), /exactly as workspace_files lists them/);
});

test("cleanup: with automatic tidying nobody is asked, and only what the agent itself released and nothing has used since goes", { skip: process.platform === "win32" && "a file is named with a colon, which Windows does not take" }, async (t) => {
	const h = await harness({ pine: { main: "main" }, agents: { main: { files: { "mine.txt": "m" } }, voice: { files: { "MEMORY.md": "The price list is noted.pdf. The intro is old/intro.mp3.", "AGENTS.md": "# Voice\n\nSpeaks. Put every sound you make into old/." } } } } as any);
	t.after(() => h.close());
	const asked: any[] = [];
	h.pine.bus.subscribe("approval/requested", (e) => {
		asked.push(e.payload);
		h.pine.approvals.decide((e.payload as any).id, true, "test");
	});
	const as = (agent: string, session: string) => async (...tools: any[]) => {
		await h.pine.agents.run({ agent, session, prompt: mockMsg([{ tools }]), ...owner });
		return h.toolResults().slice(-tools.length);
	};
	const main = as("main", "tidy");
	const voice = as("voice", "work");
	const ws = h.workspace("voice");
	await h.pine.agents.tidy();
	for (const name of ["old/a.mp3", "old/b.mp3", "old/intro.mp3", "noted.pdf", "keep.csv", "unreleased.txt", "late.txt", "seen.txt", "stale.log", "notes.txt", "used.txt", "@@REF:review@@"]) aged(path.join(ws, name), 30);
	aged(path.join(ws, "fresh.mp3"), 0);
	aged(path.join(ws, "old", "today.mp3"), 0);
	// In a conversation that is kept, the agent uses one of them; a little later it says, in another run, that it can go.
	await voice(call("read", { path: "used.txt" }));

	// The agent says it itself, of files that are there; what it keeps and its own files never go.
	let [out] = await as("voice", "later")(call("release_files", { remove: ["old/", "fresh.mp3", "noted.pdf", "late.txt", "seen.txt", "used.txt", "nothing.txt", "MEMORY.md", "keep.csv"], keep: ["keep.csv"] }));
	assert.match(out, /^Noted\. No longer needed: old, fresh\.mp3, noted\.pdf, late\.txt, seen\.txt, used\.txt\. Relied on, and left alone: keep\.csv\. Not noted: nothing\.txt \(there is no nothing\.txt in the workspace\); MEMORY\.md \(one of the agent's own files: it always stays\)\..* Nothing was deleted\.$/);
	assert.ok(fs.existsSync(path.join(ws, "old", "a.mp3")), "saying so deletes nothing");
	// One it released is written again, another is read again.
	fs.writeFileSync(path.join(ws, "late.txt"), "changed");
	fs.utimesSync(path.join(ws, "seen.txt"), new Date(Date.now() + 3_600_000), new Date(Date.now() - 30 * DAY));

	[out] = await main(call("clean_workspace", { agent: "voice", remove: ["old", "fresh.mp3", "noted.pdf", "late.txt", "seen.txt", "used.txt", "unreleased.txt"] }));
	assert.equal(asked.length, 0, "nobody is asked");
	assert.match(out, /^Nobody was asked: tidying is automatic for voice\. 2 files or folders \(2 bytes\) are in \.trash\/\d+ of the workspace of voice now and deleted for good in 7 days\./);
	// A released folder is its old files: the one written today stays in it, and so does the one its memory names,
	// although its instructions name the folder as the place for every sound it makes.
	assert.match(out, /^Taken: old\/a\.mp3, old\/b\.mp3$/m);
	assert.match(out, /^- old\/ \(1 file in it\): MEMORY\.md of voice still names it$/m);
	assert.match(out, /^- old\/ \(1 file in it\): it was last written or used less than a day ago, and goes only after 14 days without$/m);
	assert.ok(fs.existsSync(path.join(ws, "old", "intro.mp3")) && fs.existsSync(path.join(ws, "old", "today.mp3")));
	// Used in a conversation shortly before the run that released it: that is a use, not the review.
	assert.match(out, /^- used\.txt: it was last written or used less than a day ago, and goes only after 14 days without$/m);
	assert.match(out, /^- fresh\.mp3: it was last written or used less than a day ago, and goes only after 14 days without$/m);
	assert.match(out, /^- noted\.pdf: MEMORY\.md of voice still names it$/m);
	assert.match(out, /^- late\.txt: it was changed after voice released it$/m);
	assert.match(out, /^- seen\.txt: it was used after voice released it$/m);
	assert.match(out, /^- unreleased\.txt: voice has not said that it no longer needs it$/m);
	const batch = fs.readdirSync(path.join(ws, ".trash"))[0];
	assert.deepEqual(fs.readdirSync(path.join(ws, ".trash", batch, "old")).sort(), ["a.mp3", "b.mp3"]);
	for (const name of ["fresh.mp3", "noted.pdf", "late.txt", "seen.txt", "used.txt", "unreleased.txt", "keep.csv"]) assert.ok(fs.existsSync(path.join(ws, name)), `${name} stays`);
	[out] = await main(call("clean_workspace", { agent: "voice", remove: ["keep.csv"] }));
	assert.match(out, /These stay whatever is asked: keep\.csv \(voice said it relies on it\)/);
	[out] = await main(call("clean_workspace", { agent: "voice", remove: ["unreleased.txt"] }));
	assert.match(out, /^Nothing was removed from the workspace of voice\.\nLeft where it is, and why:/);

	// pine asks the agent itself, in its own words and with the names of its own files: nothing of the main agent's
	// conversation reaches it, so nobody is asked although that conversation has read outside content by now.
	h.mock.state.scripts.review = [{ tools: [call("release_files", { remove: ["stale.log", "ghost.log"], keep: ["notes.txt"] })] }, { text: "I went through them." }];
	[out] = await main(call("workspace_files", { agent: "voice" }), call("workspace_files", { agent: "voice", ask: true }));
	assert.equal(asked.length, 0);
	const told = h.pine.tasks.list({ agent: "voice", limit: 50 }).find((x: any) => x.prompt.startsWith("[from pine] Your workspace is being tidied"));
	assert.ok(told && /^stale\.log {2}\S+ \S+, written 30 days ago$/m.test(told.prompt) && !told.prompt.includes("MEMORY.md"), "it is shown its own files that could go, with pine's words");
	const [, after] = h.toolResults().slice(-2);
	assert.match(after, /^stale\.log .* · voice said it can go, today$/m);
	assert.match(after, /^notes\.txt .* · STAYS: voice said it relies on it$/m);
	assert.match(after, /voice went through its files\. What it said of each stands in the list\. Its own words: I went through them\./);
	assert.match(after, /clean_workspace takes a file without a question when voice said it can go and nothing wrote or used it for 14 days/);
	[out] = await main(call("clean_workspace", { agent: "voice", remove: ["stale.log"] }));
	assert.match(out, /^Taken: stale\.log$/m);
	assert.equal(asked.length, 0);

	// What it released in a conversation that had read outside content does not go without the owner.
	[out] = await main(call("release_files", { remove: ["mine.txt"] }));
	assert.match(out, /what you released here is not removed without your owner's yes/);
	[out] = await main(call("clean_workspace", { remove: ["mine.txt"] }));
	assert.match(out, /^- mine\.txt: main released it in a conversation that had read outside content, so your owner has to say yes$/m);
	// With the owner there, the whole list can be put to them all the same.
	[out] = await main(call("clean_workspace", { agent: "voice", remove: ["unreleased.txt"], ask: true }));
	assert.equal(asked.length, 1);
	assert.match(out, /^Your owner confirmed it\. 1 file or folder/);
	assert.ok(!fs.existsSync(path.join(ws, "unreleased.txt")));

	// Switched off for an agent: nothing is taken out of its workspace, asked or not.
	await h.pine.agents.updateAgent("voice", { cleanup: { tidy: "off" } });
	[out] = await main(call("clean_workspace", { agent: "voice", remove: ["fresh.mp3"], ask: true }));
	assert.match(out, /Nothing was removed: tidying is switched off for voice/);
	assert.equal(asked.length, 1);

	// A renamed agent takes what it said along, and a removed one leaves nothing of it.
	await h.pine.agents.updateAgent("voice", { cleanup: { tidy: "default" } });
	await h.pine.agents.renameAgent("voice", "speaker");
	[out] = await main(call("workspace_files", { agent: "speaker" }));
	assert.match(out, /^keep\.csv .* · STAYS: speaker said it relies on it( ·|$)/m);
	const kv = (h.pine as any).agents.kv;
	assert.deepEqual([Boolean(kv.get("verdict:voice")), Object.keys(kv.get("verdict:speaker").kept).sort()], [false, ["keep.csv", "notes.txt"]]);
	await h.pine.agents.removeAgent("speaker");
	assert.equal(Boolean(kv.get("verdict:speaker")), false);
});

test("cleanup: in the tidying pine starts by itself nothing waits for an answer: what would ask is refused at once", async (t) => {
	const h = await harness({ pine: { main: "main" }, agents: { main: {}, voice: {}, asks: { agent: { cleanup: { tidy: "ask" } } } } } as any);
	t.after(() => h.close());
	const asked: any[] = [];
	h.pine.bus.subscribe("approval/requested", (e) => void asked.push(e.payload));
	for (const agent of ["voice", "asks"]) aged(path.join(h.workspace(agent), "old.wav"), 40);
	await h.pine.agents.releaseFiles("voice", { remove: ["old.wav"] });
	await h.pine.agents.releaseFiles("asks", { remove: ["old.wav"] });
	// The run pine starts, scripted: it asks for the owner's yes, and tries an agent whose tidying asks the owner.
	h.mock.state.scripts.tidy = [
		{ tools: [call("clean_workspace", { agent: "voice", remove: ["old.wav"], ask: true })] },
		{ tools: [call("clean_workspace", { agent: "asks", remove: ["old.wav"] })] },
		{ tools: [call("clean_workspace", { agent: "voice", remove: ["old.wav"] })] },
		{ text: "done" },
	];
	const task = h.pine.agents.submit({ agent: "main", session: "new", kind: "notify", trust: "owner", prompt: "[from pine] @@REF:tidy@@", unattended: true } as any);
	await until(() => ["done", "failed"].includes(h.pine.tasks.get(task.id)!.status), 8000, "the run to end");
	const [withAsk, asksOwner, auto] = h.toolResults().slice(-3);
	assert.match(withAsk, /Nothing was asked and nothing removed: this tidying runs with nobody there/);
	assert.match(asksOwner, /Nothing was removed: your owner confirms each tidying of the workspace of asks, and nobody is there now/);
	assert.match(auto, /^Nobody was asked: tidying is automatic for voice\./);
	assert.deepEqual(asked, [], "no question waits for an answer that will not come");
	assert.ok(fs.existsSync(path.join(h.workspace("asks"), "old.wav")) && !fs.existsSync(path.join(h.workspace("voice"), "old.wav")));
	assert.equal(h.pine.tasks.get(task.id)!.meta.unattended, true);
});

test("cleanup: pine starts the tidying of the workspaces itself when its days are up, also when it was off meanwhile, and not for nothing", async (t) => {
	const h = await harness({ pine: { main: "main" }, agents: { main: {}, voice: {}, asks: { agent: { cleanup: { tidy: "ask" } } } } } as any);
	t.after(() => h.close());
	const kv = (h.pine as any).agents.kv;
	const due = () => (h.pine.schedules as any).choresDue();
	const started = () => h.pine.tasks.list({ agent: "main", limit: 50 }).filter((x: any) => x.prompt.startsWith("[from pine] It is time to tidy the agents' workspaces"));
	// Seen for the first time, it counts from then: nothing is started at a first start.
	assert.ok(Date.now() - kv.get("chore:review") < 60_000);
	assert.equal(started().length, 0);
	for (const agent of ["voice", "asks"]) aged(path.join(h.workspace(agent), "old.wav"), 40);

	// Six days: not yet. Eight days, as after a week in which pine was off: now, once.
	kv.set("chore:review", Date.now() - 6 * DAY);
	due();
	await until(async () => true, 200);
	assert.equal(started().length, 0);
	kv.set("chore:review", Date.now() - 8 * DAY);
	due();
	await until(() => started().length === 1, 5000, "the main agent to be told to tidy");
	due();
	assert.equal(started().length, 1, "not again before its days are up");
	const told = started()[0];
	assert.match(told.prompt, /For each of these agents, one after the other: voice\.\n1\. workspace_files with "agent" and "ask": true/, "only an agent whose tidying asks nobody, and that has something old");
	assert.match(told.prompt, /Nobody is there to answer a question: ask none/);
	assert.equal(told.meta.trust, "owner");
	assert.equal(told.meta.unattended, true, "nothing in it asks the owner");

	// Nothing old anywhere: no run. And switched off: never by itself.
	fs.rmSync(path.join(h.workspace("voice"), "old.wav"));
	assert.equal(await h.pine.agents.startReview(), undefined);
	aged(path.join(h.workspace("voice"), "old.wav"), 40);
	h.pine.cfg.cleanup.reviewDays = 0;
	kv.set("chore:review", Date.now() - 80 * DAY);
	due();
	await until(async () => true, 200);
	assert.equal(started().length, 1);
});

test("cleanup: a file a source received is kept as long as the cleanup settings say, for the agent the source belongs to", async (t) => {
	const [p1, p2, p3] = [await freePort(), await freePort(), await freePort()];
	const drop = (port: number, more: Record<string, unknown> = {}) => ({ type: "smtp", host: "127.0.0.1", port, allow: ["127.0.0.1"], start: "always", ...more });
	const h = await harness({
		pine: { sources: { scans: drop(p1) }, cleanup: { receivedDays: 10 } },
		agents: { main: {}, voice: { agent: { cleanup: { receivedDays: 2 }, sources: { mine: drop(p2), long: drop(p3, { keepDays: 30 }) } } } },
	} as any);
	t.after(() => h.close());
	const files = (key: string) => path.join(h.home, "data", "sources", key, "files");
	for (const key of ["scans", "mine@voice", "long@voice"]) for (const days of [1, 5, 20]) aged(path.join(files(key), `${days}.pdf`), days);
	// Old files go when a source starts, and every few hours after.
	await h.restart();
	await until(() => !fs.existsSync(path.join(files("mine@voice"), "5.pdf")), 5000, "the sources to start");
	assert.deepEqual(fs.readdirSync(files("scans")).sort(), ["1.pdf", "5.pdf"], "for all agents: pine's setting, ten days");
	assert.deepEqual(fs.readdirSync(files("mine@voice")).sort(), ["1.pdf"], "an agent's own source: that agent's two days");
	assert.deepEqual(fs.readdirSync(files("long@voice")).sort(), ["1.pdf", "20.pdf", "5.pdf"], "a source that says its own days keeps to them");
});

test("cleanup: an agent sets its own cleanup; keeping longer holds at once, deleting sooner is put to the owner, and what it protects nothing removes", async (t) => {
	const h = await harness({ pine: { main: "main" }, agents: { main: {}, voice: { files: { "projects/plan.md": "p", "audio/keep/intro.mp3": "i", "audio/old.mp3": "o", "MEMORY.md": "m" } } } } as any);
	t.after(() => h.close());
	const asked: any[] = [];
	let yes = true;
	h.pine.bus.subscribe("approval/requested", (e) => {
		asked.push(e.payload);
		h.pine.approvals.decide((e.payload as any).id, yes, "test");
	});
	const as = (agent: string, session: string) => async (...tools: any[]) => {
		await h.pine.agents.run({ agent, session, prompt: mockMsg([{ tools }]), ...owner });
		return h.toolResults().slice(-tools.length);
	};
	const voice = as("voice", "work");
	const cfg = h.pine.cfg;
	const ws = h.workspace("voice");
	await h.pine.agents.tidy();

	// What holds, and keeping longer: at once, nobody asked.
	let [out] = await voice(call("cleanup"));
	assert.match(out, /^Your cleanup .*\nDelete unused conversations: 7 days\n/);
	assert.match(out, /Protected: nothing$/m);
	[out] = await voice(call("cleanup", { conversationDays: 30, cacheMb: 0, protect: ["projects", "audio/keep"] }));
	assert.equal(asked.length, 0, "keeping longer and protecting ask nobody");
	assert.match(out, /^Changed for you:\nDelete unused conversations: 7 days \(default\) -> 30 days\n/);
	assert.deepEqual([cfg.agents.voice.cleanup.conversationDays, cfg.agents.voice.cleanup.cacheMb, cfg.agents.voice.cleanup.protect], [30, 0, ["projects", "audio/keep"]]);

	// Deleting sooner is put to the owner: fewer days, a folder emptied by age, protecting no longer.
	[out] = await voice(call("cleanup", { sweep: "audio: 2", conversationDays: 3 }));
	assert.equal(asked.length, 1);
	assert.match(asked[0].why, /this lets pine delete sooner \(Delete unused conversations, audio cleared by age\)/);
	assert.match(out, /^Your owner confirmed it\. Changed for you:/);
	yes = false;
	[out] = await voice(call("cleanup", { unprotect: ["projects"] }));
	assert.match(out, /not changed \(test\)/);
	assert.deepEqual(cfg.agents.voice.cleanup.protect, ["projects", "audio/keep"]);
	yes = true;
	// A folder cannot be emptied by age and protected at once.
	[out] = await voice(call("cleanup", { protect: ["audio"] }));
	assert.match(out, /"audio" would be emptied by age while "audio" is protected/);

	// What is protected survives the sweep by age, the review and the agent's own release.
	aged(path.join(ws, "audio", "old.mp3"), 10);
	aged(path.join(ws, "audio", "keep", "intro.mp3"), 10);
	aged(path.join(ws, "projects", "plan.md"), 40);
	assert.equal((await h.pine.agents.tidyAgent(cfg.agents.voice)).folders, 1);
	assert.ok(!fs.existsSync(path.join(ws, "audio", "old.mp3")) && fs.existsSync(path.join(ws, "audio", "keep", "intro.mp3")));
	[out] = await voice(call("release_files", { remove: ["projects/plan.md"] }));
	assert.match(out, /projects\/plan\.md \(it is protected: "projects" is never removed\)/);
	await assert.rejects(h.pine.agents.planClean("voice", ["projects"]), /protected: "projects" is never removed/);
	const listed = await h.pine.agents.workspaceFiles("voice");
	assert.equal(listed.entries.find((e) => e.path === "projects/")?.own, 'protected ("projects" is never removed)');

	// Cleaning up now, asked by its owner: its own run does not count as working.
	aged(path.join(h.home, "sandbox", "voice", "tmp", "old.wav"), 30);
	[out] = await voice(call("cleanup", { now: true }));
	assert.match(out, /^Cleaned up now: 1 old temp file\.$/);
	// And taking files of its own workspace away now, into its trash; its own files and what is protected stay.
	fs.writeFileSync(path.join(ws, "draft.txt"), "d");
	[out] = await voice(call("cleanup", { remove: ["MEMORY.md"] }), call("cleanup", { remove: ["projects/plan.md"] }), call("cleanup", { remove: ["draft.txt"] }));
	const [ownFile, shielded, draft] = h.toolResults().slice(-3);
	assert.match(ownFile, /MEMORY\.md \(one of the agent's own files\)/);
	assert.match(shielded, /protected: "projects" is never removed/);
	assert.match(draft, /^1 file or folder \(1 byte\) moved to \.trash\/\d+ of your workspace, deleted for good in 7 days/);
	assert.ok(!fs.existsSync(path.join(ws, "draft.txt")));
	assert.equal(asked.length, 2, "cleaning up and removing its own files ask nobody");
});

test("cleanup: the main agent sets another agent's cleanup with that agent's own tool, cleans up for it, and goes through all workspaces now", async (t) => {
	const h = await harness({ pine: { main: "main" }, agents: { main: {}, voice: {}, asks: { agent: { cleanup: { tidy: "ask" } } } } } as any);
	t.after(() => h.close());
	const asked: any[] = [];
	h.pine.bus.subscribe("approval/requested", (e) => {
		asked.push(e.payload);
		h.pine.approvals.decide((e.payload as any).id, true, "test");
	});
	const main = async (...tools: any[]) => {
		await h.pine.agents.run({ agent: "main", session: "admin", prompt: mockMsg([{ tools }]), ...owner });
		return h.toolResults().slice(-tools.length);
	};
	await h.pine.agents.tidy();
	let [out] = await main(call("cleanup", { agent: "voice", protect: ["projects"], receivedDays: 30 }));
	assert.match(out, /^Done for the agent voice\./);
	assert.match(out, /Changed for voice:/);
	assert.deepEqual([h.pine.cfg.agents.voice.cleanup.protect, h.pine.cfg.agents.voice.cleanup.receivedDays, h.pine.cfg.agents.main.cleanup.protect], [["projects"], 30, []]);
	assert.equal(asked.length, 0);
	[out] = await main(call("cleanup", { agent: "voice", idleDays: 3 }));
	assert.equal(asked.length, 1);
	assert.match(asked[0].why, /this lets pine delete sooner \(Unused for at least\); main asks it for voice/);
	[out] = await main(call("cleanup", { agent: "voice", remove: ["x.txt"] }));
	assert.match(out, /For voice's files use clean_workspace: voice has to have said that they can go/);
	aged(path.join(h.home, "sandbox", "voice", "tmp", "old.wav"), 30);
	[out] = await main(call("cleanup", { agent: "voice", now: true }));
	assert.match(out, /Cleaned up now: 1 old temp file\./);
	// update_agent no longer has a road of its own for this.
	assert.doesNotMatch(await h.about("update_agent"), /"cleanup"/);

	// The whole tidying now: in this conversation, where the owner watches each agent's run, with the owner there, so an
	// agent whose tidying asks is in it. An agent with nothing old enough is named with why, and no run of its own is started.
	for (const a of ["voice", "asks"]) aged(path.join(h.workspace(a), "old.txt"), 40);
	(h.pine as any).agents.kv.set("chore:review", Date.now() - 6 * DAY);
	const before = h.pine.tasks.list({ agent: "main", limit: 50 }).length;
	[out] = await main(call("cleanup", { review: true }));
	assert.match(out, /^\[from pine\] Go through the agents' workspaces now, here, as your owner asked\./);
	assert.match(out, /For each of these agents, one after the other: (voice, asks|asks, voice)\./);
	assert.match(out, /^- main: (its workspace is empty|it holds only files that always stay \(its own, or protected\))$/m);
	assert.equal(h.pine.tasks.list({ agent: "main", limit: 50 }).length, before + 1, "no run of its own: only this conversation's");
	assert.ok(Date.now() - (h.pine as any).agents.kv.get("chore:review") < 60_000, "the next one by itself is a week from now");
	// Only showing what would go, and a number of days for this time only.
	[out] = await main(call("cleanup", { review: true, dry: true, days: 2 }));
	assert.match(out, /Your owner said: what nothing used for 2 days can go, this time\. Your owner wants to see what would go first: nothing is removed now\./);
	assert.match(out, /clean_workspace with "agent", "dry": true, "days": 2 and/);
	// Only the main agent starts it.
	await h.pine.agents.run({ agent: "voice", prompt: "only voice says this", ...owner });
	// The voice run's own request: the main agent's conversation may still be making one of its own.
	const asksVoice = h.mock.state.requests.filter((r: any) => JSON.stringify(r.body.messages ?? []).includes("only voice says this"));
	assert.ok(asksVoice.length > 0);
	assert.doesNotMatch(JSON.stringify(asksVoice.at(-1).body.tools ?? []), /"review"/);
});

test("cleanup: in a run pine started by itself, an agent's cleanup does not change to delete sooner", async (t) => {
	const h = await harness({ pine: { main: "main" }, agents: { main: {} } } as any);
	t.after(() => h.close());
	h.mock.state.scripts.later = [{ tools: [call("cleanup", { conversationDays: 1 })] }, { tools: [call("cleanup", { conversationDays: 60 })] }, { text: "done" }];
	const task = h.pine.agents.submit({ agent: "main", session: "new", kind: "notify", trust: "owner", prompt: "[from pine] @@REF:later@@", unattended: true } as any);
	await until(() => ["done", "failed"].includes(h.pine.tasks.get(task.id)!.status), 8000, "the run to end");
	const [sooner, longer] = h.toolResults().slice(-2);
	assert.match(sooner, /Not changed: this lets pine delete sooner, which your owner confirms, and nobody is there now/);
	assert.match(longer, /^Changed for you:/);
	assert.equal(h.pine.cfg.agents.main.cleanup.conversationDays, 60);
});

test("cleanup: the control API says what pine's home holds, tidies now, empties a place, and changes an agent's cleanup", async (t) => {
	const h = await harness({ pine: { http: { port: 0 } }, agents: { main: {}, voice: {} } } as any);
	t.after(() => h.close());
	const call = async (method: string, url: string, body?: unknown) => {
		const res = await fetch(`http://127.0.0.1:${h.pine.http!.port}${url}`, { method, headers: { authorization: `Bearer ${h.pine.token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
		return { status: res.status, body: (await res.json().catch(() => ({}))) as any };
	};
	await h.pine.agents.tidy();
	const home = path.join(h.home, "sandbox", "voice");
	aged(path.join(home, "tmp", "old.wav"), 30);
	aged(path.join(home, ".npm", "_cacache", "blob"), 1, Buffer.alloc(4096));
	aged(path.join(h.workspace("voice"), ".trash", String(Date.now()), "gone.txt"), 0, "12345");

	let st = (await call("GET", "/storage")).body;
	const voice = () => st.agents.find((a: any) => a.id === "voice");
	assert.deepEqual([voice().caches, voice().trash, voice().scratch > 0, voice().cleanup.cacheMb, voice().own], [4096, 5, true, 1024, []]);
	assert.deepEqual(Object.keys(st.pine).sort(), ["database", "log", "media", "snapshots", "sources"]);

	const tidied = (await call("POST", "/storage/tidy", {})).body;
	assert.equal(tidied.scratch, 1, "the temp file was thirty days old");
	assert.deepEqual((await call("POST", "/storage/clear", { agent: "voice", what: "caches" })).body, { freed: 4096 });
	assert.deepEqual((await call("POST", "/storage/clear", { agent: "voice", what: "trash" })).body, { freed: 5 });
	assert.equal((await call("POST", "/storage/clear", { agent: "voice", what: "workspace" })).status, 400);
	assert.equal((await call("POST", "/storage/clear", { agent: "nobody", what: "caches" })).status, 404);
	st = (await call("GET", "/storage")).body;
	assert.deepEqual([voice().caches, voice().trash, voice().scratch], [0, 0, 0]);
	assert.equal((await call("POST", "/worktrees/remove", { path: h.home, how: "discard" })).status, 409);
	assert.equal((await call("POST", "/worktrees/remove", { path: h.home, how: "burn" })).status, 400);

	// An agent's own numbers, as its page sends them, and what its page reads back.
	assert.equal((await call("POST", "/agents/voice/update", { cleanup: { conversationDays: 2, folders: { audio: 1 } } })).status, 200);
	const detail = (await call("GET", "/agents/voice/detail")).body;
	assert.deepEqual([detail.cleanup, detail.defaultCleanup], [{ conversationDays: 2, folders: { audio: 1 }, protect: [] }, { conversationDays: 7, runDays: 7, scratchDays: 7, cacheMb: 1024, trashDays: 7, idleDays: 14, receivedDays: 7, tidy: "auto" }]);
	assert.equal((await call("POST", "/agents/voice/update", { cleanup: { folders: { "../x": 1 } } })).status, 400);
	// And pine's own, among its settings.
	assert.equal((await call("POST", "/settings", { key: "cleanup.worktreeDays", value: "30" })).body.now, "30");
	assert.equal(h.pine.cfg.cleanup.worktreeDays, 30);
	assert.ok((await call("GET", "/settings")).body.some((x: any) => x.key === "cleanup.cacheMb" && x.now === "1024"));
});

test("cleanup: a notice tells of a worktree that was left behind, with a number and nothing else, until it is seen or settled", async (t) => {
	const { dir, db } = scratchDb(t);
	const { Kv } = await import("../src/store.ts");
	const notices = new Notices({ home: dir } as any, new Kv(db), async () => ({ version: "1.0.0", browser: true, chrome: { browsers: [], connected: false, store: undefined } }) as any);
	assert.deepEqual(await notices.open(), []);
	notices.worktreeLeft();
	notices.worktreeLeft();
	const [n] = await notices.open();
	assert.deepEqual([n.id, n.kind, n.title, n.action?.do], ["worktrees", "news", "2 worktrees were left behind", "storage"]);
	assert.deepEqual(await notices.answer("worktrees", "seen"), []);
	notices.worktreeLeft();
	assert.equal((await notices.open())[0].title, "A worktree was left behind");
	notices.worktreesSettled();
	assert.deepEqual(await notices.open(), []);
});

// Everything pine does to a repository it does through git in its helper sandbox, so it needs one.
const boxed = { skip: !sandboxAvailable() };

/** A repository somewhere in the account, as the owner would open one for a conversation. */
function repository(t: { after(fn: () => void): void }): { dir: string; git: (...args: string[]) => string } {
	const dir = scratch(t, os.homedir());
	const git = (...args: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { stdio: "pipe", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" } }).toString();
	fs.writeFileSync(path.join(dir, "a.txt"), "one\n");
	git("init", "-q", "-b", "main");
	git("add", ".");
	git("commit", "-q", "-m", "first");
	return { dir, git };
}

test("cleanup: a worktree nobody works in goes once its work is merged, is folded when its days are up, and its work is never dropped", boxed, async (t) => {
	const { dir, git } = repository(t);
	const h = await harness({ agents: { main: {} } });
	t.after(() => h.close());
	const m = h.pine.agents;
	const bash = (command: string) => call("bash", { command });
	const run = (session: string, steps: any[]) => m.run({ agent: "main", prompt: mockMsg(steps), session, ...owner });
	const left = async (session: string, command: string) => {
		await m.setFolder("main", session, dir);
		const w = await m.makeWorktree("main", session);
		await run(session, [{ tools: [bash(command)] }]);
		assert.equal((await m.removeSession("main", session)).worktree, w.path);
		return w;
	};
	const commit = "git -c user.name=a -c user.email=a@example.com -c commit.gpgsign=false";

	// One with a commit that main lacks, one with a file that is not committed.
	const done = await left("done", `echo NEW > a.txt && ${commit} commit -qam work`);
	const half = await left("half", "echo half > half.txt");
	assert.equal((await h.pine.notices.open()).find((n) => n.id === "worktrees")?.title, "2 worktrees were left behind");
	assert.deepEqual(await m.tidyWorktrees(), { removed: 0, folded: 0 }, "both hold work: they stay");
	assert.deepEqual((await m.storage()).orphans.map((o) => o.branch).sort(), ["pine/done", "pine/half"]);

	// The owner merges the one by hand: at the next tidying it is gone, branch and all.
	git("merge", "-q", "--ff-only", "pine/done");
	assert.deepEqual(await m.tidyWorktrees(), { removed: 1, folded: 0 });
	assert.ok(!fs.existsSync(done.path) && fs.existsSync(path.join(half.path, "half.txt")));
	assert.doesNotMatch(git("branch", "--list", "pine/*"), /pine\/done/);

	// The other waits for its days, then is folded: the folder goes, what was open is on its branch.
	h.pine.cfg.cleanup.worktreeDays = 5;
	assert.deepEqual(await m.tidyWorktrees(), { removed: 0, folded: 0 });
	const kv = (h.pine as any).agents.kv;
	const key = kv.keys("orphan:").find((k: string) => kv.get(k)?.tree);
	kv.set(key, { ...kv.get(key), left: Date.now() - 6 * DAY });
	assert.deepEqual(await m.tidyWorktrees(), { removed: 0, folded: 1 });
	assert.ok(!fs.existsSync(half.path));
	assert.equal(git("show", "pine/half:half.txt").trim(), "half");
	assert.deepEqual((await m.storage()).orphans, []);
	assert.equal((await h.pine.notices.open()).some((n) => n.id === "worktrees"), false, "nothing is left to tell");

	// One git lists that this pine has no note of may be another pine's, working in the same repository: no rule
	// touches it, though it holds nothing main lacks. It is listed, and the owner's hand settles it.
	await m.setFolder("main", "other", dir);
	const other = await m.makeWorktree("main", "other");
	kv.set("worktree:main:other", null);
	await m.setFolder("main", "other", null);
	assert.deepEqual(await m.tidyWorktrees(), { removed: 0, folded: 0 });
	assert.ok(fs.existsSync(other.path));
	assert.deepEqual((await m.storage()).orphans.map((o) => [o.branch, o.left]), [["pine/other", undefined]]);
	assert.deepEqual(await m.removeOrphan(other.path, "fold"), {}, "folded by the owner: it held nothing, so no branch is left");
	assert.ok(!fs.existsSync(other.path));

	// The owner's own hand: fold, or discard with everything on it.
	const mine = await left("mine", "echo mine > mine.txt");
	await assert.rejects(m.removeOrphan(dir, "discard"), /no worktree of pine's that no conversation works in/);
	assert.deepEqual(await m.removeOrphan(mine.path, "discard"), {});
	assert.ok(!fs.existsSync(mine.path));
	assert.doesNotMatch(git("branch", "--list", "pine/*"), /pine\/mine/);
});

test("cleanup: a sub-agent's worktree that a stopped pine left is finished like its run would have, and a merged sub-agent branch is deleted", boxed, async (t) => {
	const { dir, git } = repository(t);
	const h = await harness({ agents: { main: {} } });
	t.after(() => h.close());
	const m = h.pine.agents;
	const tree = await m.taskWorktree(dir, "talk-sub");
	fs.writeFileSync(path.join(tree.path, "made.txt"), "by a sub-agent\n");
	// pine stops before the call that started it gathers its work, and starts again.
	await h.restart();
	await until(async () => !fs.existsSync(tree.path), 8000, "the left worktree to be tidied at the start");
	assert.equal(git("show", "pine/talk-sub:made.txt").trim(), "by a sub-agent", "what it did is on its branch");
	// The conversation merges the branch and forgets to delete it.
	git("merge", "-q", "--ff-only", "pine/talk-sub");
	await h.pine.agents.tidyWorktrees();
	assert.equal(git("branch", "--list", "pine/*").trim(), "");
});

test("cleanup: an agent asked in a review hangs under the owner's conversation; what would go is shown first; the owner's number of days and their yes take what is too new", async (t) => {
	const h = await harness({ pine: { main: "main" }, agents: { main: {}, voice: {}, fresh: {} } } as any);
	t.after(() => h.close());
	const asked: any[] = [];
	h.pine.bus.subscribe("approval/requested", (e) => {
		asked.push(e.payload);
		h.pine.approvals.decide((e.payload as any).id, true, "test");
	});
	const main = async (...tools: any[]) => {
		await h.pine.agents.run({ agent: "main", session: "admin", prompt: mockMsg([{ tools }]), ...owner });
		return h.toolResults().slice(-tools.length);
	};
	await h.pine.agents.tidy();
	const ws = h.workspace("voice");
	aged(path.join(ws, "@@REF:review@@"), 30);
	aged(path.join(ws, "speech-1.wav"), 5);
	aged(path.join(ws, "speech-2.wav"), 5);
	aged(path.join(h.workspace("fresh"), "today.txt"), 0);

	let [out] = await main(call("cleanup", { review: true }));
	assert.match(out, /For each of these agents, one after the other: voice\./);
	assert.match(out, /^- fresh: nothing in it is 14 days old yet \(the oldest was written less than a day ago\)$/m);

	// The agent's run is a sub-run of the owner's conversation, so the owner can open it there. It is told to make nothing new.
	h.mock.state.scripts.review = [{ tools: [call("release_files", { remove: ["speech-1.wav", "speech-2.wav"] })] }, { text: "Those can go." }];
	await main(call("workspace_files", { agent: "voice", ask: true }));
	const child = h.pine.tasks.list({ agent: "voice", limit: 20 }).find((x: any) => x.prompt.startsWith("[from pine] Your workspace is being tidied"))!;
	const asking = h.pine.tasks.get(child.parent!)!;
	assert.deepEqual([asking.agent, asking.session], ["main", "admin"]);
	assert.match(child.prompt, /make nothing new while you do this/);

	// Only shown: nothing goes, and what only its age keeps is offered to the owner.
	[out] = await main(call("clean_workspace", { agent: "voice", remove: ["speech-1.wav", "speech-2.wav"], dry: true }));
	assert.match(out, /^Nothing was removed: this only shows what would happen\.\nWould go: nothing\.\nWould stay:\n- speech-1\.wav: it was last written or used 5 days ago, and goes only after 14 days without$/m);
	assert.match(out, /voice released speech-1\.wav, speech-2\.wav, and only their age keeps them\. Your owner can let them go now: clean_workspace with "ask": true and only those names\./);
	assert.ok(fs.existsSync(path.join(ws, "speech-1.wav")));
	[out] = await main(call("clean_workspace", { agent: "voice", remove: ["speech-1.wav"], dry: true, days: 2 }));
	assert.match(out, /^Would go, 1 file or folder, 1 byte:\n- speech-1\.wav {2}1 byte$/m);
	assert.equal(asked.length, 0, "showing asks nobody");

	// The owner's number for this time: sooner than the setting, so they confirm the list, and the setting stays.
	[out] = await main(call("clean_workspace", { agent: "voice", remove: ["speech-1.wav"], days: 2 }));
	assert.equal(asked.length, 1);
	assert.match(asked[0].summary, /going by 2 days without use this time \(the setting is 14\)/);
	assert.match(out, /^Your owner confirmed it\. 1 file or folder/);
	assert.ok(!fs.existsSync(path.join(ws, "speech-1.wav")));
	assert.equal(cleanupOf(h.pine.cfg, h.pine.cfg.agents.voice).idleDays, 14);
	// Or without a number: the owner says yes to what only its age keeps.
	[out] = await main(call("clean_workspace", { agent: "voice", remove: ["speech-2.wav"] }));
	assert.match(out, /with one exception: voice released speech-2\.wav, and only their age keeps them/);
	[out] = await main(call("clean_workspace", { agent: "voice", remove: ["speech-2.wav"], ask: true }));
	assert.equal(asked.length, 2);
	assert.ok(!fs.existsSync(path.join(ws, "speech-2.wav")));

	// Nobody there: no number of days, and no review of its own inside pine's.
	h.mock.state.scripts.weekly = [{ tools: [call("clean_workspace", { agent: "voice", remove: ["x"], days: 1 })] }, { tools: [call("cleanup", { review: true })] }, { text: "done" }];
	const task = h.pine.agents.submit({ agent: "main", session: "new", kind: "notify", trust: "owner", prompt: "[from pine] @@REF:weekly@@", unattended: true } as any);
	await until(() => ["done", "failed"].includes(h.pine.tasks.get(task.id)!.status), 8000, "the run to end");
	const [days, again] = h.toolResults().slice(-2);
	assert.match(days, /"days" is your owner's number for a tidying they asked for, and nobody is there now/);
	assert.match(again, /This run is the review already/);
});

test("cleanup: a program that read most of a workspace at once (a backup, a copy) is no use of the files", async (t) => {
	const h = await harness({ pine: { main: "main" }, agents: { main: {}, voice: {} } } as any);
	t.after(() => h.close());
	const main = async (...tools: any[]) => {
		await h.pine.agents.run({ agent: "main", session: "admin", prompt: mockMsg([{ tools }]), ...owner });
		return h.toolResults().slice(-tools.length);
	};
	await h.pine.agents.tidy();
	const ws = h.workspace("voice");
	const scan = new Date(Date.now() - 3_600_000);
	for (let i = 0; i < 8; i++) {
		const f = path.join(ws, `take-${i}.wav`);
		aged(f, 30);
		fs.utimesSync(f, scan, new Date(Date.now() - 30 * DAY));
	}
	// One file read by itself, an hour later than the pass: that is a use.
	const read = path.join(ws, "read.wav");
	aged(read, 30);
	fs.utimesSync(read, new Date(Date.now() - 600_000), new Date(Date.now() - 30 * DAY));
	await h.pine.agents.run({ agent: "voice", session: "own", prompt: mockMsg([{ tools: [call("release_files", { remove: ["take-0.wav", "read.wav"] })] }]), ...owner });
	let [out] = await main(call("workspace_files", { agent: "voice" }));
	assert.doesNotMatch(out, /^take-0\.wav .*last read/m, "the pass is not shown as a read");
	assert.match(out, /^read\.wav .*last read/m);
	[out] = await main(call("clean_workspace", { agent: "voice", remove: ["take-0.wav", "read.wav"] }));
	assert.match(out, /^Taken: take-0\.wav$/m);
	assert.match(out, /^- read\.wav: it was last written or used less than a day ago/m);
});
