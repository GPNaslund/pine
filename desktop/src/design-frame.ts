// The sandboxed artboard frame (design.html). Loaded inside `<iframe sandbox="allow-scripts">`
// with an opaque origin and strict DESIGN_CSP (`script-src 'self'`, `connect-src 'none'`).
// Receives instrumented HTML + local assets from Design.tsx via postMessage, renders the design
// with persistent blob URL caching (zero image flashing on edits), and answers fast hit-tests,
// element measurements, inline text editing, and live resize previews so Design.tsx can render
// crisp 1× screen-space selection rings, handles, labels, and annotation pins at any zoom level.
import { rewriteCssUrls } from "../../src/design.ts";

type ToolMode = "select" | "annotate" | "preview";

type InMsg =
	| {
			type: "render";
			file: string;
			html: string;
			assets?: Record<string, { mime: string; data: string }>;
			selectedId?: string;
			mode: ToolMode;
			pinNodeIds?: string[];
	  }
	| { type: "select"; nodeId?: string; scroll?: boolean }
	| { type: "mode"; mode: ToolMode }
	| { type: "hover"; x: number; y: number }
	| { type: "hover-clear" }
	| { type: "pick"; x: number; y: number; annotate?: boolean }
	| { type: "dblclick"; x: number; y: number }
	| { type: "resize-preview"; nodeId: string; width?: string; height?: string }
	| { type: "resize-commit"; nodeId: string; width?: string; height?: string }
	| { type: "measure"; selectedId?: string; pinNodeIds?: string[] };

interface BoxRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

interface ElementInfo {
	nodeId: string;
	tag: string;
	id?: string;
	classes: string[];
	selector: string;
	label: string;
	text?: string;
	html?: string;
	attrs: Record<string, string>;
	styles: Record<string, string>;
	rect: BoxRect;
}

const tell = (msg: Record<string, unknown>) => window.parent.postMessage(msg, "*");

let currentFile = "";
let mode: ToolMode = "select";
let selectedId: string | undefined;
let lastHoverId: string | undefined;
let editingEl: HTMLElement | undefined;
let editingOrigText = "";
let pinNodeIds: string[] = [];

// Persistent asset blob cache keyed by relative path so edits that don't touch images/fonts
// keep the exact same blob URLs (eliminating image flicker and redundant base64 decoding).
const blobCache = new Map<string, { mime: string; data: string; url: string }>();

// ---- Element inspection helpers ----------------------------------------------------------------

const findEl = (nodeId: string | undefined): HTMLElement | SVGElement | undefined => {
	if (!nodeId) return undefined;
	const found = document.querySelector(`[data-pine-id="${CSS.escape(nodeId)}"]`);
	return found instanceof HTMLElement || found instanceof SVGElement ? found : undefined;
};

function designTarget(raw: EventTarget | null): HTMLElement | SVGElement | undefined {
	let cur = raw instanceof Node ? raw : null;
	while (cur) {
		if ((cur instanceof HTMLElement || cur instanceof SVGElement) && cur.hasAttribute("data-pine-id")) {
			return cur;
		}
		cur = cur.parentNode;
	}
	return undefined;
}

function elementAt(x: number, y: number): HTMLElement | SVGElement | undefined {
	const raw = document.elementFromPoint(x - window.scrollX, y - window.scrollY);
	return designTarget(raw);
}

function rectOf(el: Element): BoxRect {
	const r = el.getBoundingClientRect();
	return {
		x: r.left + window.scrollX,
		y: r.top + window.scrollY,
		width: r.width,
		height: r.height,
	};
}

function labelOf(el: Element, rect: BoxRect): string {
	const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/).filter(Boolean)[0] : "";
	return `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : cls ? `.${cls}` : ""} · ${Math.round(rect.width)}×${Math.round(rect.height)}`;
}

