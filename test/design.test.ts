import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
	blankDesignHtml,
	extractArtboardMeta,
	extractTokens,
	formatDesignNote,
	formatDesignPinsForPrompt,
	formatDesignStatus,
	instrumentHtml,
	parseHtmlSource,
	patchHtml,
	sanitizeDesignState,
} from "../src/design.ts";
import { bundleDesignFile, exportStandaloneHtml, listDesignFiles } from "../src/workspace-view.ts";
import { harness, mockMsg, notesOf } from "./support/harness.ts";

const SAMPLE_HTML = `<!doctype html>
<html lang="en">
<head>
	<meta charset="utf-8" />
	<meta name="pine-artboard" content="794x1123" data-label="A4 Flyer" />
	<title>Meetup Flyer</title>
	<style>
		:root {
			--brand: #2563eb;
			--bg: #ffffff;
			--radius: 16px;
		}
		.hero { color: var(--brand); }
	</style>
</head>
<body>
	<main class="poster" id="flyer">
		<h1 class="hero" style="font-size: 48px; color: #111">Spring Meetup</h1>
		<p class="lead">Join us for demos and snacks.</p>
		<a class="cta" href="https://example.com" onclick="alert(1)">RSVP Now</a>
		<a class="bad" href="javascript:alert(2)">Bad Link</a>
		<script>window.evil = true;</script>
	</main>
</body>
</html>
`;

test("design core: parseHtmlSource, extractTokens, extractArtboardMeta, and instrumentHtml sanitization", () => {
	const parsed = parseHtmlSource(SAMPLE_HTML);
	assert.ok(parsed.nodes.length >= 6);
	const h1 = parsed.nodes.find((n) => n.tag === "h1");
	assert.ok(h1, "h1 found");
	assert.equal(h1.attrs.find((a) => a.name === "class")?.value, "hero");
	assert.equal(h1.textPreview, "Spring Meetup");
	assert.equal(h1.lineStart, 18);
	assert.equal(h1.lineEnd, 18);

	const meta = extractArtboardMeta(SAMPLE_HTML);
	assert.deepEqual(meta, { width: 794, height: 1123, label: "A4 Flyer" });

	const tokens = extractTokens(SAMPLE_HTML);
	assert.deepEqual(
		tokens.map((t) => [t.name, t.value]),
		[
			["--brand", "#2563eb"],
			["--bg", "#ffffff"],
			["--radius", "16px"],
		],
	);

	const instrumented = instrumentHtml(SAMPLE_HTML);
	assert.ok(instrumented.html.includes(`data-pine-id="${h1.nodeId}"`), "assigns data-pine-id to elements");
	assert.doesNotMatch(instrumented.html, /<script/i, "strips <script> tags");
	assert.doesNotMatch(instrumented.html, /window\.evil/, "strips script contents");
	assert.doesNotMatch(instrumented.html, /\bonclick=/i, "strips on* event handlers");
	assert.doesNotMatch(instrumented.html, /javascript:/i, "strips javascript: URLs");
});

