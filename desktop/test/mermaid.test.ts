import assert from "node:assert/strict";
import { test } from "node:test";
import {
	isMermaidLanguage,
	looksLikeMermaid,
	MERMAID_MAX_CHARS,
	MERMAID_SECURITY_CONFIG,
	mermaidThemeVariables,
	prepareMermaidSource,
	repairMermaidSource,
	sanitizeMermaidSvg,
	svgToDataUrl,
} from "../src/lib/mermaid-safe.ts";

const USER_FLOWCHART = [
	"flowchart LR",
	'    Agent["Agent (write/edit/media/subagent)"] -->|writes plain HTML/CSS/assets| Folder["Conversation Folder"]',
	'    Folder <-->|readText / bundle / sandboxed writeText| Daemon["Daemon Control API (src/http.ts, src/workspace-view.ts)"]',
	'    Daemon <-->|JSON + asset blobs + snapshots| UI["Renderer (desktop/src/)"]',
	"",
	'    subgraph UI["Shared Renderer (Desktop / Web / Mobile)"]',
	'        CP["CodePanel (Design tab + Files preview)"]',
	'        Canvas["DesignCanvas (pan/zoom, multi-artboard, inspector, pins)"]',
	'        Frame["Sandboxed Artboard iframe (opaque origin, strict CSP)"]',
	'        Browser["Browser.tsx (Inspect/Annotate toggle)"]',
	'        Comp["Composer.tsx (Annotation chips + screenshots)"]',
	"        CP --> Canvas",
	"        Canvas <-->|postMessage (validated)| Frame",
	"        Canvas -->|direct edit patch| Daemon",
	"        Canvas -->|pins / selections| Comp",
	"        Browser -->|element pins| Comp",
	"    end",
	"",
	'    Browser <-->|POST /browser/inspect| BV["src/browser-view.ts -> mcp/browser.ts (Playwright/CDP)"]',
].join("\n");

test("isMermaidLanguage matches explicit mermaid fence tags only", () => {
	assert.equal(isMermaidLanguage("mermaid"), true);
	assert.equal(isMermaidLanguage("mmd"), true);
	for (const other of ["", "text", "ts", "bash", "diff", "flowchart", "svg", "html"]) {
		assert.equal(isMermaidLanguage(other), false, `${other} must not be an explicit mermaid language`);
	}
});

test("looksLikeMermaid detects multi-line Mermaid diagrams and rejects ordinary code or single lines", () => {
	assert.equal(looksLikeMermaid(USER_FLOWCHART), true);
	assert.equal(looksLikeMermaid("graph TD\n  A --> B"), true);
	assert.equal(looksLikeMermaid("sequenceDiagram\n  A->>B: hi"), true);
	assert.equal(looksLikeMermaid("stateDiagram-v2\n  [*] --> Active"), true);
	assert.equal(looksLikeMermaid("classDiagram\n  Animal <|-- Duck"), true);
	assert.equal(looksLikeMermaid("erDiagram\n  USER ||--o{ ORDER : places"), true);
	assert.equal(looksLikeMermaid("gantt\n  title Plan\n  Task :a1, 2026-01-01, 2d"), true);
	assert.equal(looksLikeMermaid("gitGraph\n  commit\n  branch feat"), true);
	assert.equal(looksLikeMermaid("%% leading comment\nflowchart TB\n  A --> B"), true);
	assert.equal(looksLikeMermaid("---\ntitle: Demo\n---\nflowchart LR\n  A --> B"), true);
	assert.equal(looksLikeMermaid('pie title Pets\n  "Dogs" : 40\n  "Cats" : 60'), true);

	assert.equal(looksLikeMermaid("flowchart LR"), false, "single line is not auto-detected");
	assert.equal(looksLikeMermaid("const graph = new Map();\nconsole.log(graph);"), false);
	assert.equal(looksLikeMermaid("pie is delicious\nlet us eat some"), false);
	assert.equal(looksLikeMermaid("echo hello\necho world"), false);
});

test("prepareMermaidSource strips init directives, frontmatter config, and click handlers while keeping diagram text", () => {
	assert.equal(prepareMermaidSource(USER_FLOWCHART), USER_FLOWCHART);

	const injected = [
		'%%{init: {"securityLevel": "loose", "themeCSS": "body { display: none }"}}%%',
		"---",
		"title: Architecture",
		"config:",
		"  securityLevel: loose",
		"  htmlLabels: true",
		"---",
		"flowchart LR",
		'  A["Node A"] --> B["Node B"]',
		'  click A "https://evil.example" _blank',
		"  click B call evilCallback()",
	].join("\n");

	const cleaned = prepareMermaidSource(injected);
	assert.doesNotMatch(cleaned, /securityLevel/i);
	assert.doesNotMatch(cleaned, /themeCSS/i);
	assert.doesNotMatch(cleaned, /htmlLabels/i);
	assert.doesNotMatch(cleaned, /^\s*click\s+/im);
	assert.match(cleaned, /title: Architecture/);
	assert.match(cleaned, /A\["Node A"\] --> B\["Node B"\]/);

	assert.throws(() => prepareMermaidSource("flowchart LR\n" + "A --> B\n".repeat(MERMAID_MAX_CHARS)), /too large/i);
});

