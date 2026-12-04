// What the search of Settings finds, and where each thing is. A page asks the daemon for what it shows only
// when it is open, so the search cannot look at the pages: it has an index of its own. Two parts:
// - PLACES: what the page itself draws (the app's own switches, a page's sections, an agent's fields). Each
//   names the element it points at by a selector, which `test/settings-index.test.ts` finds in the page's source.
// - entries(): what pine has (its settings, agents, providers, servers, skills, sources, schedules, routes,
//   machines), built from the lists the pages ask for anyway.
// No React, no store: the palette and the tests use it too.
import type { AgentInfo, Extension, McpServer, ModelServer, Provider, Route, Schedule, Setting, Skill, SourceInfo } from "./api.ts";
import { providerName, providerWords } from "./providers.ts";
import { fuzzy } from "./text.ts";

/** Where a found thing is: a page of Settings, an optional sub-tab, an agent's page, and the element in it. */
export interface Place {
	section: string;
	agent?: string;
	/** A sub-tab inside the page to activate before scrolling to `find`. */
	tab?: string;
	/** A selector of the element to scroll to and mark. Without one the page opens at its top. */
	find?: string;
	/** The words for the search of the Models page, which lists only a few providers without one. */
	filter?: string;
}

export interface Entry {
	id: string;
	title: string;
	/** The way to it, as the navigation and the headings say it: ["Safety & Limits", "Limits & timeouts"]. */
	path: string[];
	about?: string;
	/** Words people may use for it that its title and its line do not. */
	words?: string;
	place: Place;
}

/** What decides whether a part of a page is there at all. */
export interface Shown {
	local: boolean;
	updates: boolean;
	selfUpdate: boolean;
	access: boolean;
}

export const LABELS: Record<string, string> = {
	general: "General",
	models: "Models",
	agents: "Agents",
	mcp: "Tools & Web",
	skills: "Skills",
	extensions: "Extensions",
	events: "Events",
	safety: "Safety & Limits",
	storage: "Storage",
	environments: "Environments",
	access: "Browser access",
};

/** The sidebar navigation, grouped from everyday essentials to system/connection settings. */
export const NAV_GROUPS: Array<{ id: string; label: string; sections: Array<keyof typeof LABELS> }> = [
	{ id: "core", label: "Core", sections: ["general", "models", "agents"] },
	{ id: "capabilities", label: "Capabilities", sections: ["mcp", "skills", "extensions", "events"] },
	{ id: "system", label: "System", sections: ["safety", "storage", "environments", "access"] },
];

/** Where each backend setting key lives in the redesigned Settings. */
export const GENERAL_DEFAULT_KEYS = ["defaults.model", "defaults.mode", "defaults.thinking"] as const;
export const TIMEOUT_KEYS = ["defaults.bashTimeoutSec", "defaults.taskTimeoutSec"] as const;

export interface SettingPlacement {
	section: string;
	tab?: string;
	group: string;
}

/** Map a backend setting key to the page, sub-tab and card heading that shows it (undefined = handled specially or hidden). */
export function settingPlace(key: string): SettingPlacement | undefined {
	if (key === "ui.toolCalls") return { section: "general", group: "Appearance & conversations" };
	if ((GENERAL_DEFAULT_KEYS as readonly string[]).includes(key)) return { section: "general", group: "Agent defaults" };
	if (key === "defaults.search") return { section: "mcp", group: "Web search" };
	if (key === "defaults.browser") return { section: "mcp", group: "Browser" };
	if (key.startsWith("security.")) return { section: "safety", group: "Security & approvals" };
	if (key.startsWith("limits.") || (TIMEOUT_KEYS as readonly string[]).includes(key)) return { section: "safety", group: "Limits & timeouts" };
	if (key.startsWith("defaults.")) return { section: "safety", group: "More agent defaults" };
	if (key.startsWith("cleanup.")) return { section: "storage", tab: "cleanup", group: "Cleanup rules" };
	return undefined;
}

/** Legacy export kept for callers that list high-level setting groups. */
export const GROUPS: Array<{ prefix: string; title: string; about: string }> = [
	{ prefix: "defaults.", title: "Agent defaults", about: "Used by all agents unless an agent's own page says otherwise." },
	{ prefix: "limits.", title: "Limits & timeouts", about: "How much work runs at the same time, and how long a command or task may run." },
	{ prefix: "security.", title: "Security & approvals", about: "When pine asks you before an agent continues." },
	{ prefix: "cleanup.", title: "Cleanup rules", about: "What pine deletes on its own, and when. Each agent can override most of these on its settings page." },
	{ prefix: "ui.toolCalls", title: "Appearance & conversations", about: "How a conversation shows an agent's work, in this app, the terminal UI and the web client." },
];

