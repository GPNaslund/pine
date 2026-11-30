// The browser beside a conversation, laid over the whole window and back (BrowserFull in src/Browser.tsx): the real
// BrowserHost and a real daemon, with sites of the test's own on the loopback.
// The real app, since it is a security boundary only the real window has: where the main process lays a web page's
// view over the app's own page (one view, never over the app's bar, gone while the app asks something).
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import type { ElectronApplication, Locator, Page } from "playwright-core";
import { mockMsg, startMock } from "../../../baseline/tests/mock.mjs";
import { browserPlaces } from "../../../src/browser-build.ts";
import { sandboxMissing } from "../../../src/security.ts";
import { launchApp, patient } from "../support/app.ts";

let site: http.Server;
let siteUrl: string;
let other: http.Server;
let otherUrl: string;
let mock: any;
let home: string;
let dataDir: string;
let socketsDir: string;
let browsers: string;
let app: ElectronApplication | undefined;

const write = (file: string, content: string) => {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, content);
};

before(async () => {
	if (process.platform === "linux" && sandboxMissing()) throw new Error(`No sandbox: ${sandboxMissing()}`);
	site = http.createServer((req, res) =>
		res
			.writeHead(200, { "content-type": "text/html" })
			.end(`<title>Page ${req.url}</title><body style="margin:0;font:24px sans-serif;background:#eef"><h1 style="margin:24px">Room ${req.url}</h1></body>`),
	);
	await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
	siteUrl = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
	// A second address of this computer: opening it is asked about again, which is the approval the test answers.
	other = http.createServer((_req, res) => res.writeHead(200, { "content-type": "text/html" }).end("<title>Other</title><body>Other</body>"));
	await new Promise<void>((r) => other.listen(0, "127.0.0.1", r));
	otherUrl = `http://127.0.0.1:${(other.address() as AddressInfo).port}`;

	mock = await startMock({ strip: /<pine-note>[\s\S]*?<\/pine-note>\s*/g });
	home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pine-browser-full-")));
	dataDir = path.join(home, "desktop-data");
	socketsDir = fs.mkdtempSync(path.join(process.platform === "win32" ? os.tmpdir() : "/tmp", "pw-"));
	// The browser of the web tools counts as there, so that the app's question about it lies over nothing here (page/settings.test.ts
	// tests it). The browser these agents use is the app's own, in its window: no build of Playwright's is started.
	browsers = path.join(home, "browsers");
	fs.mkdirSync(browsers, { recursive: true });
	for (const place of (await browserPlaces()) ?? []) write(path.join(browsers, path.basename(place), "INSTALLATION_COMPLETE"), "");
	write(
		path.join(home, "models.json"),
		JSON.stringify({
			providers: {
				mock: {
					name: "Mock",
					baseUrl: mock.baseUrl,
					api: "openai-completions",
					apiKey: "sk-mock",
					models: [{ id: "m", name: "Mock", contextWindow: 128000, maxTokens: 4096, input: ["text", "image"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
				},
			},
		}),
	);
	write(
		path.join(home, "pine.json"),
		JSON.stringify({ http: { host: "127.0.0.1", port: 0 }, main: "main", defaults: { model: "mock/m", mode: "safe", introduce: false, thinking: "off" }, security: { askAccess: false }, mcp: { browser: { pine: "browser" } } }, null, 2),
	);
	write(path.join(home, "agents", "main", "agent.json"), JSON.stringify({}));
	write(path.join(home, "agents", "main", "workspace", "AGENTS.md"), "The main agent.\n");
});

after(async () => {
	await app?.close().catch(() => {});
	await mock?.close?.().catch(() => {});
	site?.close();
	other?.close();
	if (home) fs.rmSync(home, { recursive: true, force: true });
	if (socketsDir) fs.rmSync(socketsDir, { recursive: true, force: true });
});

type Box = { x: number; y: number; width: number; height: number };
/** The window's child views as the main process has them: where each lies, what it shows, and whether its session is the window's own. */
const children = (launched: ElectronApplication): Promise<Array<{ url: string; bounds: Box; ownSession: boolean }>> =>
	launched.evaluate(({ BrowserWindow }: any) => {
		const w = BrowserWindow.getAllWindows()[0];
		return w.contentView.children.map((v: any) => ({ url: v.webContents.getURL(), bounds: v.getBounds(), ownSession: v.webContents.session === w.webContents.session }));
	});
const boxOf = (page: Page, selector: string): Promise<Box> =>
	page.$eval(selector, (el: Element) => ((r) => ({ x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }))(el.getBoundingClientRect()));

/** Waits until the window has the child views `check` asks for, and says what it had when they do not come. */
async function settles<T>(look: () => Promise<T>, check: (seen: T) => boolean, label: string): Promise<T> {
	const deadline = Date.now() + patient(20_000);
	let last: T = await look();
	while (!check(last)) {
		if (Date.now() > deadline) assert.fail(`${label}: timed out with ${JSON.stringify(last)}`);
		await new Promise((r) => setTimeout(r, 100));
		last = await look();
	}
	return last;
}

/** The one page of the browser, laid exactly over its place in the app's page. */
const laidOverPlace = (launched: ElectronApplication, page: Page, state: "full" | "panel", label: string) =>
	settles(
		async () => ({ views: await children(launched), place: await boxOf(page, `[data-slot=browser-page][data-state=${state}]`).catch(() => undefined) }),
		(seen) => seen.views.length === 1 && JSON.stringify(seen.views[0].bounds) === JSON.stringify(seen.place),
		label,
	);

/** A message whose scripted turn opens an address in the agent's browser. The address is asked about: `answer` is where the test meets the question. */
async function openViaAgent(page: Page, words: string, url: string, done: string, answer: (allow: Locator) => Promise<void>): Promise<void> {
	// (Sent as the page sends it, not typed: the composer is inert under the browser over the whole window.)
	const prompt = mockMsg([{ tools: [{ name: "mcp__browser__browser_navigate", args: { url } }] }, { tools: [{ name: "mcp__browser__browser_show", args: {} }] }, { text: done }], `${words} `);
	await page.evaluate((text: string) => (window as any).pine.call("POST", "/agents/main/prompt", { prompt: text, session: "main", wait: false, via: "app" }), prompt);
	const allow = page.locator("[role=dialog]", { hasText: url }).locator("[data-action=allow]");
	await allow.waitFor({ timeout: patient(30_000) });
	await answer(allow);
	await page.waitForSelector(`[data-slot=markdown] >> text=${done}`, { state: "attached", timeout: patient(60_000) });
}

/** Where the keyboard is: whether the element in focus is this one. */
const focusOn = (page: Page, selector: string) => page.waitForFunction((s: string) => Boolean(document.activeElement?.matches(s)), selector, { timeout: patient(20_000) });
/** Whether the window under the frame (the side bar, the tabs, the conversation) is out of the keyboard's and a screen reader's reach. */
const windowInert = (page: Page) => page.$eval("[data-slot=sidebar-wrapper]", (el: Element) => (el as HTMLElement).inert);

/** A command as the menu sends it: its item's own click, found by the command (its id), whatever its label and key say. */
const menu = (launched: ElectronApplication, command: string) =>
	launched.evaluate(({ BrowserWindow, Menu }: any, id: string) => {
		const found = Menu.getApplicationMenu()?.getMenuItemById(id);
		if (!found) throw new Error(`no menu item for ${id}`);
		found.click(found, BrowserWindow.getAllWindows()[0], undefined);
	}, command);

test("the browser beside a conversation is laid over the whole window and back: the same one view, under a bar of the app's own page, and an approval is still answered", { timeout: 120_000 }, async () => {
	app = await launchApp({
		...process.env,
		PWTEST_SOCKETS_DIR: socketsDir,
		PLAYWRIGHT_BROWSERS_PATH: browsers,
		PINE_HOME: home,
		PINE_DESKTOP_DATA: dataDir,
		PINE_SKIP_DOWNLOADS: "1",
		PINE_DESKTOP_DEV_URL: "",
		PINE_DESKTOP_RELEASES: "",
	});
	const page = await app.firstWindow();
	await page.waitForSelector("[data-slot=tab][data-active]", { timeout: patient(40_000) });
	const appAddress = page.url();

	await openViaAgent(page, "open main page", `${siteUrl}/main`, "Main page open.", (allow) => allow.click());
	const inPanel = await laidOverPlace(app, page, "panel", "the page over its place in the side panel");
	assert.ok(inPanel.views[0].url.endsWith("/main"));
	assert.equal(await page.getAttribute("[data-slot=code-panel] [data-action=full]", "aria-pressed"), "false");
	assert.equal(await page.locator("[data-slot=browser-full]").count(), 0);

	// On: the frame at the root, the place outside the panel, and still one view of the same page, now over that place.
	await page.click("[data-slot=code-panel] [data-action=full]");
	await page.waitForSelector("[data-slot=browser-full] [data-slot=browser-page][data-state=full]", { timeout: patient(20_000) });
	const full = await laidOverPlace(app, page, "full", "the page over its place in the whole window");
	assert.equal(full.views[0].url, inPanel.views[0].url, "the same page, not another one");
	assert.equal(full.views[0].ownSession, false, "the page's session is not the app's own");
	assert.equal(await page.getAttribute("[data-slot=browser-full] [data-action=full]", "aria-pressed"), "true");
	assert.deepEqual(
		await page.evaluate(() => ({ places: document.querySelectorAll("[data-slot=browser-page]").length, inPanel: document.querySelectorAll("[data-slot=code-panel] [data-slot=browser]").length })),
		{ places: 1, inPanel: 0 },
		"one place for the page, and none in the side panel meanwhile",
	);
	// The button that led here went with the panel's browser: the keyboard is on the way back, and what the frame hides is out of reach.
	await focusOn(page, "[data-slot=browser-full-bar] [data-action=leave-full]");
	assert.equal(await windowInert(page), true);

	// The bar is the app's own page, and the web page does not lie over it.
	const bar = await boxOf(page, "[data-slot=browser-full-bar]");
	const view = full.views[0].bounds;
	assert.ok(bar.width > 0 && bar.height > 0);
	assert.ok(bar.y + bar.height <= view.y || view.y + view.height <= bar.y || bar.x + bar.width <= view.x || view.x + view.width <= bar.x, `the page lies over the bar: ${JSON.stringify({ bar, view })}`);

	// An approval while on: the page is taken away while the question is there, so that nothing lies over it, and comes back after the answer.
	await openViaAgent(page, "open the other page", `${otherUrl}/two`, "Other page open.", async (allow) => {
		await settles(() => children(app!), (views) => views.length === 0, "no page over the app's question");
		await allow.click();
	});
	await page.waitForSelector("[data-slot=browser-full] [data-slot=browser-page][data-state=full]", { timeout: patient(20_000) });
	const answered = await laidOverPlace(app, page, "full", "the page back over its place after the answer");
	assert.ok(answered.views[0].url.endsWith("/two"), JSON.stringify(answered.views));

	// Off by the bar's own action: back in the panel, one view.
	await page.click("[data-slot=browser-full-bar] [data-action=leave-full]");
	await page.waitForSelector("[data-slot=browser-full]", { state: "detached", timeout: patient(20_000) });
	await laidOverPlace(app, page, "panel", "the page back over its place in the side panel");
	assert.equal(await page.getAttribute("[data-slot=code-panel] [data-action=full]", "aria-pressed"), "false");
	// The keyboard is on the button that leads there again, and the window is the owner's again.
	await focusOn(page, "[data-slot=code-panel] [data-action=full]");
	assert.equal(await windowInert(page), false);

	// On and off by the menu's command, which is the way out while the focus is inside the page.
	await menu(app, "browser-full");
	await page.waitForSelector("[data-slot=browser-full] [data-slot=browser-page][data-state=full]", { timeout: patient(20_000) });
	await laidOverPlace(app, page, "full", "the page over the whole window by the menu");
	await menu(app, "browser-full");
	await page.waitForSelector("[data-slot=browser-full]", { state: "detached", timeout: patient(20_000) });
	const back = await laidOverPlace(app, page, "panel", "the page back in the side panel by the menu");
	assert.equal(back.views[0].ownSession, false);

	// Another command of the menu changes what the frame would hide: the browser goes back into the panel first.
	await menu(app, "browser-full");
	await page.waitForSelector("[data-slot=browser-full]", { timeout: patient(20_000) });
	await menu(app, "settings");
	await page.waitForSelector("[data-slot=browser-full]", { state: "detached", timeout: patient(20_000) });
	await laidOverPlace(app, page, "panel", "the page back in the side panel beside the settings");

	// Another conversation in front by a road that is no command (a line of the palette): the mode ends there, and
	// does not come back by itself when its conversation is in front again.
	await menu(app, "browser-full");
	await page.waitForSelector("[data-slot=browser-full]", { timeout: patient(20_000) });
	await menu(app, "palette");
	await page.click('[data-slot=command-item][data-value="a:main"]', { timeout: patient(20_000) });
	await page.waitForSelector("[data-slot=tab][data-agent=main][data-active]:not([data-session=main])", { timeout: patient(20_000) });
	await page.waitForSelector("[data-slot=browser-full]", { state: "detached", timeout: patient(20_000) });
	await page.click("[data-slot=tab][data-agent=main][data-session=main]");
	await laidOverPlace(app, page, "panel", "the page in the side panel when its conversation is in front again");
	assert.equal(await page.locator("[data-slot=browser-full]").count(), 0, "the browser came back over the whole window unasked");

	assert.equal(page.url(), appAddress, "the app's own page went nowhere");
});
