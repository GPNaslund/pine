// The sandboxed artboard frame (design.html). Loaded inside `<iframe sandbox="allow-scripts">`
// with an opaque origin and strict DESIGN_CSP (`script-src 'self'`, `connect-src 'none'`).
// Receives instrumented HTML + local assets from Design.tsx via postMessage, renders the design,
// and mounts a shadow-DOM overlay for hover, click selection, inline text editing, resize handles,
// and numbered annotation pins.
import { rewriteCssUrls } from "../../src/design.ts";

type ToolMode = "select" | "annotate" | "preview";

interface PinMarker {
	id: string;
	num: number;
	nodeId?: string;
	x: number;
	y: number;
	note: string;
	active?: boolean;
}

type InMsg =
	| {
			type: "render";
			file: string;
			html: string;
			assets?: Record<string, { mime: string; data: string }>;
			selectedId?: string;
			mode: ToolMode;
			pins?: PinMarker[];
	  }
	| { type: "select"; nodeId?: string; scroll?: boolean }
	| { type: "mode"; mode: ToolMode }
	| { type: "pins"; pins: PinMarker[] };

interface ElementInfo {
	nodeId: string;
	tag: string;
	id?: string;
	classes: string[];
	selector: string;
	text?: string;
	html?: string;
	attrs: Record<string, string>;
	styles: Record<string, string>;
	rect: { x: number; y: number; width: number; height: number };
}

const tell = (msg: Record<string, unknown>) => window.parent.postMessage(msg, "*");

let currentFile = "";
let mode: ToolMode = "select";
let selectedId: string | undefined;
let hoveredEl: HTMLElement | SVGElement | undefined;
let editingEl: HTMLElement | undefined;
let editingOrigText = "";
let pins: PinMarker[] = [];
let blobUrls: string[] = [];

// ---- Shadow-DOM Overlay (isolated from the design's CSS) ---------------------------------------

const overlayHost = document.createElement("div");
overlayHost.setAttribute("data-pine-overlay", "1");
overlayHost.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483647;";
const shadow = overlayHost.attachShadow({ mode: "closed" });

const overlayStyle = document.createElement("style");
overlayStyle.textContent = `
	:host { all: initial; }
	.box {
		position: fixed;
		box-sizing: border-box;
		pointer-events: none;
		display: none;
	}
	.hover {
		border: 1.5px dashed #0ea5e9;
		background: rgba(14, 165, 233, 0.06);
	}
	.select {
		border: 2px solid #2563eb;
		background: rgba(37, 99, 235, 0.05);
	}
	.select.pulse {
		animation: pine-pulse 0.7s ease-out;
	}
	@keyframes pine-pulse {
		0% { box-shadow: 0 0 0 0 rgba(37, 99, 235, 0.55); }
		100% { box-shadow: 0 0 0 12px rgba(37, 99, 235, 0); }
	}
	.tag {
		position: absolute;
		left: -2px;
		top: -22px;
		padding: 2px 6px;
		border-radius: 4px;
		font: 600 11px/1.2 ui-monospace, SFMono-Regular, Menlo, monospace;
		white-space: nowrap;
		color: #fff;
		background: #2563eb;
		box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
	}
	.hover .tag {
		background: #0284c7;
		top: -20px;
	}
	.handle {
		position: absolute;
		width: 8px;
		height: 8px;
		border-radius: 2px;
		background: #ffffff;
		border: 1.5px solid #2563eb;
		box-sizing: border-box;
		pointer-events: auto;
	}
	.handle.e { right: -5px; top: calc(50% - 4px); cursor: ew-resize; }
	.handle.s { bottom: -5px; left: calc(50% - 4px); cursor: ns-resize; }
	.handle.se { right: -5px; bottom: -5px; cursor: nwse-resize; }
	.pins {
		position: fixed;
		inset: 0;
		pointer-events: none;
	}
	.pin {
		position: fixed;
		transform: translate(-50%, -50%);
		min-width: 22px;
		height: 22px;
		padding: 0 5px;
		border-radius: 999px;
		border: 2px solid #ffffff;
		background: #f59e0b;
		color: #18181b;
		font: 700 11px/18px system-ui, -apple-system, sans-serif;
		text-align: center;
		box-shadow: 0 2px 6px rgba(0, 0, 0, 0.28);
		pointer-events: auto;
		cursor: pointer;
		user-select: none;
	}
	.pin.active {
		background: #2563eb;
		color: #ffffff;
		transform: translate(-50%, -50%) scale(1.15);
	}
`;