const at = (name: string) => `[data-find="${name}"]`;

type Static = { id: string; section: string; tab?: string; path?: string[]; title: string; about?: string; words?: string; find?: string; when?: (s: Shown) => boolean };

export const PLACES: Static[] = [
	// General
	{ id: "theme", section: "general", path: ["Appearance & conversations"], title: "Theme", about: "The app's colors, from a VS Code color theme.", words: "dark light appearance color colour look", find: "[data-setting=theme]" },
	{ id: "notifications", section: "general", path: ["Appearance & conversations"], title: "Notifications", about: "When an agent is done, stops, or asks you something while the window is in the background.", words: "notify alert banner sound", find: at("notifications") },
	{ id: "question-cards", section: "general", path: ["Appearance & conversations"], title: "Answer questions with a card", about: "An agent's questions as a card above the box you type in, or in the conversation only.", words: "question ask choices options card questionnaire answer", find: at("question-cards") },
	{ id: "updates", section: "general", path: ["App & pine"], title: "Updates", about: "Look for a newer version of the app now.", words: "version release new check restart upgrade", find: "[data-setting=updates]", when: (s) => s.updates },
	{ id: "updates-at-start", section: "general", path: ["App & pine"], title: "Check for updates at start", words: "github version", find: at("updates-at-start"), when: (s) => s.updates },
	{ id: "auto-update", section: "general", path: ["App & pine"], title: "Update automatically", words: "background install download", find: at("auto-update"), when: (s) => s.updates && s.selfUpdate },
	{ id: "pine", section: "general", path: ["App & pine"], title: "pine and the log", about: "The program behind the app that runs your agents.", words: "daemon service connected version log restart sandbox", find: at("pine") },
	{ id: "keep-running", section: "general", path: ["App & pine"], title: "Keep pine running after the app quits", words: "background quit close window daemon", find: at("keep-running"), when: (s) => s.local },
	{ id: "command", section: "general", path: ["System & CLI"], title: "The pine command in a terminal", words: "cli shell path install command line", find: at("command"), when: (s) => s.local },
	{ id: "home", section: "general", path: ["System & CLI"], title: "Home folder", about: "Where pine keeps agents and settings on this computer.", words: "~/.pine data location directory", find: at("home"), when: (s) => s.local },

	// Models
	{ id: "default-model", section: "models", tab: "providers", title: "Default model", about: "The model all agents use unless an agent has its own.", words: "fallback llm", find: "[data-setting=fallback-model]" },
	{ id: "providers", section: "models", tab: "providers", title: "Subscriptions and API keys", about: "Sign in to a provider on the internet.", words: "sign in login account key token claude chatgpt openai anthropic gemini mistral openrouter copilot", find: at("providers") },
	{ id: "model-servers", section: "models", tab: "providers", title: "Models on your own computer", about: "Connect a model you run yourself.", words: "local llama.cpp llama ollama lm studio server offline limit runs at the same time at once parallel concurrent slots", find: at("model-servers") },
	{ id: "acp", section: "models", tab: "acp", title: "Agent Client Protocol", about: "Use a coding agent you already pay for as the model of a pine agent.", words: "acp claude code codex coding agent program plan install registry harness antigravity gemini opencode", find: at("acp") },
	{ id: "decision-models", section: "models", tab: "decisions", title: "Decision models", about: "Fast models that answer a route's questions with a probability, an option or a level.", words: "decision decide typesafe jev pinecone classify classifier probability judge triage urgent route ask", find: at("decision-models") },

	// Agents
	{ id: "new-agent", section: "agents", tab: "list", title: "New agent", words: "create add make agent" },
	{ id: "shared-instructions", section: "agents", tab: "shared", title: "Instructions for all agents", about: "Notes that all agents read with each message.", words: "AGENTS.md TOOLS.md USER.md shared everybody prompt rules", find: at("shared-instructions") },

	// Tools & Web (section: mcp)
	{ id: "add-mcp", section: "mcp", title: "MCP servers", about: "Servers that give agents more tools.", words: "add tools connect integration plugin mcp", find: at("mcp-servers") },
	{ id: "web-search", section: "mcp", title: "Web search", about: "The engine agents search with, and keys for Brave and Keenable.", words: "brave keenable duckduckgo search engine api key token", find: at("web-search") },
	{ id: "browser", section: "mcp", path: ["Browser"], title: "Browser for the web tools", words: "chromium playwright download fetch web", find: "[data-setting=browser]", when: (s) => s.local },
	{ id: "own-browser", section: "mcp", path: ["Browser"], title: "Your own browser", about: "Agents work in your Chrome, Brave or Edge, in a tab group of their own.", words: "chrome brave edge extension tab group logins cookies sign in captcha", find: "[data-setting=own-browser]" },

	// Skills & Extensions
	{ id: "new-skill", section: "skills", title: "New skill", words: "add write recipe how-to" },
	{ id: "install-extension", section: "extensions", title: "Install an extension", about: "A pi extension or package, from npm, git or a file.", words: "add plugin plugins package pi npm git addon add-on install" },

	// Events
	{ id: "sources", section: "events", tab: "sources", title: "Sources", about: "Sources report when something happens in a folder, a web page, a chat or a device.", words: "subscribe watch trigger telegram mail folder webhook", find: at("sources") },
	{ id: "schedules", section: "events", tab: "schedules", title: "Schedules", about: "Tasks for agents at set times.", words: "cron timer reminder every morning later", find: at("schedules") },
	{ id: "routes", section: "events", tab: "routes", title: "Routes", about: "Rules that do one thing when an event arrives.", words: "rule automation filter", find: at("routes") },
	{ id: "event-log", section: "events", title: "Event log", words: "history what happened" },

	// Safety & Limits
	{ id: "safety-security", section: "safety", title: "Security & approvals", about: "When pine asks you before an agent continues.", words: "approval timeout taint outside content bypass sandbox ask access", find: at("safety-security") },
	{ id: "safety-limits", section: "safety", title: "Limits & timeouts", about: "Concurrent runs, sub-agents, downloads, and command/task timeouts.", words: "concurrent parallel subagents pool download timeout bash task", find: at("safety-limits") },

	// Storage
	{ id: "storage-agents", section: "storage", tab: "usage", title: "What each agent takes", about: "Conversations, workspace, temp files, caches and trash, per agent.", words: "disk space size room full cache trash temp clear tidy clean", find: at("storage-agents") },
	{ id: "storage-pine", section: "storage", tab: "usage", title: "What pine itself takes", words: "database log events pictures undo disk space size", find: at("storage-pine") },
	{ id: "storage-cleanup", section: "storage", tab: "cleanup", title: "Automatic cleanup rules", about: "What pine deletes on its own, and when.", words: "cleanup tidy retention days cache trash temp logs events worktree", find: at("storage-cleanup") },

	// Environments & Browser access
	{ id: "add-machine", section: "environments", title: "Add a machine", about: "Use the pine of another machine over SSH.", words: "ssh remote server host computer", find: at("add-machine") },
	{ id: "machine-needs", section: "environments", title: "Machine requirements", words: "ssh key authorized_keys setup", find: at("machine-needs") },
	{ id: "access-computer", section: "access", title: "Browser access on this computer", about: "Reach this computer's pine from a browser or a phone.", words: "remote phone mobile web pair qr", find: at("access-computer"), when: (s) => s.access },
	{ id: "access-devices", section: "access", title: "Paired devices", words: "phone browser pair qr code remove", find: at("access-devices"), when: (s) => s.access },
	{ id: "access-service", section: "access", path: ["Advanced"], title: "Service address", words: "meeting service worker url web client", find: "[data-setting=access-service]", when: (s) => s.access },
	{ id: "access-relay", section: "access", path: ["Advanced"], title: "Relay server (TURN)", words: "turn stun nat network mobile", find: "[data-setting=access-relay]", when: (s) => s.access },
	{ id: "access-test-services", section: "access", path: ["Advanced"], title: "Test services", words: "preview pr test sensitive", find: "[data-setting=access-test-services]", when: (s) => s.access },
];

