import { Badge } from "@/components/ui/badge";
import { cn } from "cn";
import type { GitBrief } from "../api.ts";
import { count, plural } from "../text.ts";

/** Whether a worktree row has inline git status worth showing beside its title. */
export function hasGitCounts(git: GitBrief | undefined): boolean {
	return Boolean(git && !git.gone && (git.merged || git.ahead > 0 || git.behind > 0 || git.dirty > 0 || (git.added ?? 0) > 0 || (git.removed ?? 0) > 0));
}

/** Plain-language summary of git state for a folder's or worktree's tooltip. */
export function gitTitle(git: GitBrief, kind: "folder" | "worktree"): string {
	if (git.gone) return "worktree folder missing";
	const parts: string[] = [];
	if (kind === "folder" && git.branch) parts.push(`branch ${git.branch}`);
	if (kind === "worktree" && git.merged && !git.dirty) {
		parts.push(git.base ? `merged into ${git.base}` : "merged");
		return parts.join(" · ");
	}
	const cmp = git.base ? (kind === "worktree" ? ` vs ${git.base}` : ` of ${git.base}`) : "";
	if (git.ahead > 0 && git.behind > 0) parts.push(`${git.ahead} ahead, ${git.behind} behind${cmp}`);
	else if (git.ahead > 0) parts.push(`${git.ahead} ahead${cmp}`);
	else if (git.behind > 0) parts.push(`${git.behind} behind${cmp}`);
	if (git.dirty > 0) {
		const diff = [git.added ? `+${git.added}` : "", git.removed ? `−${git.removed}` : ""].filter(Boolean).join(" ");
		parts.push(diff ? `${plural(git.dirty, "uncommitted change")} (${diff})` : plural(git.dirty, "uncommitted change"));
	}
	return parts.join(" · ");
}

/** Compact single-line git counters (ahead/behind, uncommitted +added/−removed or dirty fallback, or merged) for a folder header or worktree row. */
export function GitCounts({ git, className }: { git: GitBrief; className?: string }) {
	if (git.gone) return null;
	if (git.merged && !git.dirty) {
		return (
			<Badge variant="secondary" data-slot="row-git" className={className}>
				<span className="text-add">merged</span>
			</Badge>
		);
	}
	const added = git.added ?? 0;
	const removed = git.removed ?? 0;
	const hasDiff = added > 0 || removed > 0;
	if (!git.ahead && !git.behind && !git.dirty && !hasDiff) return null;
	return (
		<span data-slot="row-git" className={cn("inline-flex shrink-0 items-center gap-1 font-mono text-xs tabular-nums", className)}>
			{git.ahead > 0 ? <span className="text-add">↑{git.ahead}</span> : null}
			{git.behind > 0 ? <span className="text-warn">↓{git.behind}</span> : null}
			{hasDiff ? (
				<>
					{added > 0 ? <span className="text-add">+{count(added)}</span> : null}
					{removed > 0 ? <span className="text-del">−{count(removed)}</span> : null}
				</>
			) : git.dirty > 0 ? (
				<span className="inline-flex items-center gap-1 text-warn" aria-label={plural(git.dirty, "uncommitted change")}>
					<span className="size-1.5 rounded-full bg-warn" />
					{git.ahead === 0 && git.behind === 0 ? <span>{git.dirty}</span> : null}
				</span>
			) : null}
		</span>
	);
}