function selectorFor(el: Element): string {
	const parts: string[] = [];
	let cur: Element | null = el;
	while (cur && parts.length < 4) {
		const tag = cur.tagName.toLowerCase();
		if (cur.id && /^[A-Za-z_][\w-]*$/.test(cur.id)) {
			parts.unshift(`#${cur.id}`);
			break;
		}
		const cls = typeof cur.className === "string"
			? cur.className.trim().split(/\s+/).filter((c) => /^[A-Za-z_][\w-]*$/.test(c)).slice(0, 2)
			: [];
		let part = cls.length ? `${tag}.${cls.join(".")}` : tag;
		if (!cls.length && cur.parentElement) {
			const same = [...cur.parentElement.children].filter((c) => c.tagName === cur!.tagName);
			if (same.length > 1) part += `:nth-of-type(${same.indexOf(cur) + 1})`;
		}
		parts.unshift(part);
		if (tag === "body" || tag === "html") break;
		cur = cur.parentElement;
	}
	return parts.join(" > ");
}

function rgbToHex(color: string): string {
	const m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(color);
	if (!m) return color;
	const hex = (n: string) => Number(n).toString(16).padStart(2, "0");
	return `#${hex(m[1])}${hex(m[2])}${hex(m[3])}`;
}

function describeElement(el: HTMLElement | SVGElement): ElementInfo {
	const nodeId = el.getAttribute("data-pine-id") ?? "";
	const tag = el.tagName.toLowerCase();
	const id = el.id ? el.id.slice(0, 120) : undefined;
	const classes = typeof el.className === "string" ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 30) : [];
	const rect = rectOf(el);
	const cs = getComputedStyle(el);
	const styles: Record<string, string> = {
		color: rgbToHex(cs.color),
		backgroundColor: cs.backgroundColor === "rgba(0, 0, 0, 0)" ? "transparent" : rgbToHex(cs.backgroundColor),
		fontFamily: cs.fontFamily,
		fontSize: cs.fontSize,
		fontWeight: cs.fontWeight,
		lineHeight: cs.lineHeight,
		letterSpacing: cs.letterSpacing,
		textAlign: cs.textAlign,
		padding: cs.padding,
		margin: cs.margin,
		borderRadius: cs.borderRadius,
		border: cs.borderWidth !== "0px" ? `${cs.borderWidth} ${cs.borderStyle} ${rgbToHex(cs.borderColor)}` : "none",
		opacity: cs.opacity,
		display: cs.display,
		gap: cs.gap,
		width: `${Math.round(rect.width)}px`,
		height: `${Math.round(rect.height)}px`,
	};
	const attrs: Record<string, string> = {};
	for (const k of ["id", "class", "style", "href", "src", "alt", "title", "placeholder", "type", "role"]) {
		const v = el.getAttribute(k);
		if (v !== null) attrs[k] = v.slice(0, 300);
	}
	const clone = el.cloneNode(true) as Element;
	clone.removeAttribute("data-pine-id");
	for (const d of clone.querySelectorAll("[data-pine-id]")) d.removeAttribute("data-pine-id");
	const html = clone.outerHTML.slice(0, 1400);
	const text = (el instanceof HTMLElement ? el.innerText : el.textContent ?? "").trim().slice(0, 500);
	return {
		nodeId,
		tag,
		...(id ? { id } : {}),
		classes,
		selector: selectorFor(el),
		label: labelOf(el, rect),
		...(text ? { text } : {}),
		...(html ? { html } : {}),
		attrs,
		styles,
		rect: {
			x: Math.round(rect.x),
			y: Math.round(rect.y),
			width: Math.round(rect.width),
			height: Math.round(rect.height),
		},
	};
}

function measurePinRects(ids: string[]): Record<string, BoxRect> {
	const out: Record<string, BoxRect> = {};
	for (const id of ids) {
		const el = findEl(id);
		if (el) out[id] = rectOf(el);
	}
	return out;
}

function emitRects() {
	const selEl = findEl(selectedId);
	const selRect = selEl ? rectOf(selEl) : null;
	tell({
		type: "rects",
		selected: selEl && selRect ? { nodeId: selectedId, rect: selRect, label: labelOf(selEl, selRect) } : null,
		pinRects: measurePinRects(pinNodeIds),
	});
}

// ---- Inline text editing -----------------------------------------------------------------------

function finishInlineEdit(commit: boolean) {
	if (!editingEl) return;
	const el = editingEl;
	const nodeId = el.getAttribute("data-pine-id") ?? "";
	const nextText = (el.innerText ?? "").replace(/\r/g, "");
	el.contentEditable = "false";
	el.style.outline = "";
	editingEl = undefined;
	tell({ type: "editing", active: false });
	if (commit && nodeId && nextText !== editingOrigText) {
		tell({ type: "text-edit", nodeId, text: nextText });
	} else if (!commit) {
		el.textContent = editingOrigText;
	}
	emitRects();
}