const hoverBox = document.createElement("div");
hoverBox.className = "box hover";
const hoverTag = document.createElement("div");
hoverTag.className = "tag";
hoverBox.appendChild(hoverTag);

const selectBox = document.createElement("div");
selectBox.className = "box select";
const selectTag = document.createElement("div");
selectTag.className = "tag";
selectBox.appendChild(selectTag);

const handleE = document.createElement("div");
handleE.className = "handle e";
handleE.dataset.dir = "e";
const handleS = document.createElement("div");
handleS.className = "handle s";
handleS.dataset.dir = "s";
const handleSE = document.createElement("div");
handleSE.className = "handle se";
handleSE.dataset.dir = "se";
selectBox.append(handleE, handleS, handleSE);

const pinsLayer = document.createElement("div");
pinsLayer.className = "pins";

shadow.append(overlayStyle, hoverBox, selectBox, pinsLayer);

function ensureOverlay() {
	if (!document.documentElement.contains(overlayHost)) {
		document.documentElement.appendChild(overlayHost);
	}
}

// ---- Element inspection helpers ----------------------------------------------------------------

const findEl = (nodeId: string | undefined): HTMLElement | SVGElement | undefined => {
	if (!nodeId) return undefined;
	const found = document.querySelector(`[data-pine-id="${CSS.escape(nodeId)}"]`);
	return found instanceof HTMLElement || found instanceof SVGElement ? found : undefined;
};

function designTarget(raw: EventTarget | null): HTMLElement | SVGElement | undefined {
	let cur = raw instanceof Node ? raw : null;
	while (cur) {
		if (cur === overlayHost) return undefined;
		if ((cur instanceof HTMLElement || cur instanceof SVGElement) && cur.hasAttribute("data-pine-id")) {
			return cur;
		}
		cur = cur.parentNode;
	}
	return undefined;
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
	const r = el.getBoundingClientRect();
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
		width: `${Math.round(r.width)}px`,
		height: `${Math.round(r.height)}px`,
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
		...(text ? { text } : {}),
		...(html ? { html } : {}),
		attrs,
		styles,
		rect: { x: Math.round(r.left + window.scrollX), y: Math.round(r.top + window.scrollY), width: Math.round(r.width), height: Math.round(r.height) },
	};
}

// ---- Overlay layout ----------------------------------------------------------------------------

function placeBox(box: HTMLDivElement, tagEl: HTMLDivElement, el: HTMLElement | SVGElement | undefined) {
	if (!el || mode === "preview" || !document.contains(el)) {
		box.style.display = "none";
		return;
	}
	const r = el.getBoundingClientRect();
	if (r.width === 0 && r.height === 0) {
		box.style.display = "none";
		return;
	}
	box.style.display = "block";
	box.style.left = `${r.left}px`;
	box.style.top = `${r.top}px`;
	box.style.width = `${r.width}px`;
	box.style.height = `${r.height}px`;
	const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/).filter(Boolean)[0] : "";
	const label = `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : cls ? `.${cls}` : ""} · ${Math.round(r.width)}×${Math.round(r.height)}`;
	tagEl.textContent = label;
	tagEl.style.top = r.top < 24 ? `${r.height + 4}px` : "-22px";
}

