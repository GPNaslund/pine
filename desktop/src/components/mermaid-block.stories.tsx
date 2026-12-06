import type { Meta, StoryObj } from "@storybook/react-vite";
import { MermaidBlock } from "./mermaid-block.tsx";

const flowchart = [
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

const sequence = [
	"sequenceDiagram",
	"    participant Owner",
	"    participant UI as Desktop UI",
	"    participant Daemon",
	"    Owner->>UI: Send prompt",
	"    UI->>Daemon: POST /agents/main/messages",
	"    Daemon-->>UI: SSE delta events",
	"    UI-->>Owner: Render Markdown & diagrams",
].join("\n");

const state = [
	"stateDiagram-v2",
	"    [*] --> Idle",
	"    Idle --> Running: message arrives",
	"    Running --> Waiting: approval required",
	"    Waiting --> Running: owner approves",
	"    Running --> Idle: turn complete",
].join("\n");

const meta = {
	title: "Components/MermaidBlock",
	component: MermaidBlock,
	args: { code: flowchart, language: "mermaid" },
	parameters: { layout: "padded" },
} satisfies Meta<typeof MermaidBlock>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Wide left-to-right flowchart with subgraphs and bidirectional labeled edges. */
export const Flowchart: Story = {};

/** Sequence diagram rendered in the active theme's colors. */
export const Sequence: Story = { args: { code: sequence } };

/** State diagram with a custom block title from ```mermaid title="Agent Lifecycle". */
export const WithTitle: Story = { args: { code: state, file: "Agent Lifecycle" } };

/** Invalid Mermaid syntax falls back cleanly to a quiet error note plus the source code. */
export const SyntaxError: Story = { args: { code: "flowchart LR\n    A --> --> B\n    [broken" } };