function startInlineEdit(el: HTMLElement) {
	if (el.children.length > 0) return;
	finishInlineEdit(true);
	editingEl = el;
	editingOrigText = (el.innerText ?? "").replace(/\r/g, "");
	el.contentEditable = "true";
	el.style.outline = "2px solid #2563eb";
	tell({ type: "editing", active: true, nodeId: el.getAttribute("data-pine-id") ?? "" });
	el.focus();
	const sel = window.getSelection();
	if (sel) {
		const range = document.createRange();
		range.selectNodeContents(el);
		sel.removeAllRanges();
		sel.addRange(range);
	}
}

// ---- Document event listeners (active during inline text edit or preview mode) -----------------

document.addEventListener(
	"keydown",
	(e) => {
		if (editingEl) {
			if (e.key === "Escape") {
				e.preventDefault();
				finishInlineEdit(false);
			} else if (e.key === "Enter" && !e.shiftKey) {
				e.preventDefault();
				finishInlineEdit(true);
			}
			return;
		}
		if (e.code === "Space" && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) {
			const tag = (e.target instanceof Element ? e.target.tagName : "").toLowerCase();
			if (tag !== "input" && tag !== "textarea" && !(e.target instanceof HTMLElement && e.target.isContentEditable)) {
				e.preventDefault();
				tell({ type: "space", held: true });
				return;
			}
		}
	},
	true,
);

document.addEventListener(
	"keyup",
	(e) => {
		if (e.code === "Space") tell({ type: "space", held: false });
	},
	true,
);

window.addEventListener("blur", () => {
	tell({ type: "space", held: false });
	if (editingEl) finishInlineEdit(true);
});

document.addEventListener(
	"focusout",
	(e) => {
		if (editingEl && e.target === editingEl) finishInlineEdit(true);
	},
	true,
);

// Forward wheel/pinch/middle-drag in preview mode or while inline-editing text (in select/annotate
// modes, the parent canvas interaction shield receives all wheel/pointer events directly).
function canScrollInner(dx: number, dy: number): boolean {
	const root = document.scrollingElement ?? document.documentElement;
	if (!root) return false;
	const canY =
		(dy > 0 && root.scrollTop + root.clientHeight < root.scrollHeight - 1) ||
		(dy < 0 && root.scrollTop > 1);
	const canX =
		(dx > 0 && root.scrollLeft + root.clientWidth < root.scrollWidth - 1) ||
		(dx < 0 && root.scrollLeft > 1);
	return canY || canX;
}

window.addEventListener(
	"wheel",
	(e) => {
		const zoomGesture = e.ctrlKey || e.metaKey;
		if (!zoomGesture && mode === "preview" && canScrollInner(e.deltaX, e.deltaY)) return;
		e.preventDefault();
		tell({
			type: "wheel",
			deltaX: e.deltaX,
			deltaY: e.deltaY,
			deltaMode: e.deltaMode,
			ctrlKey: e.ctrlKey,
			metaKey: e.metaKey,
			shiftKey: e.shiftKey,
			clientX: e.clientX,
			clientY: e.clientY,
		});
	},
	{ passive: false, capture: true },
);

let lastGestureScale = 1;
window.addEventListener(
	"gesturestart",
	(e) => {
		e.preventDefault();
		const ge = e as Event & { scale?: number };
		lastGestureScale = typeof ge.scale === "number" && ge.scale > 0 ? ge.scale : 1;
	},
	{ passive: false, capture: true } as AddEventListenerOptions,
);
window.addEventListener(
	"gesturechange",
	(e) => {
		e.preventDefault();
		const ge = e as Event & { scale?: number; clientX?: number; clientY?: number };
		const scale = typeof ge.scale === "number" && ge.scale > 0 ? ge.scale : 1;
		const factor = scale / (lastGestureScale || 1);
		lastGestureScale = scale;
		if (Number.isFinite(factor) && factor > 0 && Math.abs(factor - 1) > 1e-4) {
			tell({
				type: "pinch",
				factor,
				clientX: typeof ge.clientX === "number" ? ge.clientX : window.innerWidth / 2,
				clientY: typeof ge.clientY === "number" ? ge.clientY : window.innerHeight / 2,
			});
		}
	},
	{ passive: false, capture: true } as AddEventListenerOptions,
);
window.addEventListener(
	"gestureend",
	(e) => {
		e.preventDefault();
		lastGestureScale = 1;
	},
	{ passive: false, capture: true } as AddEventListenerOptions,
);

