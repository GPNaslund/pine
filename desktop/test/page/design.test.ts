// Design mode in the desktop store (no window): opening/closing via /design or agent tool call,
// syncing element selection and annotation pins, and attaching pins to submitted prompts.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { mockMsg, textOf } from "../../../test/support/harness.ts";
import { openPage, type Page } from "../support/page.ts";

function lastUserPrompt(p: Page, needle: string): string | undefined {
	for (const r of [...p.h.mock.state.requests].reverse()) {
		const said = r.body.messages.filter((m: any) => m.role === "user").map((m: any) => textOf(m.content)).find((t: string) => t.includes(needle));
		if (said !== undefined) return said;
	}
	return undefined;
}

test("design pane opens via /design, syncs pins into submitted prompt, and clears pins", async (t) => {
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());

	const folder = fs.mkdtempSync(path.join(os.tmpdir(), "pine-page-design-"));
	t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
	fs.writeFileSync(path.join(folder, "flyer.html"), `<!doctype html><html><body><h1 class="title">Hello</h1></body></html>`);

	const tab = p.tab();
	await p.until(() => tab.loaded, "tab loaded");
	p.h.pine.agents.setFolder(tab.agent, tab.session, folder);
	tab.folder = folder;

	// Open Design in the code panel via /design flyer.html
	const { runSlash } = await p.load<typeof import("../../src/commands.ts")>("commands.ts");
	await runSlash("design flyer.html", tab);
	await p.until(() => p.store.shown("code") && p.store.codeView === "design" && tab.design.open && tab.design.activeFile === "flyer.html", "design opened in code panel on flyer.html");

	// Select an element and add an annotation pin.
	await p.store.updateDesign(tab, {
		selection: {
			file: "flyer.html",
			nodeId: "n2",
			tag: "h1",
			classes: ["title"],
			selector: "body > h1.title",
			lines: { start: 1, end: 1 },
			text: "Hello",
		},
	});
	await p.store.addDesignPin(tab, {
		file: "flyer.html",
		nodeId: "n2",
		tag: "h1",
		selector: "body > h1.title",
		lines: { start: 1, end: 1 },
		text: "Hello",
		note: "Use Playfair Display and make it larger",
		x: 100,
		y: 40,
	});
	assert.equal(tab.design.pins.length, 1);

	// Submitting a message prepends formatted design annotations and clears pins.
	await p.store.submit(tab, mockMsg([{ text: "DESIGN-DONE" }], "Please update the flyer "));
	await p.until(() => p.answers().includes("DESIGN-DONE") && !tab.busy, "agent answered design feedback");

	const prompt = lastUserPrompt(p, "Please update the flyer");
	assert.ok(prompt, "prompt reached model");
	assert.match(prompt, /\[Design annotations\]/);
	assert.match(prompt, /Use Playfair Display and make it larger/);
	assert.equal(tab.design.pins.length, 0, "pins cleared after submit");

	// /design off closes the code panel and persists open: false.
	await runSlash("design off", tab);
	await p.until(() => !p.store.shown("code") && !tab.design.open, "design closed");
});

test("agent calling design tool automatically opens the Design pane in the UI over SSE", async (t) => {
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());

	const folder = fs.mkdtempSync(path.join(os.tmpdir(), "pine-page-design-agent-"));
	t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
	fs.writeFileSync(path.join(folder, "poster.html"), `<!doctype html><html><body><h1>Poster</h1></body></html>`);

	const tab = p.tab();
	await p.until(() => tab.loaded, "tab loaded");
	p.h.pine.agents.setFolder(tab.agent, tab.session, folder);
	tab.folder = folder;

	assert.equal(p.store.shown("code") && p.store.codeView === "design", false);

	await p.store.submit(
		tab,
		mockMsg(
			[
				{ tools: [{ name: "design", args: { action: "open", file: "poster.html", preset: "square" } }] },
				{ text: "OPENED-BY-AGENT" },
			],
			"design a square poster ",
		),
	);
	await p.until(() => p.answers().includes("OPENED-BY-AGENT") && !tab.busy, "agent turn finished");
	await p.until(() => p.store.shown("code") && p.store.codeView === "design" && tab.design.activeFile === "poster.html" && tab.design.preset === "square", "design tab auto-opened in code panel from agent tool call");
});

