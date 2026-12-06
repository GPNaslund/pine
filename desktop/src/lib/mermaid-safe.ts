// Pure security, detection, theming, and SVG-sanitization helpers for Mermaid diagrams in Markdown.
// Kept in a React-free, DOM-free leaf module so security and parser tests run directly under plain Node.

/** Maximum diagram source size handed to Mermaid (guards against layout/memory DoS). */
export const MERMAID_MAX_CHARS = 50_000;

/**
 * Security-locked Mermaid configuration passed on every render.
 * `htmlLabels: false` keeps labels as pure SVG `<text>`/`<tspan>` (no arbitrary HTML in the DOM during
 * measurement), `securityLevel: "strict"` enables Mermaid's DOMPurify pass, `suppressErrorRendering: true`
 * prevents Mermaid from injecting error SVGs into `document.body`, and `secure` locks every security and
 * styling key against diagram-level overrides.
 */
export const MERMAID_SECURITY_CONFIG = {
	startOnLoad: false,
	securityLevel: "strict" as const,
	htmlLabels: false,
	flowchart: { htmlLabels: false, useMaxWidth: true },
	suppressErrorRendering: true,
	maxTextSize: MERMAID_MAX_CHARS,
	maxEdges: 500,
	secure: [
		"secure",
		"securityLevel",
		"startOnLoad",
		"maxTextSize",
		"maxEdges",
		"htmlLabels",
		"suppressErrorRendering",
		"theme",
		"themeVariables",
		"themeCSS",
		"fontFamily",
		"flowchart",
		"sequence",
		"gantt",
		"class",
		"state",
		"er",
		"journey",
		"pie",
		"mindmap",
		"timeline",
		"gitGraph",
		"c4",
		"sankey",
		"xyChart",
		"block",
		"packet",
		"kanban",
		"architecture",
		"radar",
		"treemap",
	],
};

/** Code-fence info strings that explicitly declare a Mermaid diagram. */
export function isMermaidLanguage(language: string): boolean {
	return language === "mermaid" || language === "mmd";
}

const MERMAID_HEADER =
	/^(?:(?:flowchart|graph)\s+(?:TB|TD|BT|RL|LR)\b|(?:sequenceDiagram|classDiagram(?:-v2)?|stateDiagram(?:-v2)?|erDiagram|gantt|gitGraph|mindmap|timeline|quadrantChart|requirementDiagram|journey|zenuml|sankey-beta|xychart(?:-beta)?|block(?:-beta)?|packet(?:-beta)?|kanban|architecture-beta|radar-beta|treemap-beta|C4Context|C4Container|C4Component|C4Dynamic|C4Deployment)\b)/;

/**
 * Whether an unlabeled (or `flowchart`) multi-line code fence starts with an unmistakable Mermaid
 * diagram header. Used for graceful auto-detection; if Mermaid later rejects it, the block falls
 * back silently to a plain code block.
 */
export function looksLikeMermaid(code: string): boolean {
	if (!code.includes("\n")) return false;
	let text = code.trimStart();
	// Skip optional YAML frontmatter (`---\n...\n---`).
	if (text.startsWith("---\n") || text.startsWith("---\r\n")) {
		const end = text.indexOf("\n---", 3);
		if (end !== -1) text = text.slice(end + 4).trimStart();
	}
	const lines = text.split(/\r?\n/);
	for (const raw of lines) {
		const line = raw.trim();
		if (!line || line.startsWith("%%")) continue;
		if (MERMAID_HEADER.test(line)) return true;
		if (/^pie(?:\s+showData|\s+title\b|\s*$)/.test(line)) {
			return lines.some((l) => /^\s*"[^"]+"\s*:\s*-?\d+(?:\.\d+)?\s*$/.test(l));
		}
		return false;
	}
	return false;
}

/**
 * Strips Mermaid directive overrides (`%%{init:...}%%`, YAML frontmatter `config:` blocks) and
 * `click` interaction lines from untrusted diagram text before Mermaid parses it.
 */