// ---- Rendering documents into the sandboxed frame ----------------------------------------------

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
	const bin = atob(b64);
	const out = new Uint8Array(new ArrayBuffer(bin.length));
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

function buildAssetUrls(assets: Record<string, { mime: string; data: string }>): Record<string, string> {
	// Revoke entries that are no longer referenced by the current bundle.
	for (const [rel, cached] of blobCache) {
		if (!(rel in assets)) {
			URL.revokeObjectURL(cached.url);
			blobCache.delete(rel);
		}
	}
	const map: Record<string, string> = {};
	// First pass: non-CSS assets (images, fonts).
	for (const [rel, info] of Object.entries(assets)) {
		if (rel.toLowerCase().endsWith(".css")) continue;
		const prev = blobCache.get(rel);
		if (prev && prev.data === info.data && prev.mime === info.mime) {
			map[rel] = prev.url;
			continue;
		}
		if (prev) URL.revokeObjectURL(prev.url);
		const url = URL.createObjectURL(new Blob([base64ToBytes(info.data)], { type: info.mime }));
		blobCache.set(rel, { mime: info.mime, data: info.data, url });
		map[rel] = url;
	}
	// Second pass: CSS files with relative url(...) rewritten to blob URLs.
	for (const [rel, info] of Object.entries(assets)) {
		if (!rel.toLowerCase().endsWith(".css")) continue;
		const rawCss = new TextDecoder().decode(base64ToBytes(info.data));
		const rewritten = rewriteCssUrls(rawCss, rel, map);
		const prev = blobCache.get(rel);
		if (prev && prev.data === rewritten && prev.mime === "text/css; charset=utf-8") {
			map[rel] = prev.url;
			continue;
		}
		if (prev) URL.revokeObjectURL(prev.url);
		const url = URL.createObjectURL(new Blob([rewritten], { type: "text/css; charset=utf-8" }));
		blobCache.set(rel, { mime: "text/css; charset=utf-8", data: rewritten, url });
		map[rel] = url;
	}
	return map;
}

function renderDocument(msg: Extract<InMsg, { type: "render" }>) {
	finishInlineEdit(false);
	currentFile = msg.file;
	mode = msg.mode;
	selectedId = msg.selectedId;
	pinNodeIds = msg.pinNodeIds ?? [];
	lastHoverId = undefined;
	const scrollX = window.scrollX;
	const scrollY = window.scrollY;

	let html = msg.html;
	const assets = msg.assets ?? {};
	const map = buildAssetUrls(assets);
	for (const [rel, blobUrl] of Object.entries(map)) {
		html = html.split(`pine-asset://${rel}`).join(blobUrl);
	}

	const parsed = new DOMParser().parseFromString(html, "text/html");
	for (const s of parsed.querySelectorAll("script")) s.remove();

	// FOUC-free style swap: append new <head> styles/links BEFORE removing previous ones.
	const prevHead = [...document.head.querySelectorAll("[data-pine-design-head]")];
	for (const child of [...parsed.head.children]) {
		const tag = child.tagName.toLowerCase();
		if (tag === "style" || tag === "link") {
			const adopted = document.importNode(child, true);
			adopted.setAttribute("data-pine-design-head", "1");
			document.head.appendChild(adopted);
		}
	}

	// Copy body attributes (class, style, data-*) and body contents.
	for (const attr of [...document.body.attributes]) document.body.removeAttribute(attr.name);
	for (const attr of [...parsed.body.attributes]) {
		if (!attr.name.toLowerCase().startsWith("on")) document.body.setAttribute(attr.name, attr.value);
	}
	document.body.replaceChildren(...[...parsed.body.childNodes].map((n) => document.importNode(n, true)));
	for (const old of prevHead) old.remove();
	window.scrollTo(scrollX, scrollY);

	const selEl = findEl(selectedId);
	if (selEl) tell({ type: "selected", selection: describeElement(selEl), silent: true });
	const selRect = selEl ? rectOf(selEl) : null;
	tell({
		type: "rendered",
		file: currentFile,
		scrollWidth: document.documentElement.scrollWidth,
		scrollHeight: document.documentElement.scrollHeight,
		selected: selEl && selRect ? { nodeId: selectedId, rect: selRect, label: labelOf(selEl, selRect) } : null,
		pinRects: measurePinRects(pinNodeIds),
	});
	// Re-measure once webfonts finish loading in case typography shifts element rects.
	if (document.fonts?.ready) {
		void document.fonts.ready.then(() => {
			if (currentFile === msg.file) emitRects();
		});
	}
}

