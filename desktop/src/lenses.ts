import type { Conversation, GroupList, Route, Schedule, SourceInfo } from "./api.ts";
import { DEFAULT_LENS, isLens, LENSES, type Lens } from "../electron/window-layout.ts";

export { DEFAULT_LENS, isLens, LENSES, type Lens };

export const LENS_LABEL: Record<Lens, string> = {
	all: "Conversations",
	projects: "Projects",
	automations: "Automations",
};

export const LENS_ABOUT: Record<Lens, string> = {
	all: "Every agent's conversations, or those of the agents you pick, by group, time or agent",
	projects: "Conversations by folder, with each repository's worktrees",
	automations: "Sources, schedules and routes, and the conversations they wake",
};

export const projectKey = (folder: string) => `project:${folder}`;

export const worktreeKey = (path: string) => `worktree:${path}`;

export interface Entry {
	agent: string;
	c: Conversation;
}

export const entryKey = (e: Entry) => `${e.agent}:${e.c.session}`;

const DAY_MS = 86_400_000;

const newestFirst = (x: Entry, y: Entry) => y.c.last - x.c.last;

const newest = (entries: Entry[]) => Math.max(0, ...entries.map((e) => e.c.last));

export type Day = "today" | "yesterday" | "week" | "earlier";

export const DAYS: readonly Day[] = ["today", "yesterday", "week", "earlier"];

export const DAY_LABEL: Record<Day, string> = {
	today: "Today",
	yesterday: "Yesterday",
	week: "This week",
	earlier: "Earlier",
};

export function dayOf(ts: number, now: number): Day {
	const midnight = new Date(now);
	midnight.setHours(0, 0, 0, 0);
	const start = midnight.getTime();
	if (ts >= start) return "today";
	if (ts >= start - DAY_MS) return "yesterday";
	if (ts >= start - 6 * DAY_MS) return "week";
	return "earlier";
}

export interface Timeline {
	pinned: Entry[];
	days: Array<{ day: Day; entries: Entry[] }>;
}

export function timeline(entries: Entry[], now: number): Timeline {
	const sorted = [...entries].sort(newestFirst);
	const loose = sorted.filter((e) => !e.c.pinned);
	return {
		pinned: sorted.filter((e) => e.c.pinned),
		days: DAYS.map((day) => ({ day, entries: loose.filter((e) => dayOf(e.c.last, now) === day) })).filter((d) => d.entries.length > 0),
	};
}

/**
 * How a lens's list is cut into sections. `agent`: a section for each agent, headed by its avatar and id (none when one
 * agent is listed), and in it what the lens draws for that agent: in Conversations its conversations as the owner grouped
 * them (its main conversation, its groups folded or open, the others), in Projects its projects. `time`: Pinned, then
 * Today, Yesterday, This week, Earlier. `none`: one list, the newest first, with no section and nothing put on top.
 * `folder`: Projects as it always was, by folder, a repository's worktrees under it. `kind`: Automations as it always
 * was, Sources, Schedules, Routes.
 */
export type GroupBy = "agent" | "time" | "none" | "folder" | "kind";

export const GROUP_LABEL: Record<GroupBy, string> = { agent: "Agent", time: "Time", none: "None", folder: "Folder", kind: "Kind" };

/**
 * Every way each lens can be grouped, as its menu lists them with several agents. Projects has no `none`: a list of its
 * conversations without folders is Conversations by None.
 */
export const GROUPINGS = { all: ["agent", "time", "none"], projects: ["folder", "agent"], automations: ["kind", "agent", "none"] } as const satisfies Partial<Record<Lens, readonly GroupBy[]>>;

/** The lenses whose list can be grouped in more than one way. */
export type GroupedLens = keyof typeof GROUPINGS;

export const isGroupedLens = (lens: Lens): lens is GroupedLens => lens in GROUPINGS;