test("repairMermaidSource quotes unquoted flowchart edge labels containing shape delimiters", () => {
	const repaired = repairMermaidSource(USER_FLOWCHART);
	assert.ok(repaired, "repairs unquoted parentheses in edge label");
	assert.match(repaired, /Canvas <-->\|"postMessage \(validated\)"\| Frame/);
	// Plain edge labels without shape delimiters stay unchanged.
	assert.match(repaired, /Agent\["Agent \(write\/edit\/media\/subagent\)"\] -->\|writes plain HTML\/CSS\/assets\| Folder/);
	// Already-valid flowcharts and non-flowchart diagrams return null.
	assert.equal(repairMermaidSource("flowchart LR\n  A -->|plain| B"), null);
	assert.equal(repairMermaidSource('flowchart LR\n  A -->|"already (quoted)"| B'), null);
	assert.equal(repairMermaidSource("sequenceDiagram\n  A->>B: call (ok)"), null);
});

test("sanitizeMermaidSvg strips active content, external URLs, and normalizes standalone SVG XML", () => {
	const hostile = [
		'<svg id="m1" width="100%" viewBox="0 0 640.2 320.5" style="max-width: 640px; background: url(https://evil.example/bg.png)" onload="alert(1)">',
		"<style><![CDATA[",
		'@import url("https://evil.example/a.css");',
		".node { fill: #232633; background-image: url('https://evil.example/leak.png'); marker-end: url(#arrow); }",
		"]]></style>",
		'<defs><marker id="arrow"><path d="M0,0 L10,5 L0,10 z"/></marker></defs>',
		"<script>window.hacked = 1</script>",
		'<iframe src="https://evil.example"></iframe>',
		'<image href="https://evil.example/pixel.png" width="1" height="1"/>',
		'<a href="javascript:alert(2)" xlink:href="https://evil.example" target="_blank"><text onclick="alert(3)">Canvas onClick=1 &amp; POST /browser/inspect</text></a>',
		'<use href="#arrow"/>',
		'<use href="https://evil.example/s.svg#x"/>',
		'<animate attributeName="href" to="javascript:alert(4)"/>',
		'<foreignObject width="100" height="40"><div xmlns="http://www.w3.org/1999/xhtml">Line 1<br>Line 2</div></foreignObject>',
		"</svg>",
	].join("");

	const out = sanitizeMermaidSvg(hostile);
	assert.ok(out, "returns sanitized svg");
	assert.match(out, /^<svg\b[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
	assert.match(out, /\bwidth="641"/);
	assert.match(out, /\bheight="321"/);
	assert.doesNotMatch(out, /<script|<iframe|<image|<animate/i);
	assert.doesNotMatch(out, /<[^>]*\s(?:onload|onclick)=/i, "event handler attributes are stripped from tags");
	assert.doesNotMatch(out, /javascript:|evil\.example|@import/i);
	assert.match(out, /url\(#arrow\)/, "internal fragment url(#arrow) is preserved");
	assert.match(out, /<use href="#arrow"\/>/, "internal fragment href is preserved");
	assert.match(out, /Canvas onClick=1 &amp; POST \/browser\/inspect/, "visible label text is preserved untouched");
	assert.match(out, /<br\/>/, "HTML5 <br> is self-closed for valid XML");

	const dataUrl = svgToDataUrl(out);
	assert.ok(dataUrl.startsWith("data:image/svg+xml;charset=utf-8,"));
	assert.equal(sanitizeMermaidSvg("<div>not an svg</div>"), null);
});

test("MERMAID_SECURITY_CONFIG locks strict security level and disables htmlLabels", () => {
	assert.equal(MERMAID_SECURITY_CONFIG.startOnLoad, false);
	assert.equal(MERMAID_SECURITY_CONFIG.securityLevel, "strict");
	assert.equal(MERMAID_SECURITY_CONFIG.htmlLabels, false);
	assert.equal(MERMAID_SECURITY_CONFIG.flowchart.htmlLabels, false);
	assert.equal(MERMAID_SECURITY_CONFIG.suppressErrorRendering, true);
	for (const key of ["secure", "securityLevel", "htmlLabels", "themeCSS", "maxTextSize"]) {
		assert.equal(MERMAID_SECURITY_CONFIG.secure.includes(key), true, `secure list must lock ${key}`);
	}
});

test("mermaidThemeVariables maps dark/light theme roles and normalizes 8-digit hex colors", () => {
	const vars = mermaidThemeVariables({
		dark: true,
		bg: "#1b1e28ff",
		surface: "#1e212c",
		raised: "#232633",
		sunk: "#171922",
		line: "#2b2e3c80",
		text: "#d4e0ec",
		textMuted: "#9ca2c2",
		brand: "#5de4c7",
		onAccent: "#171922",
		info: "#add7ff",
		plan: "#89ddff",
		warn: "#fffac2",
		bad: "#d0679d",
		fontSans: "Inter, sans-serif",
	});
	assert.equal(vars.darkMode, true);
	assert.equal(vars.background, "#1b1e28");
	assert.equal(vars.primaryBorderColor, "#2b2e3c");
	assert.equal(vars.primaryTextColor, "#d4e0ec");
	assert.equal(vars.pie1, "#5de4c7");
});