window.addEventListener("message", (e: MessageEvent<InMsg>) => {
	if (e.source !== window.parent) return;
	const m = e.data;
	if (!m || typeof m !== "object") return;
	if (m.type === "render") {
		renderDocument(m);
		return;
	}
	if (m.type === "select") {
		selectedId = m.nodeId;
		const el = findEl(selectedId);
		if (el && m.scroll) el.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" });
		tell({ type: "selected", selection: el ? describeElement(el) : null, silent: true, pulse: Boolean(m.scroll) });
		return;
	}
	if (m.type === "mode") {
		mode = m.mode;
		if (mode !== "select") finishInlineEdit(true);
		return;
	}
	if (m.type === "hover") {
		if (mode === "preview" || editingEl) return;
		const el = elementAt(m.x, m.y);
		const id = el?.getAttribute("data-pine-id") ?? undefined;
		if (id === lastHoverId) return;
		lastHoverId = id;
		if (!el || id === selectedId) {
			tell({ type: "hovered", target: null });
			return;
		}
		const rect = rectOf(el);
		tell({ type: "hovered", target: rect.width > 0 || rect.height > 0 ? { nodeId: id, rect, label: labelOf(el, rect) } : null });
		return;
	}
	if (m.type === "hover-clear") {
		if (lastHoverId !== undefined) {
			lastHoverId = undefined;
			tell({ type: "hovered", target: null });
		}
		return;
	}
	if (m.type === "pick") {
		if (editingEl) finishInlineEdit(true);
		const el = elementAt(m.x, m.y);
		if (!el) {
			selectedId = undefined;
			tell({ type: "selected", selection: null });
			return;
		}
		const info = describeElement(el);
		selectedId = info.nodeId;
		lastHoverId = undefined;
		if (m.annotate) {
			tell({ type: "pin-at", x: Math.round(m.x), y: Math.round(m.y), selection: info });
		} else {
			tell({ type: "selected", selection: info });
		}
		return;
	}
	if (m.type === "dblclick") {
		if (mode !== "select") return;
		const el = elementAt(m.x, m.y);
		if (!(el instanceof HTMLElement)) return;
		selectedId = el.getAttribute("data-pine-id") ?? undefined;
		tell({ type: "selected", selection: describeElement(el), silent: true });
		startInlineEdit(el);
		return;
	}
	if (m.type === "resize-preview") {
		const el = findEl(m.nodeId);
		if (!el) return;
		if (m.width !== undefined) el.style.width = m.width;
		if (m.height !== undefined) el.style.height = m.height;
		const rect = rectOf(el);
		tell({ type: "selected-rect", nodeId: m.nodeId, rect, label: labelOf(el, rect) });
		return;
	}
	if (m.type === "resize-commit") {
		const el = findEl(m.nodeId);
		if (!el) return;
		const rect = rectOf(el);
		tell({
			type: "resize",
			nodeId: m.nodeId,
			...(m.width !== undefined ? { width: `${Math.round(rect.width)}px` } : {}),
			...(m.height !== undefined ? { height: `${Math.round(rect.height)}px` } : {}),
		});
		return;
	}
	if (m.type === "measure") {
		if (m.selectedId !== undefined) selectedId = m.selectedId;
		if (m.pinNodeIds) pinNodeIds = m.pinNodeIds;
		emitRects();
	}
});

tell({ type: "booted" });