/** The fields of an agent's page, found for each agent, with the tab they live on. */
export const AGENT_PLACES: Array<{ id: string; tab: string; path: string; title: string; words?: string; main?: false }> = [
	{ id: "model", tab: "overview", path: "Overview", title: "Model", words: "llm" },
	{ id: "reasoning", tab: "overview", path: "Overview", title: "Reasoning", words: "thinking effort think" },
	{ id: "mode", tab: "overview", path: "Overview", title: "Mode", words: "safe manual auto bypass sandbox ask" },
	{ id: "scroll", tab: "overview", path: "Overview", title: "When you send a message", words: "scroll conversation" },
	{ id: "subagent-wait", tab: "overview", path: "Overview", title: "Wait for sub-agents", words: "subagent background wait" },
	{ id: "conversations", tab: "overview", path: "Overview", title: "Conversations and workspace", words: "workspace folder files chats" },
	{ id: "remove", tab: "overview", path: "Overview", title: "Remove this agent", words: "delete", main: false },
	{ id: "instructions", tab: "instructions", path: "Instructions", title: "Instructions", words: "AGENTS.md SOUL.md TOOLS.md MEMORY.md prompt files" },
	{ id: "network", tab: "permissions", path: "Permissions", title: "Network for shell commands", words: "internet offline" },
	{ id: "tools", tab: "permissions", path: "Permissions", title: "Built-in tools", words: "bash edit write read grep" },
	{ id: "delegates", tab: "permissions", path: "Permissions", title: "Can delegate to", words: "hand tasks other agents" },
	{ id: "folders", tab: "permissions", path: "Permissions", title: "Folders outside the workspace", words: "read write access directory" },
	{ id: "listen", tab: "permissions", path: "Permissions", title: "Events its routes can react to", words: "listen topics routes hear webhook hook emit own events", main: false },
	{ id: "mcp", tab: "capabilities", path: "Capabilities", title: "MCP servers", words: "tools connect integration own" },
	{ id: "skills", tab: "capabilities", path: "Capabilities", title: "Skills", words: "recipe how-to own" },
	{ id: "extensions", tab: "capabilities", path: "Capabilities", title: "Extensions", words: "plugin plugins package pi addon own" },
	{ id: "sources", tab: "capabilities", path: "Capabilities", title: "Sources", words: "events subscribe listen watch trigger own" },
	{ id: "schedules", tab: "capabilities", path: "Capabilities", title: "Schedules", words: "cron timer reminder every morning own" },
	{ id: "routes", tab: "capabilities", path: "Capabilities", title: "Routes", words: "rule automation filter events own" },
	{ id: "cleanup", tab: "cleanup", path: "Cleanup", title: "Cleanup", words: "tidy delete remove old days cache temp trash storage disk space conversations folders workspace automatic ask off unused received" },
	{ id: "protect", tab: "cleanup", path: "Cleanup", title: "Protected files and folders", words: "protect keep safe never delete folder files tidy" },
];