/**
 * The ways a lens's menu offers for a scope (the agents picked; none is every agent). With one agent, Projects and
 * Automations offer no Agent: it would draw the same list as Folder or Kind. Conversations keeps it, since it is what shows that agent's own groups
 * (`groupLabel` then calls it Groups).
 */
export function groupings(lens: GroupedLens, scope: readonly string[]): GroupBy[] {
	const all: readonly GroupBy[] = GROUPINGS[lens];
	return lens !== "all" && scope.length === 1 ? all.filter((by) => by !== "agent") : [...all];
}

/** What a way is called in a lens's menu for a scope: Agent is Groups in Conversations with one agent, the same way underneath. */
export const groupLabel = (lens: GroupedLens, by: GroupBy, scope: readonly string[]): string => (lens === "all" && by === "agent" && scope.length === 1 ? "Groups" : GROUP_LABEL[by]);

/**
 * How a lens is grouped until the owner picks a way. Conversations: by agent (that agent's own groups) when it lists one
 * agent's conversations, by time when it lists several agents' or every agent's. Projects: by folder. Automations: by kind.
 */
export const defaultGroupBy = (lens: GroupedLens, scope: readonly string[]): GroupBy => (lens === "projects" ? "folder" : lens === "automations" ? "kind" : scope.length === 1 ? "agent" : "time");

/**
 * How a lens is drawn: the way the owner picked while its menu offers it for the scope, else the default. A pick the
 * scope does not offer is kept, not dropped, so that widening the scope brings it back.
 */
export const groupByIn = (lens: GroupedLens, picked: GroupBy | undefined, scope: readonly string[]): GroupBy => (picked && groupings(lens, scope).includes(picked) ? picked : defaultGroupBy(lens, scope));

/** One section of a lens's list. Without a label it is the whole list. `agent`: the agent the section is for. */
export interface Section {
	name: string;
	label?: string;
	agent?: string;
	entries: Entry[];
}

/** The agents in the order their sections come: the order given (a lens's scope), then the main agent, then by name. */
export function agentOrder(ids: string[], order: readonly string[] = []): string[] {
	const present = new Set(ids);
	const rest = [...present].filter((id) => !order.includes(id)).sort((x, y) => Number(y === "main") - Number(x === "main") || x.localeCompare(y));
	return [...order.filter((id) => present.has(id)), ...rest];
}

/**
 * A lens's entries cut into sections, the newest first in each. A section with nothing in it is left out. By `agent`
 * the side bar draws each agent's own groups inside its section (`agentGroups`), from these sections' agents.
 */
export function sections(entries: Entry[], by: GroupBy, now: number, order: readonly string[] = []): Section[] {
	const sorted = [...entries].sort(newestFirst);
	if (by === "none") return sorted.length ? [{ name: "all", entries: sorted }] : [];
	if (by === "agent") return agentOrder(sorted.map((e) => e.agent), order).map((agent) => ({ name: `agent:${agent}`, label: agent, agent, entries: sorted.filter((e) => e.agent === agent) }));
	const { pinned, days } = timeline(sorted, now);
	return [...(pinned.length ? [{ name: "pinned", label: "Pinned", entries: pinned }] : []), ...days.map(({ day, entries: rows }) => ({ name: day, label: DAY_LABEL[day], entries: rows }))];
}

/** A conversation and how far it stands in: a branch one step under the one it was made from. */
export interface Threaded {
	c: Conversation;
	depth: number;
}

/** The conversations in their order, with each branch right under the one it was made from, newest first. */
export function threaded(rows: Conversation[]): Threaded[] {
	const names = new Set(rows.map((c) => c.session));
	const kids = new Map<string, Conversation[]>();
	for (const c of rows) if (c.branch && names.has(c.branch.from) && c.branch.from !== c.session) kids.set(c.branch.from, [...(kids.get(c.branch.from) ?? []), c]);
	const out: Threaded[] = [];
	const seen = new Set<string>();
	const put = (c: Conversation, depth: number) => {
		if (seen.has(c.session)) return;
		seen.add(c.session);
		out.push({ c, depth });
		for (const k of [...(kids.get(c.session) ?? [])].sort((x, y) => y.last - x.last)) put(k, depth + 1);
	};
	for (const c of rows) if (!(c.branch && names.has(c.branch.from))) put(c, 0);
	for (const c of rows) put(c, 0);
	return out;
}