function renderPins() {
	pinsLayer.textContent = "";
	if (mode === "preview" || !pins.length) return;
	for (const p of pins) {
		const el = findEl(p.nodeId);
		let px = p.x - window.scrollX;
		let py = p.y - window.scrollY;
		if (el) {
			const r = el.getBoundingClientRect();
			px = r.right - 6;
			py = r.top + 6;
		}
		const btn = document.createElement("button");
		btn.type = "button";
		btn.className = p.active ? "pin active" : "pin";
		btn.textContent = String(p.num);
		btn.title = p.note;
		btn.style.left = `${Math.max(12, Math.min(window.innerWidth - 12, px))}px`;
		btn.style.top = `${Math.max(12, Math.min(window.innerHeight - 12, py))}px`;
		btn.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			tell({ type: "pin-click", pinId: p.id });
		});
		pinsLayer.appendChild(btn);
	}
}

function syncOverlays(pulse = false) {
	ensureOverlay();
	const selEl = findEl(selectedId);
	placeBox(selectBox, selectTag, selEl);
	if (pulse && selEl) {
		selectBox.classList.remove("pulse");
		void selectBox.offsetWidth;
		selectBox.classList.add("pulse");
	}
	placeBox(hoverBox, hoverTag, hoveredEl && hoveredEl !== selEl ? hoveredEl : undefined);
	const showHandles = mode === "select" && Boolean(selEl) && !editingEl;
	for (const h of [handleE, handleS, handleSE]) h.style.display = showHandles ? "block" : "none";
	renderPins();
}

// ---- Inline text editing & drag resize ---------------------------------------------------------

function finishInlineEdit(commit: boolean) {
	if (!editingEl) return;
	const el = editingEl;
	const nodeId = el.getAttribute("data-pine-id") ?? "";
	const nextText = (el.innerText ?? "").replace(/\r/g, "");
	el.contentEditable = "false";
	el.style.outline = "";
	editingEl = undefined;
	if (commit && nodeId && nextText !== editingOrigText) {
		tell({ type: "text-edit", nodeId, text: nextText });
	} else if (!commit) {
		el.textContent = editingOrigText;
	}
	syncOverlays();
}

function startInlineEdit(el: HTMLElement) {
	if (el.children.length > 0) return;
	finishInlineEdit(true);
	editingEl = el;
	editingOrigText = (el.innerText ?? "").replace(/\r/g, "");
	el.contentEditable = "true";
	el.style.outline = "2px solid #2563eb";
	el.focus();
	const sel = window.getSelection();
	if (sel) {
		const range = document.createRange();
		range.selectNodeContents(el);
		sel.removeAllRanges();
		sel.addRange(range);
	}
	syncOverlays();
}

let resizing: { el: HTMLElement | SVGElement; nodeId: string; dir: string; startX: number; startY: number; startW: number; startH: number } | undefined;

for (const h of [handleE, handleS, handleSE]) {
	h.addEventListener("pointerdown", (e: PointerEvent) => {
		const el = findEl(selectedId);
		if (!el || mode !== "select") return;
		e.preventDefault();
		e.stopPropagation();
		const r = el.getBoundingClientRect();
		resizing = { el, nodeId: selectedId!, dir: h.dataset.dir ?? "se", startX: e.clientX, startY: e.clientY, startW: r.width, startH: r.height };
		(e.target as HTMLElement).setPointerCapture(e.pointerId);
	});
	h.addEventListener("pointermove", (e: PointerEvent) => {
		if (!resizing) return;
		const dx = e.clientX - resizing.startX;
		const dy = e.clientY - resizing.startY;
		if (resizing.dir === "e" || resizing.dir === "se") {
			resizing.el.style.width = `${Math.max(16, Math.round(resizing.startW + dx))}px`;
		}
		if (resizing.dir === "s" || resizing.dir === "se") {
			resizing.el.style.height = `${Math.max(16, Math.round(resizing.startH + dy))}px`;
		}
		syncOverlays();
	});
	h.addEventListener("pointerup", (e: PointerEvent) => {
		if (!resizing) return;
		const r = resizing.el.getBoundingClientRect();
		const done = resizing;
		resizing = undefined;
		try {
			(e.target as HTMLElement).releasePointerCapture(e.pointerId);
		} catch {}
		tell({
			type: "resize",
			nodeId: done.nodeId,
			...(done.dir === "e" || done.dir === "se" ? { width: `${Math.round(r.width)}px` } : {}),
			...(done.dir === "s" || done.dir === "se" ? { height: `${Math.round(r.height)}px` } : {}),
		});
		syncOverlays();
	});
}