export function prepareMermaidSource(raw: string): string {
	if (raw.length > MERMAID_MAX_CHARS) throw new Error(`Diagram is too large (${raw.length} characters; limit is ${MERMAID_MAX_CHARS}).`);
	let text = raw.replace(/\r\n?/g, "\n");
	// Strip `%%{...}%%` directive blocks so untrusted diagrams cannot override security or CSS config.
	text = text.replace(/%%\{[\s\S]*?\}%%/g, "");
	// In YAML frontmatter (`---\n...\n---`), keep only a plain `title:` line and drop any `config:` block.
	const fm = /^\s*---\n([\s\S]*?)\n---(?:\n|$)/.exec(text);
	if (fm) {
		const titleLine = fm[1]
			.split("\n")
			.map((l) => l.trim())
			.find((l) => /^title\s*:\s*\S/.test(l));
		const rest = text.slice(fm[0].length);
		text = titleLine ? `---\n${titleLine}\n---\n${rest}` : rest;
	}
	// Strip Mermaid `click` interaction directives (can register callbacks or external URLs).
	text = text.replace(/^[ \t]*click\s+[^\n]*$/gim, "");
	return text.trim();
}

const FLOWCHART_START = /(?:^|\n)[ \t]*(?:flowchart|graph)\s+(?:TB|TD|BT|RL|LR)\b/;
const FLOWCHART_EDGE_LABEL = /((?:<)?(?:--+|-+\.+->?|==+)(?:>|[ox])?)\|([^|\n"]*[()[\]{}][^|\n"]*)\|/g;

/**
 * Fallback repair attempted only when Mermaid rejects a flowchart/graph with a parse error:
 * wraps unquoted `|...|` edge labels containing Mermaid shape delimiters (`()[]{}`) in quotes
 * (e.g. `<-->|postMessage (validated)|` -> `<-->|"postMessage (validated)"|`). Returns `null`
 * when no repair applies.
 */
export function repairMermaidSource(prepared: string): string | null {
	if (!FLOWCHART_START.test(prepared)) return null;
	const repaired = prepared.replace(FLOWCHART_EDGE_LABEL, (_, arrow: string, label: string) => `${arrow}|"${label.trim()}"|`);
	return repaired !== prepared ? repaired : null;
}

/** Forbidden elements stripped from rendered SVG output (both paired and self-closing). */
const FORBIDDEN_ELEMENTS = new Set([
	"script",
	"iframe",
	"frame",
	"frameset",
	"object",
	"embed",
	"applet",
	"image",
	"feimage",
	"audio",
	"video",
	"source",
	"form",
	"input",
	"textarea",
	"select",
	"button",
	"meta",
	"link",
	"base",
	"animate",
	"set",
	"animatemotion",
	"animatetransform",
]);

const URL_ATTRS = new Set(["href", "xlink:href", "src", "action", "formaction"]);

/** Neutralizes `@import`, `expression(...)`, and any `url(...)` that does not point at an internal `#id` fragment. */
function cleanCss(css: string): string {
	return css
		.replace(/@import\b[^;]*(?:;|$)/gi, "")
		.replace(/expression\s*\([^)]*\)/gi, "none")
		.replace(/-moz-binding\s*:[^;]*(?:;|$)/gi, "")
		.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi, (match, q1?: string, q2?: string, bare?: string) => {
			const target = (q1 ?? q2 ?? bare ?? "").trim();
			return target.startsWith("#") ? match : "none";
		});
}

