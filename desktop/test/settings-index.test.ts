// Checks that the Settings search index stays in sync with the Settings UI and backend settings:
// - every static selector in PLACES and AGENT_PLACES exists in Settings.tsx or BrowserAccess.tsx
// - every backend setting key in src/admin.ts maps to a valid section/tab via settingPlace()
// - NAV_GROUPS covers every label in LABELS cleanly with no duplicates or missing sections
// - search() routes users to the right page and sub-tab
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { AGENT_PLACES, entries, LABELS, NAV_GROUPS, PLACES, search, settingPlace } from "../src/settings-index.ts";

const desktopRoot = path.resolve(import.meta.dirname, "..");
const repoRoot = path.resolve(desktopRoot, "..");
const uiSource = [
	fs.readFileSync(path.join(desktopRoot, "src/Settings.tsx"), "utf8"),
	fs.readFileSync(path.join(desktopRoot, "src/BrowserAccess.tsx"), "utf8"),
	fs.readFileSync(path.join(desktopRoot, "src/TrashSection.tsx"), "utf8"),
].join("\n");

test("NAV_GROUPS covers every section in LABELS once, in priority order", () => {
	const grouped = NAV_GROUPS.flatMap((g) => g.sections);
	assert.equal(new Set(grouped).size, grouped.length, "no duplicate sections in NAV_GROUPS");
	assert.deepEqual(new Set(grouped), new Set(Object.keys(LABELS)), "NAV_GROUPS matches LABELS");
	assert.deepEqual(grouped.slice(-2), ["environments", "access"], "Browser access stays right after Environments");
});

test("every static selector in PLACES exists in Settings.tsx or BrowserAccess.tsx", () => {
	for (const p of PLACES) {
		assert.ok(p.section in LABELS, `unknown section ${p.section} on place ${p.id}`);
		if (!p.find) continue;
		const match = p.find.match(/^\[(data-[a-z-]+)="?([^"\]]+)"?\]$/);
		assert.ok(match, `unexpected selector syntax ${p.find} on place ${p.id}`);
		const [, attr, val] = match;
		assert.ok(
			uiSource.includes(`${attr}="${val}"`) ||
				uiSource.includes(`${attr}=${val}`) ||
				(attr === "data-find" && uiSource.includes(`"${val}"`)),
			`selector ${p.find} (place ${p.id}) not found in Settings.tsx or BrowserAccess.tsx`,
		);
	}
});

test("every agent place selector exists in Settings.tsx", () => {
	for (const f of AGENT_PLACES) {
		const target = `agent-${f.id}`;
		assert.ok(
			uiSource.includes(`"${target}"`) || uiSource.includes(`\`${target}\``),
			`agent place data-find="${target}" not found in Settings.tsx`,
		);
	}
});

test("every backend setting in src/admin.ts is placed on a Settings page", () => {
	const admin = fs.readFileSync(path.join(repoRoot, "src/admin.ts"), "utf8");
	const block = admin.match(/export const SETTINGS: Record<string, Setting> = \{([\s\S]*?)\n\};/);
	assert.ok(block, "could not locate SETTINGS map in src/admin.ts");
	const keys = [...block[1].matchAll(/^\t"([^"]+)":\s*\{/gm)].map((m) => m[1]);
	assert.ok(keys.length >= 25, `expected at least 25 settings in src/admin.ts, found ${keys.length}`);
	// ui.theme is handled by ThemePicker (PLACES id "theme"); ui.view is terminal-UI-only.
	const handledSeparately = new Set(["ui.theme", "ui.view"]);
	for (const key of keys) {
		if (handledSeparately.has(key)) continue;
		const placed = settingPlace(key);
		assert.ok(placed, `backend setting "${key}" has no placement in settingPlace()`);
		assert.ok(placed.section in LABELS, `setting "${key}" maps to unknown section "${placed.section}"`);
	}
	// Spot-check key placements across the redesigned information architecture.
	assert.equal(settingPlace("defaults.model")?.section, "general");
	assert.equal(settingPlace("ui.toolCalls")?.section, "general");
	assert.equal(settingPlace("defaults.search")?.section, "mcp");
	assert.equal(settingPlace("defaults.browser")?.section, "mcp");
	assert.equal(settingPlace("security.askAccess")?.section, "safety");
	assert.equal(settingPlace("limits.maxConcurrent")?.section, "safety");
	assert.equal(settingPlace("defaults.bashTimeoutSec")?.section, "safety");
	assert.deepEqual(settingPlace("cleanup.conversationDays"), { section: "storage", tab: "cleanup", group: "Cleanup rules" });
});

test("search returns accurate section, tab and selector across redesigned pages", () => {
	const all = entries(
		{ local: true, updates: true, selfUpdate: true, access: true },
		{
			settings: [
				{ key: "defaults.mode", title: "Mode", about: "How much an agent asks.", kind: { one: ["safe", "bypass"] }, now: "safe", live: true },
				{ key: "security.askAccess", title: "Ask for access", about: "Ask when a command needs more.", kind: "boolean", now: "true", live: true },
				{ key: "cleanup.cacheMb", title: "Cache limit", about: "Maximum cache size.", kind: { from: 0, to: 10000 }, now: "500", live: true },
			],
			agents: [{ id: "scout", main: false, description: "Web research", workspace: "~/scout", model: "local/qwen", mode: "safe", thinking: "low", delegates: [] }],
		},
	);

	const modeHit = search(all, "mode")[0];
	assert.equal(modeHit.place.section, "general");
	assert.equal(modeHit.place.find, '[data-setting-key="defaults.mode"]');

	const safetyHit = search(all, "ask for access")[0];
	assert.equal(safetyHit.place.section, "safety");
	assert.equal(safetyHit.place.find, '[data-setting-key="security.askAccess"]');

	const cleanupHit = search(all, "cache limit")[0];
	assert.equal(cleanupHit.place.section, "storage");
	assert.equal(cleanupHit.place.tab, "cleanup");

	const acpHit = search(all, "claude code")[0];
	assert.equal(acpHit.place.section, "models");
	assert.equal(acpHit.place.tab, "acp");

	const agentPerms = search(all, "scout built-in tools")[0];
	assert.equal(agentPerms.place.section, "agents");
	assert.equal(agentPerms.place.agent, "scout");
	assert.equal(agentPerms.place.tab, "permissions");
});
