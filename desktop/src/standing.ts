/** What a conversation, a group or an agent calls for (`standing` in model.ts); `StatusMark` draws it. */
export type Standing = "waits" | "working" | "failed" | "unread";

/** How much each calls for: the owner waited for first, then work under way, a run that failed, something new. */
export const STANDING_WEIGHT: Record<Standing, number> = { waits: 4, working: 3, failed: 2, unread: 1 };

/** A few words for each, after an agent's name: "scout working". */
export const STANDING_WORD: Record<Standing, string> = { waits: "needs you", working: "working", failed: "failed", unread: "new answer" };

/**
 * Agents as the side bar's menus of agents list them (the + menu's choice of an agent): `activity`, those that need the owner then those at work, for a
 * jump straight to them; `rest`, the others, those that call for the most first (a failed run, then a new answer), each
 * part otherwise in the order given. No agent is in both.
 */
export function byActivity<T extends { id: string }>(agents: T[], standing?: (id: string) => Standing | undefined): { activity: T[]; rest: T[] } {
	const weighed = agents.map((a, i) => ({ a, i, s: standing?.(a.id) })).sort((x, y) => (y.s ? STANDING_WEIGHT[y.s] : 0) - (x.s ? STANDING_WEIGHT[x.s] : 0) || x.i - y.i);
	const busy = (s: Standing | undefined) => s === "waits" || s === "working";
	return { activity: weighed.filter((x) => busy(x.s)).map((x) => x.a), rest: weighed.filter((x) => !busy(x.s)).map((x) => x.a) };
}