/** Splits `<tag ...>` into its name, attributes, and whether it is a closing / self-closing tag. */
function parseTag(raw: string): { closing: boolean; selfClosing: boolean; name: string; attrs: Array<{ name: string; value: string | null }> } | null {
	const inner = raw.slice(1, -1).trim();
	if (!inner || inner.startsWith("!") || inner.startsWith("?")) return null;
	const closing = inner.startsWith("/");
	const selfClosing = !closing && inner.endsWith("/");
	const body = inner.slice(closing ? 1 : 0, selfClosing ? -1 : undefined).trim();
	const nameMatch = /^([^\s/>]+)/.exec(body);
	if (!nameMatch) return null;
	const name = nameMatch[1];
	const attrs: Array<{ name: string; value: string | null }> = [];
	if (!closing) {
		let i = nameMatch[0].length;
		while (i < body.length) {
			while (i < body.length && /\s/.test(body[i])) i++;
			if (i >= body.length) break;
			const start = i;
			while (i < body.length && !/[\s=/>]/.test(body[i])) i++;
			const attrName = body.slice(start, i);
			if (!attrName) {
				i++;
				continue;
			}
			while (i < body.length && /\s/.test(body[i])) i++;
			if (body[i] !== "=") {
				attrs.push({ name: attrName, value: null });
				continue;
			}
			i++;
			while (i < body.length && /\s/.test(body[i])) i++;
			let value = "";
			if (body[i] === '"' || body[i] === "'") {
				const quote = body[i++];
				const vStart = i;
				while (i < body.length && body[i] !== quote) i++;
				value = body.slice(vStart, i);
				if (body[i] === quote) i++;
			} else {
				const vStart = i;
				while (i < body.length && !/\s/.test(body[i])) i++;
				value = body.slice(vStart, i);
			}
			attrs.push({ name: attrName, value });
		}
	}
	return { closing, selfClosing, name, attrs };
}

