// The owner has the pine of a folder run as this computer's daemon in place of the app's own, and
// goes back: at the foot of the side bar, with the folder picked in the system's dialog. An app and
// a home of its own, since it stops and starts the daemon; the folder is a stand-in checkout of
// pine made here, with a git history of its own. No network, and no pine of the developer's is named.
// The real app, since all of it is what the main process does with a pine: which one it starts, stops
// and starts in its place, and what it refuses (desktop/electron/main.ts, `pine:use-pine`).
import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { startMock } from "../../../baseline/tests/mock.mjs";
import { browserPlaces } from "../../../src/browser-build.ts";
import { launchApp, patient } from "../support/app.ts";
import { daemonGone, freePort, ours, waitForDaemon } from "../support/daemon.ts";

const skip = process.platform === "win32" && "the stand-in checkout is linked together, which Windows does not let every account do";
const repo = path.resolve(import.meta.dirname, "..", "..", "..");
let app: any;
let page: any;
let mock: any;
let dir: string;
let home: string;
let data: string;
/** A checkout of pine in a folder of its own: this checkout's sources copied, on a branch and a commit of its own. */
let clone: string;
let commit: string;
/** A folder that passes for a checkout and whose pine ends at once. */
let broken: string;
/** One whose pine starts, says its service line, and then answers nobody. */
let mute: string;
/** One that lies in pine's home, in the main agent's workspace. */
let inHome: string;
/**
 * A port of the test's own, the same for every daemon of this home: a new daemon can only answer
 * there once the one before it is gone, and `pine service` would attach to one that still ran.
 */
let port: number;
let daemon: ChildProcess | undefined;
/** A second home with a port of its own, for a change of home in the app's settings. */
let other: string;
let otherPort: number;

const write = (file: string, content: string) => {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, content);
};
const real = (p: string) => fs.realpathSync(p);
/** What the daemon of the test's home says of itself. */
const overview = async (of = home, at = port) => (await fetch(`http://127.0.0.1:${at}/overview`, { headers: { authorization: `Bearer ${fs.readFileSync(path.join(of, "data", "http-token"), "utf8").trim()}` } })).json() as Promise<{ root: string; home: string; checkout?: { branch?: string; commit: string } }>;
/** The foot of the side bar, once it says this of the pine in use. */
const foot = (state: string) => page.waitForSelector(`[data-slot=service-status]${state}`, { timeout: patient(90_000) });
/** The system's folder dialog answers with this folder: no dialog is shown in a test. */
const picks = (folder: string) => app.evaluate(({ dialog }: any, f: string) => void (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] })), folder);
/** The owner's click on an item of the menu at the foot of the side bar. */
const choose = async (slot: string) => {
	await page.click("[data-slot=service-status]");
	await page.click(`[data-slot=${slot}]`);
};
/** The same call as the menu item makes, for what it answers: "done", or that it was refused. */
const asked = () => page.evaluate(() => (window as any).pine.usePine().then(() => "done", () => "refused"));
const prefs = () => JSON.parse(fs.readFileSync(path.join(data, "prefs.json"), "utf8"));
const copies = () => (fs.existsSync(path.join(home, "data", "copies")) ? fs.readdirSync(path.join(home, "data", "copies")) : []);
const start = async () => {
	app = await launchApp({ ...process.env, PINE_HOME: home, PINE_DESKTOP_DATA: data, PINE_DESKTOP_DEV_URL: "", PINE_CLI: undefined });
	page = await app.firstWindow();
	await page.waitForSelector("[data-slot=tab][data-active]", { timeout: patient(60_000) });
};