/**
 * One agent's conversations as the owner grouped them: `head`, its main conversation with its branches, at the top;
 * `groups`, each group with its conversations, the group used last first (by name when the agent sorts by name);
 * `rest`, the conversations in no group. In each, the main conversation first, then what is pinned, then the newest
 * (or by title), each with its branches under it. A conversation that comes from the main one stays with it, in no
 * group. A group with no conversation is kept: the owner made it. `titleOf`: what sorting by name reads.
 */
export function agentGroups(rows: Conversation[], grouping: GroupList, titleOf: (session: string) => string): { head: Threaded[]; groups: Array<{ name: string; rows: Conversation[] }>; rest: Threaded[] } {
	const names = grouping.groups.map((g) => g.name);
	const from = new Map(rows.map((c) => [c.session, c.branch?.from]));
	const ownThread = (session: string) => {
		const seen = new Set<string>();
		for (let at: string | undefined = session; at !== undefined && !seen.has(at); at = from.get(at)) {
			if (at === "main") return true;
			seen.add(at);
		}
		return false;
	};
	const groupOf = (c: Conversation) => (!ownThread(c.session) && c.group && names.includes(c.group) ? c.group : undefined);
	const byName = grouping.order === "name";
	const sort = (cs: Conversation[]) => [...cs].sort((x, y) => Number(y.session === "main") - Number(x.session === "main") || Number(y.pinned) - Number(x.pinned) || (byName ? titleOf(x.session).localeCompare(titleOf(y.session)) : y.last - x.last));
	const lastIn = (n: string) => Math.max(-1, ...rows.filter((c) => groupOf(c) === n).map((c) => c.last));
	const order = byName ? [...names].sort((x, y) => x.localeCompare(y)) : [...names].sort((x, y) => lastIn(y) - lastIn(x));
	const loose = threaded(sort(rows.filter((c) => !groupOf(c))));
	const next = loose.findIndex((r, i) => i > 0 && r.depth === 0);
	const own = loose[0]?.c.session !== "main" ? 0 : next < 0 ? loose.length : next;
	return { head: loose.slice(0, own), groups: order.map((name) => ({ name, rows: sort(rows.filter((c) => groupOf(c) === name)) })), rest: loose.slice(own) };
}

/** A source, a schedule or a route as the Automations lens sorts it: whose it is, `all` for every agent. */
export interface Automation {
	kind: "source" | "schedule" | "route";
	name: string;
	agents: string[] | "all";
}

/** The agents a source is for: those subscribed (by the agent's id, whatever the conversation), every agent where "all agents" is, or none subscribed, its own agent, else every agent. */
export function sourceAgents(x: Pick<SourceInfo, "scope" | "subscribers">): string[] | "all" {
	if (x.subscribers.includes("all agents")) return "all";
	const ids = [...new Set(x.subscribers.map((who) => who.split(/[/ ]/)[0]))];
	return ids.length ? ids : x.scope === "global" ? "all" : [x.scope];
}

/** The agents a schedule is for: its agent, or every agent for one of all agents'. */
export const scheduleAgents = (x: Pick<Schedule, "scope">): string[] | "all" => (x.scope === "global" ? "all" : [x.scope]);

/** Whose a route is: the agent it is of (its own), else the main agent's, who administers the routes. */
export const routeAgents = (r: Pick<Route, "of">, main: string): string[] => [r.of ?? main];

