import type { ComponentProps } from "react";
import { XIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Pulse } from "@/components/pulse";
import { cn } from "@/lib/utils";

/** What a conversation, a group or an agent calls for (`standing` in model.ts). */
export type Standing = "waits" | "working" | "failed" | "unread";

/** How much each calls for: the owner waited for first, then work under way, a run that failed, something new. */
export const STANDING_WEIGHT: Record<Standing, number> = { waits: 4, working: 3, failed: 2, unread: 1 };

/** A few words for each, after an agent's name: "scout working". */
export const STANDING_WORD: Record<Standing, string> = { waits: "needs you", working: "working", failed: "failed", unread: "new answer" };

/**
 * What a side-bar line or a tab calls for, as every one draws it: one round mark in the same square box for every
 * state, centred, so that marks line up in any column. Where the owner is needed, a red disc: `!` where they are
 * waited for, a cross where the last run failed. Where an agent works, the pulse; where something is new, a dot.
 * Nothing when it calls for nothing.
 */
export function StatusMark({ standing, className, ...props }: { standing?: Standing } & ComponentProps<"span">) {
	if (!standing) return null;
	return (
		<span data-slot="status-mark" data-standing={standing} className={cn("grid size-4 shrink-0 place-items-center", className)} {...props}>
			{standing === "waits" ? <Badge variant="destructive" aria-label={STANDING_WORD.waits} className="size-4 p-0">!</Badge>
				: standing === "failed" ? <Badge variant="destructive" aria-label={STANDING_WORD.failed} className="size-4 p-0"><XIcon /></Badge>
				: standing === "working" ? <Pulse label={STANDING_WORD.working} />
				: <Badge aria-label={STANDING_WORD.unread} className="size-2 p-0" />}
		</span>
	);
}
