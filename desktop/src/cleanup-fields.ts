// What the Cleanup part of an agent's page and the Storage page say and read: the fields an agent has
// of its own, what a typed text means as a change, and sizes in words. No React and no store: the page
// draws with it and `test/cleanup-fields.test.ts` checks it.
import type { AgentDetail, Tidy } from "./api.ts";

export type CleanupKey = "conversationDays" | "runDays" | "scratchDays" | "cacheMb" | "trashDays" | "idleDays" | "receivedDays";

/** How a workspace is tidied, as the page offers it. */
export const TIDY: Array<{ value: Tidy; label: string; about: string }> = [
	{ value: "auto", label: "Automatic", about: "Nobody is asked. A file goes only when the agent itself said it no longer needs it and nothing has written or used it for a while. It waits in the trash first." },
	{ value: "ask", label: "Ask me", about: "You see each list of files and confirm it. With nobody there to answer, nothing is removed." },
	{ value: "off", label: "Off", about: "Nothing is taken out of this agent's workspace." },
];

/** An agent's own numbers, in the order the page lists them. `zero` says what 0 means. */
export const CLEANUP_FIELDS: Array<{ key: CleanupKey; label: string; about: string; zero: string }> = [
	{ key: "conversationDays", label: "Keep unused conversations (days)", about: "A conversation nobody has written in for this long is removed. The main conversation, and one that is pinned, in a group, open in a tab, subscribed or scheduled, always stays.", zero: "never removed" },
	{ key: "runDays", label: "Keep sub-agent records (days)", about: "How long you can look at what a sub-agent did step by step after it ended. Its answer stays in the conversation.", zero: "kept as long as the conversation" },
	{ key: "scratchDays", label: "Keep temp files (days)", about: "A file in the agent's temp folder is deleted this long after it was last written.", zero: "never deleted" },
	{ key: "cacheMb", label: "Largest caches (MB)", about: "What npm, pip and other programs downloaded and can download again. Above this size the oldest caches are deleted.", zero: "no limit" },
	{ key: "idleDays", label: "Tidy files unused for (days)", about: "With automatic tidying, a file goes only when nothing has written or used it for this long.", zero: "no waiting" },
	{ key: "trashDays", label: "Keep tidied files (days)", about: "Files tidied out of this agent's workspace wait in its trash this long before they are deleted for good.", zero: "deleted at once" },
	{ key: "receivedDays", label: "Keep received files (days)", about: "A file one of this agent's event sources received, such as a mail attachment or a picture sent on Telegram, is deleted after this long.", zero: "never deleted" },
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

/** "3.2 GB", "410 MB", "12 KB": a size for a person to read. Nothing under a kilobyte is told apart. */
export function sizeText(bytes: number): string {
	if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
	if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
	if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
	return bytes > 0 ? "under 1 KB" : "empty";
}