before(async () => {
	if (skip) return;
	mock = await startMock({ strip: /<pine-note>[\s\S]*?<\/pine-note>\s*/g });
	port = await freePort();
	dir = real(fs.mkdtempSync(path.join(os.tmpdir(), "pine-desktop-use-pine-")));
	home = path.join(dir, "home");
	data = path.join(dir, "desktop-data");
	other = path.join(dir, "other-home");
	otherPort = await freePort();
	for (const [at, on] of [[home, port], [other, otherPort]] as const) {
		write(path.join(at, "models.json"), JSON.stringify({ providers: { mock: { name: "Mock", baseUrl: mock.baseUrl, api: "openai-completions", apiKey: "sk-mock", models: [{ id: "m", name: "Mock", contextWindow: 128000, maxTokens: 4096, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] } } }));
		write(path.join(at, "pine.json"), JSON.stringify({ http: { host: "127.0.0.1", port: on }, defaults: { model: "mock/m", mode: "safe", introduce: false } }));
		write(path.join(at, "agents", "main", "agent.json"), JSON.stringify({}));
		write(path.join(at, "agents", "main", "workspace", "AGENTS.md"), "The main agent.\n\nYou are the main agent.\n");
	}
	// The browser of the web tools counts as there (as in attach.test.ts): its question would stand in front of what is clicked here.
	const browsers = path.join(dir, "browsers");
	for (const place of (await browserPlaces()) ?? []) write(path.join(browsers, path.basename(place), "INSTALLATION_COMPLETE"), "");
	process.env.PLAYWRIGHT_BROWSERS_PATH = browsers;

	// The checkout: the sources as files of its own, so that pine's root is this folder, and what they need linked.
	clone = path.join(dir, "clone");
	for (const part of ["src", "mcp"]) fs.cpSync(path.join(repo, part), path.join(clone, part), { recursive: true });
	for (const part of ["node_modules", "docs", "examples", "extension"]) fs.symlinkSync(path.join(repo, part), path.join(clone, part));
	for (const part of ["package.json", path.join("bin", "pine.js")]) write(path.join(clone, part), fs.readFileSync(path.join(repo, part), "utf8"));
	const git = (...args: string[]) => execFileSync("git", ["-C", clone, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: "1" } });
	git("init", "-q", "-b", "trial");
	git("commit", "-q", "--allow-empty", "-m", "a change of the owner's");
	commit = git("rev-parse", "HEAD").trim();

	// What passes for a checkout with its dependencies installed: the sources, a launcher, and what the launcher looks for.
	const standIn = (folder: string, launcher: string) => {
		write(path.join(folder, "src", "cli.ts"), "");
		write(path.join(folder, "bin", "pine.js"), launcher);
		fs.mkdirSync(path.join(folder, "node_modules", "@earendil-works", "pi-coding-agent"), { recursive: true });
		return folder;
	};
	broken = standIn(path.join(dir, "broken"), 'console.error("this pine does not start");\nprocess.exit(1);\n');
	// It notes its process, says it started a daemon at an address nothing answers at, and goes on until its input closes, as a daemon does.
	mute = standIn(
		path.join(dir, "mute"),
		`import fs from "node:fs";\nfs.writeFileSync(${JSON.stringify(path.join(dir, "mute.pid"))}, String(process.pid));\nconsole.log(JSON.stringify({ base: "http://127.0.0.1:1", token: "t", started: true, home: ${JSON.stringify(home)} }));\nprocess.stdin.on("end", () => process.exit(0)).resume();\n`,
	);
	inHome = standIn(path.join(home, "agents", "main", "workspace", "pine-dev"), "");
});

after(async () => {
	if (skip) return;
	await app?.close().catch(() => {});
	daemon?.kill("SIGTERM");
	// Gone before its home is: without the token it could no longer be told apart.
	if (home && port) await daemonGone(port, home);
	if (other && otherPort) await daemonGone(otherPort, other);
	await mock?.close?.().catch(() => {});
	if (dir) fs.rmSync(dir, { recursive: true, force: true });
	await new Promise((r) => setTimeout(r, 500));
});

test("a pine the app only attached to is not exchanged for another", { skip }, async () => {
	// A pine as somebody would have started it in a terminal.
	daemon = spawn(process.execPath, [path.join(repo, "bin", "pine.js"), "start", "--home", home], { stdio: "ignore" });
	await waitForDaemon(port, home, patient(30_000));
	await start();
	await foot("[data-origin=attached][data-pine=own]");
	await picks(clone);
	assert.equal(await asked(), "refused");
	assert.equal(prefs().pine, undefined, "and nothing was kept");
	assert.deepEqual(copies(), []);
	assert.ok(await ours(port, home), "the daemon is the one that ran");
	assert.equal(real((await overview()).root), repo);
	await app.close();
	app = undefined;
	daemon.kill("SIGTERM");
	assert.ok(await daemonGone(port, home), "the terminal's pine ended");
	daemon = undefined;
});

test("the pine of a folder runs in place of the app's own: on the same home, after a copy was made, and it answers", { skip }, async () => {
	await start();
	await foot("[data-origin=started][data-pine=own]");
	assert.equal(real((await overview()).root), repo, "the app's own pine: this checkout's");
	// Nothing to go back to yet.
	await page.click("[data-slot=service-status]");
	await page.waitForSelector("[data-slot=use-pine-folder]");
	assert.equal(await page.locator("[data-slot=use-own-pine]").count(), 0);
	await page.keyboard.press("Escape");

	// A folder that holds no pine is refused, and the pine that runs is left alone.
	await picks(dir);
	assert.equal(await asked(), "refused");
	assert.equal(prefs().pine, undefined);
	assert.deepEqual(copies(), []);
	assert.equal(real((await overview()).root), repo);

	// So is a checkout that lies in pine's home, where an agent writes: before anything is copied or stopped.
	await picks(inHome);
	assert.equal(await asked(), "refused");
	assert.equal(prefs().pine, undefined);
	assert.deepEqual(copies(), []);

	await picks(clone);
	await choose("use-pine-folder");
	// Started by the app again, on the port only one daemon of this home can have: the old one went first.
	await foot("[data-origin=started][data-pine=folder]");
	const over = await overview();
	assert.equal(real(over.root), clone, "what answers runs from the folder");
	assert.equal(real(over.home), home, "on the same home");
	assert.deepEqual(over.checkout, { branch: "trial", commit });
	// The page asked the new pine where it runs from.
	await page.waitForSelector(`[data-slot=service-checkout][data-branch=trial][data-commit="${commit}"]`, { timeout: patient(30_000) });
	assert.equal(prefs().pine, clone);

	// The way back was copied once, before that start: the database whole, and the configuration.
	const [copy, ...more] = copies();
	assert.deepEqual(more, []);
	for (const file of ["pine.db", "pine.json", "models.json", path.join("agents", "main", "agent.json")]) assert.ok(fs.statSync(path.join(home, "data", "copies", copy, file)).size > 0, file);

	// The new daemon answers a message (the scripted model echoes).
	await page.fill("[data-slot=composer] textarea", "are you the new one");
	await page.keyboard.press("Enter");
	await page.waitForSelector("[data-slot=markdown] >> text=ECHO[are you the new one]", { timeout: patient(30_000) });
});

