// Pure-Node Tier 1 renderer security boundaries (no Electron, no browser):
// - Markdown CLEAN schema strips active HTML, scripts, forms, frames, svg, media, event handlers,
//   styles, classes, ids, and javascript: links while keeping safe data: images and http(s) links.
// - Page CSP and View CSP block external fetches and lock view frames down.
// - Electron BrowserWindow enforces nodeIntegration: false, contextIsolation: true, sandbox: true.
// - View iframe uses sandbox="allow-scripts" only (never allow-same-origin or forms/popups).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import rehypeSanitize from "rehype-sanitize";
import { pageCsp, VIEW_CSP } from "../electron/daemon.ts";
import { CLEAN } from "../src/markdown-clean.ts";

const root = path.resolve(import.meta.dirname, "..");

type HastNode = { type: string; tagName?: string; properties?: Record<string, unknown>; value?: string; children?: HastNode[] };

function walk(node: HastNode, visit: (n: HastNode) => void) {
	visit(node);
	for (const c of node.children ?? []) walk(c, visit);
}

test("CLEAN strips scripts, styles, forms, frames, svg, media, event handlers, and javascript: URLs", () => {
	const sanitize = rehypeSanitize(CLEAN) as (tree: HastNode) => HastNode;
	const tree: HastNode = {
		type: "root",
		children: [
			{ type: "element", tagName: "script", properties: {}, children: [{ type: "text", value: "window.hacked=1" }] },
			{ type: "element", tagName: "style", properties: {}, children: [{ type: "text", value: "body{display:none}" }] },
			{ type: "element", tagName: "iframe", properties: { src: "https://evil.example" }, children: [] },
			{ type: "element", tagName: "svg", properties: {}, children: [{ type: "element", tagName: "circle", properties: { r: "5" }, children: [] }] },
			{ type: "element", tagName: "video", properties: { src: "https://evil.example/v.mp4" }, children: [] },
			{ type: "element", tagName: "object", properties: { data: "x" }, children: [] },
			{ type: "element", tagName: "form", properties: { action: "https://evil.example" }, children: [{ type: "element", tagName: "input", properties: { name: "q" }, children: [] }] },
			{ type: "element", tagName: "a", properties: { href: "javascript:window.hacked=2" }, children: [{ type: "text", value: "bad" }] },
			{ type: "element", tagName: "a", properties: { href: "https://example.com/docs" }, children: [{ type: "text", value: "good" }] },
			{ type: "element", tagName: "div", properties: { style: "color:red", className: ["evil"], id: "evil", dataX: "1", ariaLabel: "evil", onclick: "window.hacked=4" }, children: [{ type: "text", value: "styled" }] },
			{ type: "element", tagName: "img", properties: { src: "data:image/png;base64,AAAA", alt: "dot" }, children: [] },
		],
	};

	const out = sanitize(tree);
	const tags: string[] = [];
	const attrs: Record<string, Record<string, unknown>> = {};
	const texts: string[] = [];
	walk(out, (n) => {
		if (n.type === "element" && n.tagName) {
			tags.push(n.tagName);
			attrs[n.tagName] = { ...(attrs[n.tagName] ?? {}), ...(n.properties ?? {}) };
		}
		if (n.type === "text" && n.value) texts.push(n.value);
	});

	for (const forbidden of ["script", "style", "iframe", "svg", "video", "object", "form", "input"]) {
		assert.equal(tags.includes(forbidden), false, `CLEAN must strip <${forbidden}>`);
	}
	assert.equal(texts.some((t) => t.includes("hacked") || t.includes("display:none")), false, "stripped tag text must not survive");
	assert.equal(attrs.a?.href, "https://example.com/docs", "https link kept, javascript: link dropped");
	assert.equal(attrs.img?.src, "data:image/png;base64,AAAA", "data: image kept");
	assert.deepEqual(attrs.div, {}, "div keeps no style, class, id, data-*, aria-*, or onclick");
	assert.deepEqual(CLEAN.clobber, [], "clobber disabled (no user-content ids)");
});

test("CSP and Electron webPreferences isolate renderer and sandbox view frames", () => {
	const csp = pageCsp({ frame: ["app://pine/view.html"] });
	assert.match(csp, /default-src 'none'/);
	assert.match(csp, /script-src 'self'/);
	assert.match(csp, /connect-src 'self'/);
	assert.match(csp, /object-src 'none'/);
	assert.match(csp, /base-uri 'none'/);
	assert.match(csp, /form-action 'none'/);
	assert.match(csp, /frame-src app:\/\/pine\/view\.html/);
	assert.doesNotMatch(csp, /img-src[^;]*https?:/, "page CSP never allows remote http(s) image fetches");

	assert.match(VIEW_CSP, /default-src 'none'/);
	assert.match(VIEW_CSP, /connect-src 'none'/);
	assert.match(VIEW_CSP, /img-src data: blob:/);

	const main = fs.readFileSync(path.join(root, "electron/main.ts"), "utf8");
	assert.match(main, /contextIsolation:\s*true/);
	assert.match(main, /sandbox:\s*true/);
	assert.match(main, /nodeIntegration:\s*false/);
	assert.match(main, /path\.relative\(dist, file\)\.toLowerCase\(\) === "view\.html"/, "case-insensitive view.html CSP check");

	const view = fs.readFileSync(path.join(root, "src/View.tsx"), "utf8");
	assert.match(view, /<iframe[^>]*src="view\.html"[^>]*sandbox="allow-scripts"/, "view iframe must be sandboxed with allow-scripts only");
	assert.doesNotMatch(view, /sandbox="[^"]*allow-same-origin/, "view iframe must never allow-same-origin");
});