/** What pine has, as the pages show it. Each list may be missing: a page that failed to load finds nothing. */
export interface Lists {
	settings?: Setting[];
	agents?: AgentInfo[];
	providers?: Provider[];
	modelServers?: ModelServer[];
	mcp?: McpServer[];
	skills?: Skill[];
	extensions?: Extension[];
	sources?: SourceInfo[];
	schedules?: Schedule[];
	routes?: Route[];
	/** The machines of Settings > Environments, with the names this app gives them. */
	machines?: Array<{ host: string; name: string }>;
}

const where = (scope: string, session?: string) => (scope === "global" ? "all agents" : session ? `${scope}, one conversation` : scope);

/** Every entry for this state: the places that are there, then what pine has. */
export function entries(shown: Shown, lists: Lists): Entry[] {
	const out: Entry[] = [];
	const add = (e: Entry) => out.push(e);
	for (const p of PLACES) {
		if (!p.when || p.when(shown)) {
			add({ id: `place:${p.id}`, title: p.title, path: [LABELS[p.section], ...(p.path ?? [])], about: p.about, words: p.words, place: { section: p.section, tab: p.tab, find: p.find } });
		}
	}
	for (const x of lists.settings ?? []) {
		const dest = settingPlace(x.key);
		if (!dest) continue;
		const extra = x.key === "defaults.search" ? " brave keenable duckduckgo search engine api key" : x.key === "defaults.browser" ? " chrome brave edge built-in browser" : "";
		add({
			id: `setting:${x.key}`,
			title: x.title ?? x.key,
			path: [LABELS[dest.section], dest.group],
			about: x.about.split("\n")[0],
			words: `${x.key}${extra}`,
			place: { section: dest.section, tab: dest.tab, find: `[data-setting-key="${x.key}"]` },
		});
	}
	for (const a of lists.agents ?? []) {
		add({ id: `agent:${a.id}`, title: a.id, path: [LABELS.agents], about: a.description || undefined, words: `agent ${a.main ? "main administers" : ""}`, place: { section: "agents", agent: a.id } });
		for (const f of AGENT_PLACES) {
			if (f.main !== false || !a.main) {
				add({
					id: `agent:${a.id}:${f.id}`,
					title: f.title,
					path: [LABELS.agents, a.id, ...(f.path === f.title ? [] : [f.path])],
					words: f.words,
					place: { section: "agents", agent: a.id, tab: f.tab, find: at(`agent-${f.id}`) },
				});
			}
		}
	}
	const mine = new Set((lists.modelServers ?? []).map((x) => x.name));
	for (const p of lists.providers ?? []) {
		if (p.id !== "mock" && !mine.has(p.id)) {
			add({ id: `provider:${p.id}`, title: providerName(p), path: [LABELS.models, "Subscriptions and API keys"], about: p.signedIn ? "signed in" : undefined, words: `${providerWords(p)} provider sign in api key`, place: { section: "models", tab: "providers", find: `[data-provider="${p.id}"]`, filter: p.id } });
		}
	}
	for (const x of lists.modelServers ?? []) {
		add({ id: `model-server:${x.name}`, title: x.name, path: [LABELS.models, "Models on your own computer"], about: x.baseUrl, words: x.models.map((m) => m.id).join(" "), place: { section: "models", tab: "providers", find: at(`model-server:${x.name}`) } });
	}
	// Each thing is where it belongs: what is for all agents on its page, an agent's own on the agent's page.
	const home = (agent: string | undefined, section: string, part: string, find: string, tab?: string): { path: string[]; place: Place } =>
		agent
			? { path: [LABELS.agents, agent, part], place: { section: "agents", agent, tab: "capabilities", find: at(find) } }
			: { path: section === "events" ? [LABELS.events, part] : [LABELS[section]], place: { section, tab, find: at(find) } };
	const own = (scope: string) => (scope === "global" ? undefined : scope);
	for (const x of lists.mcp ?? []) add({ id: `mcp:${x.scope}:${x.name}`, title: x.name, about: where(x.scope, x.session), words: x.target, ...home(own(x.scope), "mcp", "MCP servers", `mcp:${x.scope}:${x.name}`) });
	for (const x of lists.skills ?? []) add({ id: `skill:${x.dir}`, title: x.name, about: x.description, ...home(x.agent, "skills", "Skills", `skill:${x.dir}`) });
	for (const x of lists.extensions ?? []) add({ id: `extension:${x.scope}:${x.agent ?? ""}:${x.source}`, title: x.name, about: x.description, words: `extension plugin package ${x.source}`, ...home(x.agent, "extensions", "Extensions", `extension:${x.agent ?? ""}:${x.source}`) });
	for (const x of lists.sources ?? []) add({ id: `source:${x.scope}:${x.name}`, title: x.name, about: x.description ?? x.type, words: `${x.type} source`, ...home(own(x.scope), "events", "Sources", `source:${x.scope}:${x.name}`, "sources") });
	for (const x of lists.schedules ?? []) add({ id: `schedule:${x.scope}:${x.name}`, title: x.name, about: x.when, words: `schedule ${x.task ?? ""}`, ...home(own(x.scope), "events", "Schedules", `schedule:${x.scope}:${x.name}`, "schedules") });
	for (const r of lists.routes ?? []) add({ id: `route:${r.name}`, title: r.name, words: `route ${r.on.join(" ")}`, ...home(r.of, "events", "Routes", `route:${r.name}`, "routes") });
	for (const m of lists.machines ?? []) add({ id: `machine:${m.host}`, title: m.name, path: [LABELS.environments], about: m.name === m.host ? undefined : m.host, words: `${m.host} machine ssh`, place: { section: "environments", find: `[data-environment="${m.host}"]` } });
	return out;
}

/**
 * The entries that fit the words, best first: every word in the title, then every word somewhere in what is
 * said of it, then the title's letters in order. Words are matched as the start of a word or anywhere in it.
 */
export function search(all: Entry[], query: string): Entry[] {
	const q = query.trim().toLowerCase();
	if (!q) return [];
	const words = q.split(/\s+/);
	const scored: Array<{ e: Entry; score: number }> = [];
	for (const e of all) {
		const title = e.title.toLowerCase();
		const named = `${title} ${e.path.join(" ")} ${e.words ?? ""}`.toLowerCase();
		const said = `${named} ${e.about ?? ""}`.toLowerCase();
		const score = title === q
			? 5
			: words.every((w) => title.includes(w))
				? title.startsWith(words[0]) || title.includes(` ${words[0]}`) ? 4 : 3
				: words.every((w) => named.includes(w))
					? 2
					: words.every((w) => said.includes(w))
						? 1
						: q.length >= 3 && fuzzy(q, e.title) >= 0
							? 0.5
							: 0;
		if (score) scored.push({ e, score });
	}
	// Stable: within a score, the order of the pages.
	return scored.sort((a, b) => b.score - a.score).map((x) => x.e);
}