test("creating a blank flyer in an empty folder creates designs/ and opens it cleanly", async (t) => {
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());

	const folder = fs.mkdtempSync(path.join(os.tmpdir(), "pine-page-design-blank-"));
	t.after(() => fs.rmSync(folder, { recursive: true, force: true }));

	const tab = p.tab();
	await p.until(() => tab.loaded, "tab loaded");
	p.h.pine.agents.setFolder(tab.agent, tab.session, folder);
	tab.folder = folder;

	assert.equal(fs.existsSync(path.join(folder, "designs")), false);

	const { api } = await p.load<typeof import("../../src/api.ts")>("api.ts");
	const { blankDesignHtml } = await import("../../../src/design.ts");
	const html = blankDesignHtml("Untitled Flyer", "flyer-a4");

	// Matches Design.tsx createBlank: create file (and missing parent `designs/`) then write HTML.
	await api.changeFiles(tab.agent, tab.session, { op: "file", path: "designs/flyer.html" });
	await api.writeFile(tab.agent, tab.session, "designs/flyer.html", html);
	await p.store.openDesign(tab, "designs/flyer.html");

	assert.equal(fs.existsSync(path.join(folder, "designs/flyer.html")), true);
	const bundle = await api.designBundle(tab.agent, tab.session, "designs/flyer.html");
	assert.match(bundle.html, /794x1123/);
	assert.equal(tab.design.activeFile, "designs/flyer.html");
});

test("/design supports @file syntax, folder paths, and file rename/duplicate/delete", async (t) => {
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());

	const folder = fs.mkdtempSync(path.join(os.tmpdir(), "pine-page-design-files-"));
	t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
	fs.mkdirSync(path.join(folder, "designs"));
	fs.writeFileSync(path.join(folder, "designs/hero.html"), `<!doctype html><html><body><h1>Hero</h1></body></html>`);

	const tab = p.tab();
	await p.until(() => tab.loaded, "tab loaded");

	const { runSlash } = await p.load<typeof import("../../src/commands.ts")>("commands.ts");
	const { api } = await p.load<typeof import("../../src/api.ts")>("api.ts");

	// `/design <folder-path>` switches the conversation folder and opens Design in the code panel.
	await runSlash(`design ${folder}`, tab);
	await p.until(() => tab.folder === folder && p.store.shown("code") && p.store.codeView === "design", "design opened folder in code panel");

	// `/code files` switches tabs within the same code panel, `/code design` switches back.
	await runSlash("code files", tab);
	assert.equal(p.store.codeView, "files");
	assert.equal(p.store.shown("code"), true);
	await runSlash("code design", tab);
	assert.equal(p.store.codeView, "design");
	assert.equal(tab.design.open, true);

	// `/design @designs/hero.html` strips leading `@` and opens the file.
	await runSlash("design @designs/hero.html", tab);
	await p.until(() => tab.design.activeFile === "designs/hero.html", "design opened @file");

	// Rename, duplicate, and delete through changeFiles.
	await api.changeFiles(tab.agent, tab.session, { op: "rename", path: "designs/hero.html", to: "designs/launch.html" });
	assert.equal(fs.existsSync(path.join(folder, "designs/launch.html")), true);
	assert.equal(fs.existsSync(path.join(folder, "designs/hero.html")), false);

	const copied = await api.changeFiles(tab.agent, tab.session, { op: "copy", paths: ["designs/launch.html"], into: "designs" });
	assert.equal(copied.paths.length, 1);
	assert.equal(fs.existsSync(path.join(folder, copied.paths[0])), true);

	await api.changeFiles(tab.agent, tab.session, { op: "delete", paths: [copied.paths[0]] });
	assert.equal(fs.existsSync(path.join(folder, copied.paths[0])), false);

	// Switching to a different design file clears stale element selection from the previous file.
	fs.writeFileSync(path.join(folder, "designs/second.html"), `<!doctype html><html><body><h1>Second</h1></body></html>`);
	await p.store.updateDesign(tab, {
		selection: { file: "designs/launch.html", nodeId: "dyn1", tag: "h1", classes: [], selector: "#title" },
	});
	assert.equal(tab.design.selection?.nodeId, "dyn1");
	await p.store.openDesign(tab, "designs/second.html");
	assert.equal(tab.design.activeFile, "designs/second.html");
	assert.equal(tab.design.selection, undefined, "stale selection cleared when switching design files");
});