// ---- Document event listeners ------------------------------------------------------------------

document.addEventListener(
	"mousemove",
	(e) => {
		if (mode === "preview" || resizing || editingEl) return;
		const target = designTarget(e.target);
		if (target !== hoveredEl) {
			hoveredEl = target;
			syncOverlays();
		}
	},
	true,
);

document.addEventListener(
	"mouseleave",
	() => {
		if (hoveredEl) {
			hoveredEl = undefined;
			syncOverlays();
		}
	},
	true,
);

document.addEventListener(
	"click",
	(e) => {
		if (mode === "preview") return;
		if (editingEl && e.target instanceof Node && editingEl.contains(e.target)) return;
		if (editingEl) finishInlineEdit(true);
		const target = designTarget(e.target);
		if (!target) return;
		// Keep links and form submissions from navigating inside the artboard frame.
		e.preventDefault();
		e.stopPropagation();
		const info = describeElement(target);
		selectedId = info.nodeId;
		syncOverlays();
		if (mode === "annotate") {
			tell({ type: "pin-at", x: Math.round(e.clientX + window.scrollX), y: Math.round(e.clientY + window.scrollY), selection: info });
		} else {
			tell({ type: "selected", selection: info });
		}
	},
	true,
);

document.addEventListener(
	"dblclick",
	(e) => {
		if (mode !== "select") return;
		const target = designTarget(e.target);
		if (!(target instanceof HTMLElement)) return;
		e.preventDefault();
		e.stopPropagation();
		selectedId = target.getAttribute("data-pine-id") ?? undefined;
		startInlineEdit(target);
	},
	true,
);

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
		if (mode === "preview" || !selectedId) return;
		if (e.key === "Escape") {
			selectedId = undefined;
			tell({ type: "selected", selection: null });
			syncOverlays();
		} else if (e.key === "Backspace" || e.key === "Delete") {
			e.preventDefault();
			tell({ type: "context-action", action: "delete", nodeId: selectedId });
		} else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "d") {
			e.preventDefault();
			tell({ type: "context-action", action: "duplicate", nodeId: selectedId });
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

window.addEventListener("blur", () => tell({ type: "space", held: false }));

// Forward trackpad two-finger pan, pinch-to-zoom (ctrlKey/metaKey wheel & WebKit gesture events),
// and middle-mouse drag so canvas navigation works seamlessly when the pointer is over the artboard.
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
		// In clean preview mode let internally overflowing artboards scroll before panning the canvas.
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

let middlePan: { pointerId: number; lastX: number; lastY: number } | undefined;
window.addEventListener(
	"pointerdown",
	(e) => {
		if (e.button !== 1) return;
		e.preventDefault();
		middlePan = { pointerId: e.pointerId, lastX: e.screenX, lastY: e.screenY };
		try {
			document.documentElement.setPointerCapture(e.pointerId);
		} catch {}
	},
	true,
);
window.addEventListener(
	"pointermove",
	(e) => {
		if (!middlePan || e.pointerId !== middlePan.pointerId) return;
		const dx = e.screenX - middlePan.lastX;
		const dy = e.screenY - middlePan.lastY;
		middlePan.lastX = e.screenX;
		middlePan.lastY = e.screenY;
		if (dx || dy) tell({ type: "pan-delta", dx, dy });
	},
	true,
);
window.addEventListener(
	"pointerup",
	(e) => {
		if (!middlePan || e.pointerId !== middlePan.pointerId) return;
		try {
			document.documentElement.releasePointerCapture(e.pointerId);
		} catch {}
		middlePan = undefined;
	},
	true,
);
window.addEventListener(
	"pointercancel",
	(e) => {
		if (middlePan && e.pointerId === middlePan.pointerId) middlePan = undefined;
	},
	true,
);

document.addEventListener(
	"focusout",
	(e) => {
		if (editingEl && e.target === editingEl) finishInlineEdit(true);
	},
	true,
);

window.addEventListener("scroll", () => syncOverlays(), { passive: true });
window.addEventListener("resize", () => syncOverlays(), { passive: true });

// ---- Rendering documents into the sandboxed frame ----------------------------------------------

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
	const bin = atob(b64);
	const out = new Uint8Array(new ArrayBuffer(bin.length));
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

function buildAssetUrls(file: string, assets: Record<string, { mime: string; data: string }>): Record<string, string> {
	for (const u of blobUrls) URL.revokeObjectURL(u);
	blobUrls = [];
	const map: Record<string, string> = {};
	// First pass: non-CSS assets (images, fonts).
	for (const [rel, info] of Object.entries(assets)) {
		if (rel.toLowerCase().endsWith(".css")) continue;
		const url = URL.createObjectURL(new Blob([base64ToBytes(info.data)], { type: info.mime }));
		blobUrls.push(url);
		map[rel] = url;
	}
	// Second pass: CSS files with relative url(...) rewritten to blob URLs.
	for (const [rel, info] of Object.entries(assets)) {
		if (!rel.toLowerCase().endsWith(".css")) continue;
		const rawCss = new TextDecoder().decode(base64ToBytes(info.data));
		const rewritten = rewriteCssUrls(rawCss, rel, map);
		const url = URL.createObjectURL(new Blob([rewritten], { type: "text/css; charset=utf-8" }));
		blobUrls.push(url);
		map[rel] = url;
	}
	void file;
	return map;
}

function renderDocument(msg: Extract<InMsg, { type: "render" }>) {
	finishInlineEdit(false);
	currentFile = msg.file;
	mode = msg.mode;
	selectedId = msg.selectedId;
	pins = msg.pins ?? [];
	const scrollX = window.scrollX;
	const scrollY = window.scrollY;

	let html = msg.html;
	const assets = msg.assets ?? {};
	if (Object.keys(assets).length) {
		const map = buildAssetUrls(msg.file, assets);
		// Replace placeholder asset tokens `pine-asset://<path>` or relative paths rewritten by host.
		for (const [rel, blobUrl] of Object.entries(map)) {
			html = html.split(`pine-asset://${rel}`).join(blobUrl);
		}
	} else {
		for (const u of blobUrls) URL.revokeObjectURL(u);
		blobUrls = [];
	}

	const parsed = new DOMParser().parseFromString(html, "text/html");
	// Strip any residual scripts or inline event attributes as defense in depth (DESIGN_CSP also blocks them).
	for (const s of parsed.querySelectorAll("script")) s.remove();

	// Replace <head> styles & links cleanly.
	for (const old of [...document.head.querySelectorAll("[data-pine-design-head]")]) old.remove();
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
	document.body.style.cursor = mode === "annotate" ? "crosshair" : "";
	window.scrollTo(scrollX, scrollY);

	ensureOverlay();
	syncOverlays();

	// If a node is selected, send refreshed computed styles & rect back to the inspector.
	const selEl = findEl(selectedId);
	if (selEl) tell({ type: "selected", selection: describeElement(selEl), silent: true });
	tell({
		type: "rendered",
		file: currentFile,
		scrollWidth: document.documentElement.scrollWidth,
		scrollHeight: document.documentElement.scrollHeight,
	});
}

window.addEventListener("message", (e: MessageEvent<InMsg>) => {
	if (e.source !== window.parent) return;
	const m = e.data;
	if (!m || typeof m !== "object") return;
	if (m.type === "render") {
		renderDocument(m);
	} else if (m.type === "select") {
		selectedId = m.nodeId;
		const el = findEl(selectedId);
		if (el && m.scroll) el.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" });
		syncOverlays(Boolean(m.scroll));
		tell({ type: "selected", selection: el ? describeElement(el) : null, silent: true });
	} else if (m.type === "mode") {
		mode = m.mode;
		if (mode !== "select") finishInlineEdit(true);
		document.body.style.cursor = mode === "annotate" ? "crosshair" : "";
		syncOverlays();
	} else if (m.type === "pins") {
		pins = m.pins;
		syncOverlays();
	}
});

ensureOverlay();
tell({ type: "booted" });