/** Whether an automation is in a scope (the agents picked; none is every agent): one for every agent always is. */
export const inScope = (x: Pick<Automation, "agents">, scope: readonly string[]): boolean => !scope.length || x.agents === "all" || x.agents.some((id) => scope.includes(id));

/** The sections of the Automations lens, in its order. */
const KINDS = [
	{ kind: "source", name: "sources", label: "Sources" },
	{ kind: "schedule", name: "schedules", label: "Schedules" },
	{ kind: "route", name: "routes", label: "Routes" },
] as const;

/**
 * The Automations lens's items cut into sections. By `kind`: Sources, Schedules, Routes. By `agent`: first All
 * agents (`every`) for what is every agent's, then one for each agent in the order of the other lenses (main first,
 * then by name), an item under each agent it is for, so that a source several agents subscribe to is under each. By
 * `none`: one list, sources, schedules, routes. A section with nothing in it is left out; the order inside each is the
 * order given. `scope`: the agents picked, whose sections alone are drawn, in their order (none is every agent).
 */
export function automationSections<T extends Automation>(items: T[], by: GroupBy, scope: readonly string[] = []): Array<{ name: string; label?: string; agent?: string; every?: boolean; items: T[] }> {
	const byKind = KINDS.map((k) => ({ name: k.name, label: k.label, items: items.filter((x) => x.kind === k.kind) }));
	if (by === "none") return items.length ? [{ name: "all", items: byKind.flatMap((k) => k.items) }] : [];
	if (by !== "agent") return byKind.filter((k) => k.items.length);
	const flat = byKind.flatMap((k) => k.items);
	const every = flat.filter((x) => x.agents === "all");
	const ids = agentOrder(flat.flatMap((x) => (x.agents === "all" ? [] : x.agents)).filter((id) => !scope.length || scope.includes(id)), scope);
	return [
		...(every.length ? [{ name: "every", label: "All agents", every: true, items: every }] : []),
		...ids.map((agent) => ({ name: `agent:${agent}`, label: agent, agent, items: flat.filter((x) => x.agents !== "all" && x.agents.includes(agent)) })),
	];
}

export interface WorktreeGroup {
	path: string;
	branch: string;
	base: string;
	repo: string;
	entries: Entry[];
	last: number;
}

export function worktreeGroups(entries: Entry[]): WorktreeGroup[] {
	const byPath = new Map<string, WorktreeGroup>();
	for (const e of entries) {
		const w = e.c.worktree;
		if (!w) continue;
		const group = byPath.get(w.path) ?? { path: w.path, branch: w.branch, base: w.base, repo: w.repo, entries: [], last: 0 };
		group.entries.push(e);
		byPath.set(w.path, group);
	}
	return [...byPath.values()]
		.map((g) => ({ ...g, entries: [...g.entries].sort(newestFirst), last: newest(g.entries) }))
		.sort((x, y) => y.last - x.last);
}

export interface Project {
	folder: string;
	entries: Entry[];
	worktrees: WorktreeGroup[];
	count: number;
	last: number;
}

export function projects(entries: Entry[]): Project[] {
	const folderOf = (e: Entry) => e.c.worktree?.repo ?? e.c.folder;
	const folders = [...new Set(entries.flatMap((e) => folderOf(e) ?? []))];
	return folders
		.map((folder) => {
			const members = entries.filter((e) => folderOf(e) === folder);
			return {
				folder,
				entries: members.filter((e) => !e.c.worktree).sort(newestFirst),
				worktrees: worktreeGroups(members),
				count: members.length,
				last: newest(members),
			};
		})
		.sort((x, y) => y.last - x.last);
}

export interface Target {
	agent: string;
	session: string;
}

export function woken(targets: Target[], entries: Entry[]): Entry[] {
	const keys = new Set(targets.map((t) => `${t.agent}:${t.session}`));
	return entries.filter((e) => keys.has(entryKey(e)) && e.c.tasks > 0).sort(newestFirst);
}