test("one click goes back to the app's own pine", { skip }, async () => {
	await choose("use-own-pine");
	await foot("[data-origin=started][data-pine=own]");
	assert.equal(real((await overview()).root), repo);
	assert.equal(real((await overview()).home), home);
	assert.equal(prefs().pine, undefined);
	assert.equal(copies().length, 1, "going back copies nothing");
	await page.waitForSelector(`[data-slot=service-checkout][data-commit="${commit}"]`, { state: "detached", timeout: patient(30_000) });
});

test("a chosen pine that does not start: the app's own pine runs again, and the foot of the side bar says so", { skip }, async () => {
	await picks(broken);
	await choose("use-pine-folder");
	await foot("[data-origin=started][data-pine=own][data-pine-failed]");
	assert.equal(real((await overview()).root), repo);
	assert.equal(prefs().pine, undefined, "the choice is not kept for the next start");
	assert.equal(await page.locator("[data-slot=service-status][data-pine=folder]").count(), 0);
	// The side bar goes on saying it, in a line of its own that names the folder.
	await page.waitForSelector(`[data-notice=pine-failed][data-folder="${broken}"]`, { timeout: patient(20_000) });

	// The notice came once. Put away, it does not come again when pine is started again: nothing new failed.
	const notice = page.locator("[data-slot=toast]", { hasText: broken });
	await notice.waitFor({ timeout: patient(20_000) });
	await notice.locator("[data-slot=toast-close]").click();
	await notice.waitFor({ state: "detached", timeout: patient(20_000) });
	const restarted = page.evaluate(() => (window as any).pine.restart());
	// (The side bar is gone while pine starts, and back when it runs.)
	await page.waitForSelector("[data-slot=service-status]", { state: "detached", timeout: patient(30_000) });
	await restarted;
	await foot("[data-origin=started][data-pine=own][data-pine-failed]");
	assert.equal(await notice.count(), 0, "the same failure was said a second time");
});

test("a chosen pine that starts and then does not answer is not taken for the folder's: it is stopped, and the app's own pine runs again", { skip }, async () => {
	await picks(mute);
	await choose("use-pine-folder");
	await page.waitForSelector(`[data-notice=pine-failed][data-folder="${mute}"]`, { timeout: patient(90_000) });
	await foot("[data-origin=started][data-pine=own][data-pine-failed]");
	assert.equal(real((await overview()).root), repo);
	assert.equal(prefs().pine, undefined);
	// What was started was stopped before the app's own pine was: nothing of it is left to answer for this home.
	assert.throws(() => process.kill(Number(fs.readFileSync(path.join(dir, "mute.pid"), "utf8")), 0), "the pine that did not answer still runs");
});

test("another home gets the app's own pine: the choice of a folder was made for the home that was copied", { skip }, async () => {
	await picks(clone);
	await choose("use-pine-folder");
	await foot("[data-origin=started][data-pine=folder]");
	assert.equal(prefs().pine, clone);
	await page.evaluate((to: string) => (window as any).pine.prefs({ home: to }), other);
	await page.waitForSelector("[data-slot=service-status]", { state: "detached", timeout: patient(30_000) });
	await foot("[data-origin=started][data-pine=own]");
	assert.equal(prefs().pine, undefined);
	assert.equal(real((await overview(other, otherPort)).root), repo, "the app's own pine runs on the other home");
	assert.ok(!fs.existsSync(path.join(other, "data", "copies")), "and nothing of that home was copied");
	assert.ok(await daemonGone(port, home), "the folder's pine was stopped");
});

test("quitting leaves no daemon of the home behind", { skip }, async () => {
	await app.close();
	app = undefined;
	assert.ok((await daemonGone(port, home)) && (await daemonGone(otherPort, other)), "the daemon the app started ended with it");
});