function escapeAttr(value: string): string {
	return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function formatTag(name: string, attrs: Array<{ name: string; value: string | null }>, selfClosing: boolean): string {
	const parts = attrs.map((a) => (a.value === null ? a.name : `${a.name}="${escapeAttr(a.value)}"`));
	return `<${name}${parts.length ? ` ${parts.join(" ")}` : ""}${selfClosing ? "/>" : ">"}`;
}

/**
 * Sanitizes a rendered Mermaid SVG string so it is strictly safe and valid standalone XML for
 * inert `<img src="data:image/svg+xml;...">` rendering:
 * - Strips forbidden active/media/form/SMIL tags (and their inner content)
 * - Strips all `on*` event handler attributes
 * - Strips all `href`/`xlink:href`/`src` attributes except internal `#id` fragment references
 * - Strips `@import` and external `url(...)` references from `<style>` blocks and `style` attributes
 * - Ensures `xmlns` and explicit numeric `width`/`height` from `viewBox` so `<img>` keeps exact proportions
 */
export function sanitizeMermaidSvg(raw: string): string | null {
	const start = raw.search(/<svg[\s>]/i);
	const end = raw.toLowerCase().lastIndexOf("</svg>");
	if (start === -1 || end === -1 || end < start) return null;
	const slice = raw.slice(start, end + 6);

	let out = "";
	let i = 0;
	let rootSeen = false;
	let inStyle = false;
	const skipStack: string[] = [];

	while (i < slice.length) {
		const lt = slice.indexOf("<", i);
		if (lt === -1) {
			if (!skipStack.length) {
				const chunk = slice.slice(i);
				out += inStyle ? cleanCss(chunk) : chunk;
			}
			break;
		}
		if (lt > i && !skipStack.length) {
			const chunk = slice.slice(i, lt);
			out += inStyle ? cleanCss(chunk) : chunk;
		}
		// XML comments (`<!-- ... -->`) are dropped cleanly.
		if (slice.startsWith("<!--", lt)) {
			const commentEnd = slice.indexOf("-->", lt + 4);
			if (commentEnd === -1) break;
			i = commentEnd + 3;
			continue;
		}
		// CDATA sections inside `<style>` carry Mermaid's CSS (keep after cleaning CSS); drop elsewhere.
		if (slice.startsWith("<![CDATA[", lt)) {
			const cdataEnd = slice.indexOf("]]>", lt + 9);
			if (cdataEnd === -1) break;
			if (!skipStack.length && inStyle) out += `<![CDATA[${cleanCss(slice.slice(lt + 9, cdataEnd))}]]>`;
			i = cdataEnd + 3;
			continue;
		}
		// Find the closing `>` outside quotes.
		let gt = lt + 1;
		let quote: string | null = null;
		while (gt < slice.length) {
			const ch = slice[gt];
			if (quote) {
				if (ch === quote) quote = null;
			} else if (ch === '"' || ch === "'") {
				quote = ch;
			} else if (ch === ">") {
				break;
			}
			gt++;
		}
		if (gt >= slice.length) break;
		const token = slice.slice(lt, gt + 1);
		i = gt + 1;

		const parsed = parseTag(token);
		if (!parsed) continue;
		const lower = parsed.name.toLowerCase();

		if (skipStack.length) {
			if (parsed.closing) {
				if (skipStack[skipStack.length - 1] === lower) skipStack.pop();
			} else if (!parsed.selfClosing && lower === skipStack[skipStack.length - 1]) {
				skipStack.push(lower);
			}
			continue;
		}

		if (FORBIDDEN_ELEMENTS.has(lower)) {
			if (!parsed.closing && !parsed.selfClosing) skipStack.push(lower);
			continue;
		}

		if (parsed.closing) {
			if (lower === "style") inStyle = false;
			if (lower === "br" || lower === "hr") continue;
			out += `</${parsed.name}>`;
			continue;
		}

		const kept: Array<{ name: string; value: string | null }> = [];
		for (const attr of parsed.attrs) {
			const aLower = attr.name.toLowerCase();
			if (aLower.startsWith("on")) continue;
			if (lower === "a" && (aLower === "target" || URL_ATTRS.has(aLower))) continue;
			if (URL_ATTRS.has(aLower)) {
				const val = (attr.value ?? "").trim();
				if (!val.startsWith("#")) continue;
				kept.push({ name: attr.name, value: val });
				continue;
			}
			if (aLower === "style" && attr.value !== null) {
				const cleaned = cleanCss(attr.value).trim();
				if (cleaned) kept.push({ name: attr.name, value: cleaned });
				continue;
			}
			kept.push(attr);
		}

		if (!rootSeen && lower === "svg") {
			rootSeen = true;
			if (!kept.some((a) => a.name.toLowerCase() === "xmlns")) {
				kept.unshift({ name: "xmlns", value: "http://www.w3.org/2000/svg" });
			}
			const vb = kept.find((a) => a.name.toLowerCase() === "viewbox")?.value;
			const dims = vb ? /^\s*-?\d+(?:\.\d+)?[\s,]+-?\d+(?:\.\d+)?[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)\s*$/.exec(vb) : null;
			if (dims) {
				const w = Math.ceil(Number(dims[1]));
				const h = Math.ceil(Number(dims[2]));
				if (w > 0 && h > 0) {
					const setDim = (dimName: "width" | "height", px: number) => {
						const existing = kept.find((a) => a.name.toLowerCase() === dimName);
						const numeric = existing?.value && /^\d+(?:\.\d+)?(?:px)?$/i.test(existing.value.trim());
						if (!existing) kept.push({ name: dimName, value: String(px) });
						else if (!numeric) existing.value = String(px);
					};
					setDim("width", w);
					setDim("height", h);
				}
			}
		}

		if (lower === "style" && !parsed.selfClosing) inStyle = true;
		const selfClosing = parsed.selfClosing || lower === "br" || lower === "hr";
		out += formatTag(parsed.name, kept, selfClosing);
	}

	return rootSeen ? out : null;
}

/** Encodes a sanitized SVG document as a UTF-8 `data:image/svg+xml` URI for inert `<img>` display. */
export function svgToDataUrl(cleanSvg: string): string {
	return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cleanSvg)}`;
}

/** Theme color roles read from `document.documentElement` to style Mermaid diagrams in pine's active theme. */
export interface MermaidPalette {
	dark: boolean;
	bg: string;
	surface: string;
	raised: string;
	sunk: string;
	line: string;
	text: string;
	textMuted: string;
	brand: string;
	onAccent: string;
	info: string;
	plan: string;
	warn: string;
	bad: string;
	fontSans: string;
}

/** Strips alpha from `#rrggbbaa` colors (Mermaid's color parser prefers 6-digit `#rrggbb`). */
function solidHex(color: string, fallback: string): string {
	const c = color.trim();
	if (/^#[0-9a-f]{6}$/i.test(c)) return c;
	if (/^#[0-9a-f]{8}$/i.test(c)) return c.slice(0, 7);
	if (/^#[0-9a-f]{3}$/i.test(c)) return `#${c[1]}${c[1]}${c[2]}${c[2]}${c[3]}${c[3]}`;
	return fallback;
}

/** Maps pine's active theme palette to Mermaid `theme: "base"` `themeVariables`. */
export function mermaidThemeVariables(p: MermaidPalette): Record<string, string | boolean> {
	const bg = solidHex(p.bg, p.dark ? "#1b1e28" : "#ffffff");
	const surface = solidHex(p.surface, p.dark ? "#1e212c" : "#f8f9fa");
	const raised = solidHex(p.raised, p.dark ? "#232633" : "#f1f3f5");
	const sunk = solidHex(p.sunk, p.dark ? "#171922" : "#e9ecef");
	const line = solidHex(p.line, p.dark ? "#2b2e3c" : "#dee2e6");
	const text = solidHex(p.text, p.dark ? "#d4e0ec" : "#1f2328");
	const textMuted = solidHex(p.textMuted, p.dark ? "#9ca2c2" : "#59636e");
	const brand = solidHex(p.brand, p.dark ? "#5de4c7" : "#0969da");
	const onAccent = solidHex(p.onAccent, p.dark ? "#171922" : "#ffffff");
	const info = solidHex(p.info, p.dark ? "#add7ff" : "#1f6feb");
	const plan = solidHex(p.plan, p.dark ? "#89ddff" : "#0a7ea4");
	const warn = solidHex(p.warn, p.dark ? "#fffac2" : "#bf8700");
	const bad = solidHex(p.bad, p.dark ? "#d0679d" : "#cf222e");

	return {
		darkMode: p.dark,
		fontFamily: p.fontSans || '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif',
		fontSize: "14px",
		background: bg,
		primaryColor: raised,
		primaryTextColor: text,
		primaryBorderColor: line,
		secondaryColor: surface,
		secondaryTextColor: text,
		secondaryBorderColor: line,
		tertiaryColor: sunk,
		tertiaryTextColor: text,
		tertiaryBorderColor: line,
		mainBkg: raised,
		nodeBorder: line,
		clusterBkg: surface,
		clusterBorder: line,
		lineColor: textMuted,
		defaultLinkColor: textMuted,
		titleColor: text,
		edgeLabelBackground: surface,
		textColor: text,
		nodeTextColor: text,
		actorBkg: raised,
		actorBorder: line,
		actorTextColor: text,
		actorLineColor: line,
		signalColor: textMuted,
		signalTextColor: text,
		labelBoxBkgColor: surface,
		labelBoxBorderColor: line,
		labelTextColor: text,
		loopTextColor: textMuted,
		noteBkgColor: sunk,
		noteBorderColor: line,
		noteTextColor: text,
		activationBkgColor: raised,
		activationBorderColor: brand,
		labelColor: text,
		attributeBackgroundColorOdd: surface,
		attributeBackgroundColorEven: raised,
		gridColor: line,
		pie1: brand,
		pie2: info,
		pie3: plan,
		pie4: warn,
		pie5: bad,
		pieStrokeColor: bg,
		pieSectionTextColor: onAccent,
		pieLegendTextColor: text,
		git0: brand,
		git1: info,
		git2: plan,
		git3: warn,
		git4: bad,
		gitBranchLabel0: onAccent,
		gitBranchLabel1: onAccent,
		gitBranchLabel2: onAccent,
		cScale0: brand,
		cScale1: info,
		cScale2: plan,
		cScale3: warn,
		cScale4: bad,
	};
}
