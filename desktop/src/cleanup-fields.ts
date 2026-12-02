// What the Cleanup part of an agent's page and the Storage page say and read: the fields an agent has
// of its own, what a typed text means as a change, and sizes in words. No React and no store: the page
// draws with it and `test/cleanup-fields.test.ts` checks it.
import type { AgentDetail, Tidy } from "./api.ts";

export type CleanupKey = "conversationDays" | "runDays" | "scratchDays" | "cacheMb" | "trashDays" | "idleDays" | "receivedDays";

/** How a workspace is tidied, as the page offers it. */
export const TIDY: Array<{ value: Tidy; label: string; about: string }> = [
	{ value: "auto", label: "Automatic", about: "No confirmation needed. Only files the agent marked as no longer needed, and that haven't been used for a while, move to the trash." },
	{ value: "ask", label: "Ask me", about: "You confirm each list of files. If you aren't around to answer, nothing is removed." },
	{ value: "off", label: "Off", about: "Files in this workspace are never removed." },
];

/** An agent's own numbers, in the order the page lists them. `zero` says what 0 does. */
export const CLEANUP_FIELDS: Array<{ key: CleanupKey; label: string; about: string; zero: string }> = [
	{ key: "conversationDays", label: "Delete unused conversations after (days)", about: "Counted from the last message. Main, pinned, grouped and scheduled conversations are always kept, and so are open tabs and conversations subscribed to a source.", zero: "Set to 0 to keep them forever." },
	{ key: "runDays", label: "Keep sub-agent history for (days)", about: "The step-by-step record of sub-agents and delegated tasks. Their final answers stay in the conversation.", zero: "Set to 0 to keep it as long as the conversation." },
	{ key: "scratchDays", label: "Delete temp files after (days)", about: "Counted from when a file in the agent's temp folder last changed. Output of a background command that is still running is kept.", zero: "Set to 0 to keep them forever." },
	{ key: "cacheMb", label: "Cache size limit (MB)", about: "Downloads from npm, pip and similar tools, which can be fetched again. Past the limit, the oldest caches are deleted first.", zero: "Set to 0 for no limit." },
	{ key: "idleDays", label: "Unused for at least (days)", about: "With automatic tidying, a file is removed only after going this long without being changed, opened or mentioned by the agent.", zero: "Set to 0 to skip the wait." },
	{ key: "trashDays", label: "Empty trash after (days)", about: "Tidied files wait this long in the agent's trash folder, and can be restored until then.", zero: "Set to 0 to delete them immediately." },
	{ key: "receivedDays", label: "Delete received files after (days)", about: "Files the agent's event sources receive, such as email attachments and pictures sent on Telegram.", zero: "Set to 0 to keep them forever." },
];

/** The most each takes, as pine checks it. */
const MOST: Record<CleanupKey, number> = { conversationDays: 3650, runDays: 3650, scratchDays: 3650, cacheMb: 1_000_000, trashDays: 365, idleDays: 3650, receivedDays: 3650 };

export type Cleanup = NonNullable<AgentDetail["cleanup"]>;

/**
 * What a typed number means for one of an agent's fields. Empty is "use the setting for all agents".
 * `value` is what goes into the change (undefined: nothing to change, it is as it was); `invalid` says
 * the text is no number the field takes.
 */
export function numberChange(key: CleanupKey, text: string, own: number | undefined): { value?: number | "default"; invalid?: true } {
	const t = text.trim();
	if (t === "") return own === undefined ? {} : { value: "default" };
	const n = Number(t);
	if (!/^\d+(\.\d+)?$/.test(t) || !(n >= 0 && n <= MOST[key])) return { invalid: true };
	return n === own ? {} : { value: n };
}

/** The folders swept by age as the page writes them: "audio: 2, exports: 14". */
export const foldersText = (folders: Record<string, number>): string => Object.entries(folders).map(([name, days]) => `${name}: ${days}`).join(", ");

/** What was typed as folders and days, or undefined when a part of it is neither. */
export function readFolders(text: string): Record<string, number> | undefined {
	const out: Record<string, number> = {};
	for (const part of text.split(",").map((p) => p.trim()).filter(Boolean)) {
		const m = /^(.+?)\s*[:=]\s*(\d+(?:\.\d+)?)$/.exec(part);
		const name = m?.[1].trim().replace(/^\/+|\/+$/g, "");
		if (!m || !name || !(Number(m[2]) > 0) || name.split("/").some((p) => p === "." || p === ".." || p === "")) return undefined;
		out[name] = Number(m[2]);
	}
	return out;
}

/** What typed folders mean as a change: the whole new list, or nothing when it is the list as it was. */
export function foldersChange(text: string, own: Record<string, number>): { value?: Record<string, number>; invalid?: true } {
	const read = readFolders(text);
	if (!read) return { invalid: true };
	const same = Object.keys(read).length === Object.keys(own).length && Object.entries(read).every(([name, days]) => own[name] === days);
	return same ? {} : { value: read };
}

/** What typed protected paths mean as a change: the whole new list, or nothing when it is the list as it was. */
export function protectChange(text: string, own: string[]): { value?: string[]; invalid?: true } {
	const list = text.split(",").map((p) => p.trim().replace(/^\/+|\/+$/g, "")).filter(Boolean);
	if (list.some((p) => p.split("/").some((x) => x === "." || x === ".." || x === ""))) return { invalid: true };
	const unique = [...new Set(list)];
	return unique.length === own.length && unique.every((p, i) => p === own[i]) ? {} : { value: unique };
}

/** "3.2 GB", "410 MB", "12 KB": a size for a person to read. Nothing under a kilobyte is told apart. */
export function sizeText(bytes: number): string {
	if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
	if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
	if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
	return bytes > 0 ? "under 1 KB" : "empty";
}