test("design core: patchHtml surgically edits text, styles, attrs, tokens, duplicate, move, and delete", () => {
	const parsed = parseHtmlSource(SAMPLE_HTML);
	const h1 = parsed.nodes.find((n) => n.tag === "h1")!;
	const p = parsed.nodes.find((n) => n.tag === "p")!;
	const cta = parsed.nodes.find((n) => n.tag === "a" && n.attrs.some((a) => a.name === "class" && a.value === "cta"))!;

	// setText
	const r1 = patchHtml(SAMPLE_HTML, { op: "setText", nodeId: h1.nodeId, text: "Autumn <Launch> & Party" });
	assert.ok(r1.changed);
	assert.ok(r1.html.includes(">Autumn &lt;Launch&gt; &amp; Party</h1>"));

	// setStyle merges existing declarations and removes empty ones
	const r2 = patchHtml(SAMPLE_HTML, { op: "setStyle", nodeId: h1.nodeId, styles: { color: "#e11d48", "letter-spacing": "-0.02em", "font-size": "" } });
	assert.ok(r2.changed);
	assert.match(r2.html, /<h1 class="hero" style="color: #e11d48; letter-spacing: -0\.02em">/);

	// setAttr updates and removes attributes, refuses on* handlers
	const r3 = patchHtml(SAMPLE_HTML, { op: "setAttr", nodeId: cta.nodeId, name: "href", value: "https://pine.example/rsvp" });
	assert.ok(r3.changed);
	assert.ok(r3.html.includes(`href="https://pine.example/rsvp"`));
	const r3bad = patchHtml(SAMPLE_HTML, { op: "setAttr", nodeId: cta.nodeId, name: "onerror", value: "alert(1)" });
	assert.equal(r3bad.changed, false, "refuses on* attribute injection");

	// setToken updates :root CSS custom property cleanly
	const r4 = patchHtml(SAMPLE_HTML, { op: "setToken", name: "--brand", value: "#10b981" });
	assert.ok(r4.changed);
	assert.ok(r4.html.includes("--brand: #10b981;"));
	assert.ok(r4.html.includes("--bg: #ffffff;"), "leaves neighboring tokens intact");

	// duplicate inserts a copy right after the element
	const r5 = patchHtml(SAMPLE_HTML, { op: "duplicate", nodeId: p.nodeId });
	assert.ok(r5.changed);
	assert.equal(r5.html.match(/Join us for demos and snacks\./g)?.length, 2);

	// move swaps adjacent siblings
	const r6 = patchHtml(SAMPLE_HTML, { op: "move", nodeId: p.nodeId, direction: "up" });
	assert.ok(r6.changed);
	assert.ok(r6.html.indexOf('<p class="lead">') < r6.html.indexOf('<h1 class="hero"'));

	// delete removes the element
	const r7 = patchHtml(SAMPLE_HTML, { op: "delete", nodeId: p.nodeId });
	assert.ok(r7.changed);
	assert.equal(r7.html.includes("Join us for demos and snacks."), false);
});

