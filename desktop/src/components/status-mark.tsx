import { CircleXIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Pulse } from "@/components/pulse";

/** What a conversation, a group or an agent calls for (`standing` in model.ts). */
export type Standing = "waits" | "working" | "failed" | "unread";

/** How much each calls for: the owner waited for first, then work under way, a run that failed, something new. */
export const STANDING_WEIGHT: Record<Standing, number> = { waits: 4, working: 3, failed: 2, unread: 1 };

/** A few words for each, after an agent's name: "scout working". */
export const STANDING_WORD: Record<Standing, string> = { waits: "needs you", working: "working", failed: "failed", unread: "new answer" };

/**
 * What a side-bar line calls for, as every line draws it: a red `!` where the owner is waited for, the pulse where an
 * agent works, a red cross where its last run failed, a dot where there is something new. Nothing when it calls for nothing.
 */
export function StatusMark({ standing }: { standing?: Standing }) {
	if (standing === "waits") return <Badge variant="destructive" data-standing="waits" className="size-4 p-0">!</Badge>;
	if (standing === "working") return <Pulse data-standing="working" />;
	if (standing === "failed") return <CircleXIcon data-standing="failed" aria-label="failed" className="size-4 shrink-0 text-destructive" />;
	if (standing === "unread") return <Badge data-standing="unread" className="size-2 p-0" />;
	return null;
}