test("design core: note, status, prompt formatters and blank template", () => {
	const blank = blankDesignHtml("Event Poster", "flyer-a4");
	assert.match(blank, /name="pine-artboard" content="794x1123"/);
	assert.match(blank, /Event Poster/);

	const state = {
		open: true,
		files: ["flyer.html"],
		activeFile: "flyer.html",
		preset: "flyer-a4" as const,
		selection: {
			file: "flyer.html",
			nodeId: "n5",
			tag: "h1",
			classes: ["hero"],
			selector: "main#flyer > h1.hero",
			lines: { start: 18, end: 18 },
			text: "Spring Meetup",
			styles: { "font-size": "48px", color: "rgb(17, 17, 17)" },
			rect: { x: 40, y: 60, width: 420, height: 64 },
		},
		pins: [
			{
				id: "p1",
				file: "flyer.html",
				nodeId: "n5",
				tag: "h1",
				selector: "main#flyer > h1.hero",
				lines: { start: 18, end: 18 },
				text: "Spring Meetup",
				note: "Make this bolder and warm terracotta",
				x: 120,
				y: 80,
				at: Date.now(),
			},
		],
		updatedAt: Date.now(),
	};

	const note = formatDesignNote(state);
	assert.ok(note);
	assert.match(note, /flyer\.html/);
	assert.match(note, /main#flyer > h1\.hero/);
	assert.match(note, /lines 18/);
	assert.match(note, /1 pinned annotation/);

	const status = formatDesignStatus(state);
	assert.match(status, /Design pane: open/);
	assert.match(status, /Make this bolder and warm terracotta/);

	const prompt = formatDesignPinsForPrompt(state.pins);
	assert.match(prompt, /\[Design annotations\]/);
	assert.match(prompt, /1\. flyer\.html:18/);
	assert.match(prompt, /Make this bolder and warm terracotta/);
});

test("workspace-view: listDesignFiles, bundleDesignFile (with traversal/symlink blocks), and exportStandaloneHtml", () => {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pine-design-ws-"));
	const outside = fs.mkdtempSync(path.join(os.tmpdir(), "pine-design-out-"));
	try {
		fs.writeFileSync(path.join(outside, "secret.png"), Buffer.from("SECRET"));
		fs.mkdirSync(path.join(tmp, "assets"), { recursive: true });
		fs.mkdirSync(path.join(tmp, "node_modules/pkg"), { recursive: true });
		fs.writeFileSync(path.join(tmp, "node_modules/pkg/ignored.html"), "<h1>skip</h1>");
		fs.writeFileSync(path.join(tmp, "assets/logo.svg"), `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>`);
		fs.writeFileSync(path.join(tmp, "assets/theme.css"), `.hero { background-image: url("./logo.svg"); }`);
		fs.symlinkSync(path.join(outside, "secret.png"), path.join(tmp, "assets/escape.png"));
		fs.writeFileSync(
			path.join(tmp, "flyer.html"),
			`<!doctype html><html><head><link rel="stylesheet" href="assets/theme.css"></head><body><img src="assets/logo.svg"><img src="../secret.png"><img src="assets/escape.png"></body></html>`,
		);

		const list = listDesignFiles(tmp);
		assert.deepEqual(list, ["flyer.html"]);

		const bundle = bundleDesignFile(tmp, "flyer.html");
		assert.ok(bundle);
		assert.equal(bundle.file, "flyer.html");
		assert.ok(bundle.assets["assets/theme.css"], "bundles local stylesheet");
		assert.ok(bundle.assets["assets/logo.svg"], "bundles nested CSS and img asset");
		assert.equal(bundle.assets["../secret.png"], undefined, "blocks parent traversal");
		assert.equal(bundle.assets["assets/escape.png"], undefined, "blocks symlink escaping root");

		const exported = exportStandaloneHtml(tmp, "flyer.html");
		assert.ok(exported);
		assert.equal(exported.name, "flyer.html");
		assert.ok(exported.html.includes("<style>"), "inlines local stylesheet");
		assert.ok(exported.html.includes("data:image/svg+xml;base64,"), "inlines local svg as data URI");
		assert.equal(exported.html.includes("SECRET"), false, "never leaks escaped files");
	} finally {
		fs.rmSync(tmp, { recursive: true, force: true });
		fs.rmSync(outside, { recursive: true, force: true });
	}
});

test("daemon end-to-end: design tool, HTTP endpoints, contextNote selection awareness, and untrusted exclusion", async (t) => {
	const h = await harness({
		pine: { main: "main", http: { port: 0 } },
		agents: { main: {} },
	});
	t.after(() => h.close());

	const base = `http://127.0.0.1:${h.pine.http!.port}`;
	const get = async (url: string) => {
		const res = await fetch(base + url, { headers: { authorization: `Bearer ${h.pine.token}` } });
		return { status: res.status, body: (await res.json()) as any };
	};
	const post = async (url: string, body: unknown) => {
		const res = await fetch(base + url, {
			method: "POST",
			headers: { authorization: `Bearer ${h.pine.token}`, "content-type": "application/json" },
			body: JSON.stringify(body),
		});
		return { status: res.status, body: (await res.json()) as any };
	};

	const folder = fs.mkdtempSync(path.join(os.tmpdir(), "pine-design-conv-"));
	t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
	fs.writeFileSync(path.join(folder, "poster.html"), SAMPLE_HTML);

	const session = "design-e2e";
	h.pine.agents.setFolder("main", session, folder);

	// Listen for pine/design bus event when agent opens design mode.
	const events: unknown[] = [];
	const unsub = h.pine.bus.subscribe("pine/design", (ev) => void events.push(ev.payload));
	t.after(unsub);

	// 1. Agent calls design tool with action: "list" and "open".
	const r1 = await h.pine.agents.run({
		agent: "main",
		session,
		trust: "owner",
		prompt: mockMsg([
			{ tools: [{ name: "design", args: { action: "list" } }, { name: "design", args: { action: "open", file: "poster.html", preset: "flyer-a4" } }] },
			{ text: "OPENED-DESIGN" },
		]),
	});
	assert.equal(r1.text, "OPENED-DESIGN");
	assert.ok(events.some((p: any) => p.agent === "main" && p.session === session && p.source === "agent" && p.state?.open === true && p.state?.activeFile === "poster.html"));

	// 2. HTTP GET /agents/:id/design and view/design endpoints return live state, list, bundle, export.
	const getRes = await get(`/agents/main/design?session=${session}`);
	assert.equal(getRes.status, 200);
	assert.equal(getRes.body.open, true);
	assert.equal(getRes.body.activeFile, "poster.html");
	assert.equal(getRes.body.preset, "flyer-a4");

	const listRes = await get(`/agents/main/view/design/list?session=${session}`);
	assert.equal(listRes.status, 200);
	assert.deepEqual(listRes.body.files, ["poster.html"]);

	const bundleRes = await get(`/agents/main/view/design/bundle?session=${session}&file=poster.html`);
	assert.equal(bundleRes.status, 200);
	assert.equal(bundleRes.body.file, "poster.html");
	assert.ok(bundleRes.body.html.includes("Spring Meetup"));

	const exportRes = await get(`/agents/main/view/design/export?session=${session}&file=poster.html`);
	assert.equal(exportRes.status, 200);
	assert.equal(exportRes.body.name, "poster.html");

	// 3. UI posts an element selection and pin via POST /agents/:id/design.
	const postRes = await post("/agents/main/design", {
		session,
		selection: {
			file: "poster.html",
			nodeId: "n4",
			tag: "h1",
			classes: ["hero"],
			selector: "main#flyer > h1.hero",
			lines: { start: 18, end: 18 },
			text: "Spring Meetup",
			styles: { "font-size": "48px", color: "rgb(17, 17, 17)" },
		},
		pins: [
			{
				id: "pin-1",
				file: "poster.html",
				nodeId: "n4",
				tag: "h1",
				selector: "main#flyer > h1.hero",
				lines: { start: 18, end: 18 },
				note: "Center this headline",
				x: 100,
				y: 50,
				at: Date.now(),
			},
		],
	});
	assert.equal(postRes.status, 200);
	assert.equal(postRes.body.selection?.selector, "main#flyer > h1.hero");
	assert.equal(postRes.body.pins.length, 1);

	// 4. Next agent turn receives the selection in <pine-note> AND can read full details via design({ action: "status" }).
	const reqBefore = h.mock.state.requests.length;
	const r2 = await h.pine.agents.run({
		agent: "main",
		session,
		trust: "owner",
		prompt: mockMsg([
			{ tools: [{ name: "design", args: { action: "status" } }, { name: "design", args: { action: "clear_pins" } }] },
			{ text: "SAW-SELECTION" },
		]),
	});
	assert.equal(r2.text, "SAW-SELECTION");
	const turnReq = h.mock.state.requests[reqBefore];
	const notes = notesOf(turnReq).join("\n");
	assert.match(notes, /Design pane is open/, "agent prompt includes design pane note");
	assert.match(notes, /main#flyer > h1\.hero/, "agent prompt includes currently selected element");
	assert.match(notes, /1 pinned annotation/, "agent prompt includes pin count");

	// Pins were cleared by design({ action: "clear_pins" }).
	const afterClear = await get(`/agents/main/design?session=${session}`);
	assert.equal(afterClear.body.pins.length, 0);

	// 5. Untrusted runs never receive the design tool.
	const untrustedBefore = h.mock.state.requests.length;
	await h.pine.agents.run({ agent: "main", session: "ext-1", trust: "untrusted", prompt: mockMsg([{ text: "UNTRUSTED-OK" }]) });
	const untrustedReq = h.mock.state.requests[untrustedBefore];
	assert.equal(h.toolsOffered(untrustedReq).includes("design"), false, "untrusted session must not have design tool");
});

test("design JS bundling, stripScripts: false instrumentation, and dyn* nodeId sanitization", () => {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pine-design-js-"));
	try {
		fs.mkdirSync(path.join(tmp, "js"), { recursive: true });
		fs.writeFileSync(path.join(tmp, "js/app.js"), "console.log('ok');");
		fs.writeFileSync(path.join(tmp, "js/mod.mjs"), "export const x = 1;");
		const rawHtml = `<!doctype html><html><body><noscript>Need JS</noscript><div id="root"></div><button onclick="go()">Go</button><script src="js/app.js"></script><script type="module" src="js/mod.mjs"></script></body></html>`;
		fs.writeFileSync(path.join(tmp, "app.html"), rawHtml);

		const bundle = bundleDesignFile(tmp, "app.html");
		assert.ok(bundle);
		assert.equal(bundle.assets["js/app.js"]?.mime, "text/javascript; charset=utf-8");
		assert.equal(bundle.assets["js/mod.mjs"]?.mime, "text/javascript; charset=utf-8");

		const inst = instrumentHtml(rawHtml, {
			baseFile: "app.html",
			assetMap: { "js/app.js": "pine-asset://js/app.js", "js/mod.mjs": "pine-asset://js/mod.mjs" },
			stripScripts: false,
		});
		assert.match(inst.html, /<script src="pine-asset:\/\/js\/app\.js">/);
		assert.match(inst.html, /<script type="module" src="pine-asset:\/\/js\/mod\.mjs">/);
		assert.match(inst.html, /onclick="go\(\)"/);
		assert.doesNotMatch(inst.html, /<script[^>]*data-pine-id=/);
		assert.doesNotMatch(inst.html, /<noscript[^>]*data-pine-id=/);
		assert.match(inst.html, /<div id="root" data-pine-id="n\d+">/);

		const state = sanitizeDesignState({
			open: true,
			activeFile: "app.html",
			selection: { file: "app.html", nodeId: "dyn12", tag: "h1", classes: [], selector: "#js-title" },
			pins: [{ id: "p1", file: "app.html", nodeId: "dyn12", tag: "h1", selector: "#js-title", note: "Larger font", x: 10, y: 20, at: 1 }],
		});
		assert.equal(state.selection?.nodeId, "dyn12", "preserves dyn* nodeId on JS-rendered selection");
		assert.equal(state.pins[0]?.nodeId, "dyn12", "preserves dyn* nodeId on JS-rendered pin");

		// Explicit activeFile: null must keep activeFile undefined even if files list still has entries.
		const closed = sanitizeDesignState({ activeFile: null }, { ...state, files: ["app.html"] });
		assert.equal(closed.activeFile, undefined, "activeFile: null is respected");
	} finally {
		fs.rmSync(tmp, { recursive: true, force: true });
	}
});

test("per-agent deliberate Design registry isolates agents, ignores untracked HTML, and supports large HTML writes", async (t) => {
	const h = await harness({
		pine: { main: "main", http: { port: 0 } },
		agents: { main: {}, coder: {} },
	});
	t.after(() => h.close());

	const base = `http://127.0.0.1:${h.pine.http!.port}`;
	const get = async (url: string) => {
		const res = await fetch(base + url, { headers: { authorization: `Bearer ${h.pine.token}` } });
		return { status: res.status, body: (await res.json()) as any };
	};
	const post = async (url: string, body: unknown) => {
		const res = await fetch(base + url, {
			method: "POST",
			headers: { authorization: `Bearer ${h.pine.token}`, "content-type": "application/json" },
			body: JSON.stringify(body),
		});
		return { status: res.status, body: (await res.json()) as any };
	};

	// Untracked index.html files sit in both workspaces.
	fs.writeFileSync(path.join(h.workspace("main"), "index.html"), "<html><body>main index</body></html>");
	fs.writeFileSync(path.join(h.workspace("coder"), "index.html"), "<html><body>coder index</body></html>");

	// Neither agent has anything in its Design registry yet.
	const mainEmpty = await get("/agents/main/view/design/registry?session=main");
	assert.equal(mainEmpty.status, 200);
	assert.deepEqual(mainEmpty.body.entries, []);
	const coderEmpty = await get("/agents/coder/view/design/registry?session=main");
	assert.deepEqual(coderEmpty.body.entries, []);

	// Import a >2 MB self-contained HTML design into main's workspace via the owner write endpoint.
	await post("/agents/main/view/files", { session: "main", op: "file", path: "designs/large-export.html" });
	const largeHtml = `<!doctype html><html><body><h1>Big</h1><!-- ${"a".repeat(3_000_000)} --></body></html>`;
	const writeRes = await post("/agents/main/view/write", { session: "main", path: "designs/large-export.html", text: largeHtml });
	assert.equal(writeRes.status, 200, "accepts HTML files larger than 2 MB");

	// Opening it deliberately registers it ONLY for main (never coder).
	await post("/agents/main/design", { session: "main", open: true, activeFile: "designs/large-export.html", files: ["designs/large-export.html"] });
	const mainReg = await get("/agents/main/view/design/registry?session=main");
	assert.equal(mainReg.body.entries.length, 1);
	assert.equal(mainReg.body.entries[0].file, "designs/large-export.html");
	assert.equal(mainReg.body.entries[0].inCurrentFolder, true);

	const coderStillEmpty = await get("/agents/coder/view/design/registry?session=main");
	assert.deepEqual(coderStillEmpty.body.entries, [], "coder agent registry stays untouched");

	// Bundling the >2 MB file succeeds without truncation.
	const bundleRes = await get("/agents/main/view/design/bundle?session=main&file=designs/large-export.html");
	assert.equal(bundleRes.status, 200);
	assert.equal(bundleRes.body.truncated, undefined);
	assert.equal(bundleRes.body.html.length, largeHtml.length);

	// Rename & remove via registry endpoint.
	fs.renameSync(path.join(h.workspace("main"), "designs/large-export.html"), path.join(h.workspace("main"), "designs/renamed.html"));
	const ren = await post("/agents/main/design/registry", { session: "main", action: "rename", file: "designs/large-export.html", to: "designs/renamed.html" });
	assert.equal(ren.status, 200);
	assert.equal(ren.body.entries[0]?.file, "designs/renamed.html");

	const rem = await post("/agents/main/design/registry", { session: "main", action: "remove", file: "designs/renamed.html" });
	assert.equal(rem.status, 200);
	assert.deepEqual(rem.body.entries, []);
});
