import { AlertDialog as AlertDialogPrimitive } from "@base-ui/react/alert-dialog";
import { Listbox, ListboxItem } from "@ui-sdk/react/listbox";
import { ChevronRightIcon, FolderIcon, GitBranchIcon, MessageSquareIcon, StarIcon, Trash2Icon } from "lucide-react";
import { type ComponentProps, type CSSProperties, type DragEvent, type MouseEvent, type ReactNode, type RefObject, useRef, useState } from "react";
import { useResizeObserver } from "usehooks-ts";
import { AvatarBadge } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { cn } from "cn";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { DropdownMenuGroup, DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from "@/components/ui/dropdown-menu";
import { SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarMenu, SidebarMenuAction, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem, useSidebar } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AgentAvatar } from "@/components/agent-avatar";
import { AgentScopePicker, EveryAgentAvatar } from "@/components/agent-switcher";
import { HoverTooltip } from "@/components/hover-tooltip";
import { FilterMenu } from "@/components/lens-bar";
import { contextMenu } from "@/components/page-menu";
import { StatusMark } from "@/components/status-mark";
import type { Conversation as Conv } from "../api.ts";
import { bridge } from "../bridge.ts";
import { type Entry, entryKey, type Lens, type Section } from "../lenses.ts";
import { byActivity } from "../standing.ts";
import { LISTBOX, onPick } from "../lists.tsx";
import { ROW_FILTERS, type RowFilter, type ScopedLens, store } from "../model.ts";
import { type Standing, STANDING_WORD } from "../standing.ts";
import { ago, shortAgo, until } from "../text.ts";

/** How far a conversation's row stands in: a branch one step under the one it was made from, four steps at most. */
export const INDENT = ["pl-2", "pl-8", "pl-14", "pl-20", "pl-26"];

/** Hides a row's trailing badge when its hover/focus action button takes that space. */
export const UNDER_ACTIONS = "group-hover/menu-item:hidden group-focus-within/menu-item:hidden max-md:hidden";

/** The conversation being dragged in the side bar. One window, one drag: nothing of it rides on the event, which other pages could read. */
let dragging: { agent: string; session: string; group?: string } | undefined;

/**
 * A place in the side bar that a conversation of the agent's is dropped on: a group, or with null the
 * conversations in no group. Shown as a target while one is held over it.
 */
export function useDrop(agent: string, group: string | null) {
	const [over, setOver] = useState(false);
	const fits = () => dragging?.agent === agent && (dragging.group ?? null) !== group;
	return {
		"data-drop": over ? "" : undefined,
		onDragOver: (e: DragEvent) => {
			if (!fits()) return;
			e.preventDefault();
			e.stopPropagation();
			e.dataTransfer.dropEffect = "move";
			setOver(true);
		},
		onDragLeave: (e: DragEvent) => {
			if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
		},
		onDrop: (e: DragEvent) => {
			setOver(false);
			if (!fits()) return;
			e.preventDefault();
			e.stopPropagation();
			const held = dragging!;
			dragging = undefined;
			void store.moveToGroup(agent, held.session, group);
		},
	};
}

/** What a conversation's right click offers. */
function conversationItems(c: Conv, movable: boolean) {
	const main = c.session === "main";
	return [
		{ id: "open", label: "Open" },
		...(typeof bridge.newWindow === "function" ? [{ id: "open-in-new-window", label: "Open in New Window" }] : []),
		...(c.tasks ? [{ id: "branch", label: "Branch" }] : []),
		...(c.tasks && c.folder ? [{ id: "branch-worktree", label: "Branch into a Worktree" }] : []),
		...(c.worktree ? [{ id: "worktree", label: "Worktree…" }] : []),
		...(main ? [] : [{ id: "pin", label: c.pinned ? "Unpin" : "Pin" }, { id: "rename", label: "Rename…" }]),
		...(movable ? [{ id: "move", label: "Move to Group…" }] : []),
		{ id: "sep", label: "", separator: true },
		main ? { id: "reset", label: "Start over…" } : { id: "remove", label: "Remove…" },
	];
}

/** Does what was picked from a conversation's menu. */
async function conversationPicked(agent: string, c: Conv, picked: string | undefined | null): Promise<void> {
	const s = store;
	if (picked === "open") await s.openTab(agent, c.session);
	if (picked === "open-in-new-window") await s.openConversationInNewWindow(agent, c.session);
	if (picked === "move") await s.askMoveToGroup(agent, c.session, c.group);
	if (picked === "branch" || picked === "branch-worktree") await s.branch(agent, c.session, undefined, picked === "branch-worktree");
	if (picked === "worktree") {
		await s.openTab(agent, c.session);
		if (s.active?.kind === "chat") await s.worktreeMenu(s.active);
	}
	if (picked === "pin") await s.pin({ agent, session: c.session }, !c.pinned);
	if (picked === "rename") {
		const to = await s.pick({ title: `Rename ${c.session}`, items: [], free: true, placeholder: "New name" });
		if (to?.trim()) await s.rename(agent, c.session, to.trim());
	}
	if (picked === "remove") {
		const sure = await s.pick({ title: `Remove the conversation ${c.session} with ${agent}?`, items: [{ value: "yes", label: "Remove permanently", about: "This deletes the messages, the permissions you gave the agent here, the conversation's subscriptions, and anything set up only for this conversation.", tone: "bad" }, { value: "no", label: "Cancel" }] });
		if (sure === "yes") await s.removeConversation(agent, c.session);
	}
	if (picked === "reset") {
		await s.openTab(agent, c.session);
		if (s.active) await s.reset(s.active);
	}
}

/** A title that is not known yet (what was said is not loaded): a bar of a title's size in its place. */
export function Title({ agent, session }: { agent: string; session: string }) {
	const s = store;
	return s.titleKnown(agent, session) ? <>{s.titleOf(agent, session)}</> : <Skeleton data-slot="title-skeleton" className="inline-block h-3 w-24 align-middle" />;
}

/**
 * A side-bar row's shape while it loads: an icon and a label, as the stock menu skeleton draws them, but with a set
 * width (the stock one picks it at random, which a visual snapshot would see change at every run).
 */
export function RowSkeleton({ width, className }: { width: string; className?: string }) {
	return (
		<div data-slot="row-skeleton" className={cn("flex h-8 items-center gap-2 rounded-md px-2", className)}>
			<Skeleton className="size-4 rounded-md" />
			<Skeleton className="h-4 max-w-(--skeleton-width) flex-1" style={{ "--skeleton-width": width } as CSSProperties} />
		</div>
	);
}

export function ConversationsSkeleton() {
	return (
		<SidebarMenu data-slot="agent-conversations-skeleton">
			<ConversationRow skeleton />
			<ConversationRow skeleton depth={1} />
			<ConversationRow skeleton />
		</SidebarMenu>
	);
}

export type ConversationRowProps =
	| { skeleton?: false; agent: string; c: Conv; depth?: number; inset?: number; across?: boolean; showAgent?: boolean; grouped?: boolean }
	| { skeleton: true; agent?: string; c?: Conv; depth?: number; inset?: number; across?: boolean; showAgent?: boolean; grouped?: boolean };

/**
 * A conversation's row in the side bar; with `skeleton`, a row of its shape while the conversations load. `inset` is the
 * steps in of a group's rows. `across`: the row is in a list of several agents' conversations, so its option names the
 * agent too. `showAgent`: a small avatar at the end says whose it is, where the list does not. `grouped`: the row is
 * among its agent's own groups (the Conversations lens by Agent), where it leads with a folder when it works in one and
 * is dragged into another group.
 */
export function ConversationRow(props: ConversationRowProps) {
	if (props.skeleton) return <SidebarMenuItem role="none"><RowSkeleton width={(props.depth ?? 0) % 2 ? "60%" : "75%"} className={INDENT[Math.min((props.depth ?? 0) + (props.inset ?? 0), INDENT.length - 1)]} /></SidebarMenuItem>;
	return <Row {...props} />;
}

/**
 * What leads a conversation's row: how it stands, else a star (the main one, or pinned), a branch (a branch or in a
 * worktree), a folder (it works in one) or a message. `grouped`: false in a list that is already about folders or lists
 * several agents' conversations by time (Conversations by Time or None, Projects, Automations), where a conversation
 * stays a message.
 */
function RowIcon({ c, standing, depth, grouped }: { c: Conv; standing: Standing | undefined; depth: number; grouped: boolean }) {
	if (standing) return <StatusMark standing={standing} />;
	if (c.session === "main" || c.pinned) return <StarIcon className="text-faint" />;
	if (depth || c.worktree) return <GitBranchIcon className="text-faint" />;
	if (grouped && c.folder) return <FolderIcon className="text-faint" />;
	return <MessageSquareIcon className="text-faint" />;
}

function Row({ agent, c, depth = 0, inset = 0, across = false, showAgent = false, grouped = false }: { agent: string; c: Conv; depth?: number; inset?: number; across?: boolean; showAgent?: boolean; grouped?: boolean }) {
	const s = store;
	// A conversation is moved with its branches: a branch shown under its original is not moved by itself. The agent's
	// own conversation stays at the top of the list, in no group. It is dragged only among its agent's groups, where it
	// lands on one; elsewhere "Move to Group…" moves it.
	const movable = depth === 0 && c.session !== "main" && !c.session.endsWith("~u");
	const draggable = movable && grouped;
	const tab = s.tabs.find((t) => t.kind === "chat" && t.agent === agent && t.session === c.session);
	const main = c.session === "main";
	const { setOpenMobile } = useSidebar();
	const menu = async () => conversationPicked(agent, c, await contextMenu(conversationItems(c, movable)));
	const kept = main ? "the agent's main conversation, always kept" : c.pinned ? "pinned" : c.group ? `kept in the group ${c.group}` : c.open ? "open in a tab" : c.expires ? `removed ${until(c.expires)}` : "kept";
	const standing = s.standing(agent, [c.session]);
	const on = Boolean(tab && tab === s.active);
	return (
		// The row is the stock menu button drawn as the list's option, so the list keeps its one tab stop and its arrows.
		<SidebarMenuItem
			role="none"
			data-agent={agent}
			data-session={c.session}
			data-branch-of={c.branch?.from}
			data-worktree={c.worktree?.branch}
			className="[-webkit-app-region:no-drag]"
			onContextMenu={(e) => (e.preventDefault(), void menu())}
			draggable={draggable}
			onDragStart={draggable ? (e) => ((dragging = { agent, session: c.session, group: c.group }), (e.dataTransfer.effectAllowed = "move"), e.dataTransfer.setData("text/plain", s.titleOf(agent, c.session))) : undefined}
			onDragEnd={() => (dragging = undefined)}
		>
			<SidebarMenuButton isActive={on} data-agent={agent} data-session={c.session} data-pinned={c.pinned || undefined} onClick={() => setOpenMobile(false)} className={cn(INDENT[Math.min(depth + inset, INDENT.length - 1)], showAgent ? "pr-22 group-has-data-[sidebar=menu-action]/menu-item:pr-22" : c.tasks && "pr-16 group-has-data-[sidebar=menu-action]/menu-item:pr-16")} render={<ListboxItem value={across ? `${agent}:${c.session}` : c.session} label={s.titleOf(agent, c.session)} title={`${agent} · ${c.session} · ${kept}${c.branch ? ` · a branch of ${c.branch.from}` : ""}${c.worktree ? ` · in the worktree ${c.worktree.branch} of ${c.worktree.repo}` : c.folder ? ` · works in ${c.folder}` : ""}`} />}>
				<span className="grid size-4 flex-none place-items-center"><RowIcon c={c} standing={standing} depth={depth} grouped={grouped} /></span>
				<span className="min-w-0 flex-1 truncate"><Title agent={agent} session={c.session} /></span>
			</SidebarMenuButton>
			{/*
			  What ends the row, drawn over the button, which keeps the room for it (stock pr-8 fits an action alone; the same
			  selector as stock, so it takes the place of its pr-8): with `showAgent` whose it is, then its time, in a slot of
			  the width of "55 min" that is kept where there is no time, so that the avatars of a list stand in one column. The
			  remove button takes the time's place where the pointer or the keyboard is, as the time hides and the avatar stays.
			*/}
			{showAgent || c.tasks ? (
				<SidebarMenuBadge data-slot="row-trail" className="gap-2">
					{showAgent ? <AgentAvatar agent={s.agent(agent) ?? { id: agent }} size="sm" role="img" aria-label={agent} className="data-[size=sm]:size-4" /> : null}
					<span data-slot="row-time" className={cn("w-11 whitespace-nowrap tabular-nums", !main && "group-hover/menu-item:invisible group-focus-within/menu-item:invisible max-md:invisible")}>{c.tasks ? shortAgo(c.last) : null}</span>
				</SidebarMenuBadge>
			) : null}
			{main ? null : (
				// A stop of its own after the row (Tab from the list), shown with the pointer or the keyboard on the row; its keys are not the list's.
				<AlertDialog>
					<HoverTooltip>
						<TooltipTrigger render={<AlertDialogTrigger render={<SidebarMenuAction showOnHover onKeyDown={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()} />} data-action="remove" aria-label="Remove this conversation permanently"><Trash2Icon /></AlertDialogTrigger>} />
						<TooltipContent>Remove this conversation permanently</TooltipContent>
					</HoverTooltip>
					<AlertDialogContent>
						<AlertDialogHeader>
							<AlertDialogTitle>Remove the conversation {s.titleOf(agent, c.session)} permanently?</AlertDialogTitle>
						</AlertDialogHeader>
						<AlertDialogFooter>
							<AlertDialogCancel>Cancel</AlertDialogCancel>
							<AlertDialogPrimitive.Close render={<AlertDialogAction variant="destructive" />} onClick={() => void s.removeConversation(agent, c.session)}>Remove</AlertDialogPrimitive.Close>
						</AlertDialogFooter>
					</AlertDialogContent>
				</AlertDialog>
			)}
		</SidebarMenuItem>
	);
}

/** A cross-agent list of conversation rows with arrow-key navigation. */
export function EntryRows({ label, entries, inset = 0, showAgent = false }: { label: string; entries: Entry[]; inset?: number; showAgent?: boolean }) {
	const s = store;
	const front = s.active?.kind === "chat" ? `${s.active.agent}:${s.active.session}` : null;
	const open = onPick((key) => {
		const at = key.indexOf(":");
		void s.openTab(key.slice(0, at), key.slice(at + 1));
	});
	return (
		<Listbox aria-label={label} className="outline-none" {...LISTBOX} value={front} onValueChange={open} render={<SidebarMenu />}>
			{entries.map((e) => <ConversationRow key={entryKey(e)} agent={e.agent} c={e.c} inset={inset} across showAgent={showAgent} />)}
		</Listbox>
	);
}

/**
 * Whose conversations a lens lists, at the top of the side bar: the scope picker, open or closed as the store says
 * (`scopePicker`), so that the activity row's +N opens it. `onNewAgent` and `actions` as `AgentScopePicker` takes them (the Conversations lens).
 */
export function LensScope({ lens, ...more }: { lens: Lens } & Pick<ComponentProps<typeof AgentScopePicker>, "onNewAgent" | "actions" | "onClosed" | "returnFocus" | "open" | "onOpenChange">) {
	const s = store;
	return <AgentScopePicker agents={s.agents} picked={s.lensFilters[lens].agents} standing={(id) => s.standing(id)} toggleKey={s.platform === "darwin" ? "meta" : "ctrl"} onPick={(agent) => s.pickScope(lens, agent)} onToggle={(agent) => s.toggleScope(lens, agent)} open={s.scopePicker} onOpenChange={(open) => s.showScopePicker(open)} {...more} />;
}

const ROW_FILTER_LABEL: Record<RowFilter, string> = { unread: "Unread", working: "Working", pinned: "Pinned" };

/** The Filter menu of Conversations and Projects: Unread, Working, Pinned, each with how many of the listed conversations it keeps. */
export function RowFilterMenu({ lens }: { lens: ScopedLens }) {
	const s = store;
	const counts = s.filterCounts(lens);
	return <FilterMenu filters={ROW_FILTERS.map((id) => ({ id, label: ROW_FILTER_LABEL[id], count: counts[id] }))} on={s.lensFilters[lens].filters} onChange={(id, on) => s.setFilter(lens, id, on)} onClear={() => s.clearFilters(lens)} />;
}

/**
 * An item of a lens's `+` menu that makes something for an agent. With one agent picked it is for that agent, named in
 * the item (`label`); otherwise it opens a submenu of the agents picked (every agent with none), in the picker's order
 * (those that need the owner, then those at work, first), and with `every` first All agents, for what can be every
 * agent's.
 */
export function ForAgentItem({ lens, icon, label, many, every = false, action, onPick }: { lens: Lens; icon: ReactNode; label: (agent: string) => string; many: string; every?: boolean; action: string; onPick: (agent: string | undefined) => void }) {
	const s = store;
	const sole = s.soleScope(lens);
	if (sole) return <DropdownMenuItem data-lens-action={action} data-agent={sole} onClick={() => onPick(sole)}>{icon}{label(sole)}</DropdownMenuItem>;
	const scope = s.lensFilters[lens].agents;
	const { activity, rest } = byActivity(s.agents.filter((a) => !scope.length || scope.includes(a.id)), (id) => s.standing(id));
	return (
		<DropdownMenuSub>
			<DropdownMenuSubTrigger data-lens-action={action}>{icon}{many}</DropdownMenuSubTrigger>
			<DropdownMenuSubContent className="w-fit min-w-40">
				<DropdownMenuGroup>
					{every ? <DropdownMenuItem data-agent="" onClick={() => onPick(undefined)}><EveryAgentAvatar size="sm" className="data-[size=sm]:size-4" />All agents</DropdownMenuItem> : null}
					{[...activity, ...rest].map((a) => <DropdownMenuItem key={a.id} data-agent={a.id} onClick={() => onPick(a.id)}><AgentAvatar agent={a} size="sm" className="data-[size=sm]:size-4" />{a.id}</DropdownMenuItem>)}
				</DropdownMenuGroup>
			</DropdownMenuSubContent>
		</DropdownMenuSub>
	);
}

/** How wide an avatar of the activity row stands, with the gap after it: a stock icon-sm button (28px) and gap-1. */
const ACTIVE_STEP = 32;

/** The corner dot of an agent in the activity row, in the roles StatusMark uses: red where the owner is needed or a run failed. */
const BADGE_ROLE: Record<Standing, string> = { waits: "bg-destructive", failed: "bg-destructive", working: "bg-muted-foreground", unread: "bg-primary" };

/**
 * The agents that call for something, under the agent picker of every lens (`activeAgents`): each a small avatar with
 * the stock status dot at its corner (`BADGE_ROLE`), named "<id> · needs you", "· working", "· failed" or "· new
 * answer"; a click opens the conversation that calls, and leaves the scope as it is. One row: as
 * many as fit, then +N (a stock button of their size), which opens the picker. Nothing is drawn when nobody is active.
 */
export function ActivityRow({ lens }: { lens: Lens }) {
	const active = store.activeAgents(lens);
	return active.length ? <ActiveAgents lens={lens} active={active} /> : null;
}

// Its own component so that the row is measured from its first render: a ref taken while the row was not drawn is
// never observed again. Until the first measure every avatar is drawn, and the row clips them.
function ActiveAgents({ lens, active }: { lens: Lens; active: ReturnType<typeof store.activeAgents> }) {
	const s = store;
	const row = useRef<HTMLDivElement>(null);
	const { width } = useResizeObserver({ ref: row as RefObject<HTMLElement> });
	const fit = width ? Math.max(1, Math.floor((width + 4) / ACTIVE_STEP)) : active.length;
	const shown = active.length > fit ? active.slice(0, fit - 1) : active;
	const more = active.length - shown.length;
	return (
		<div ref={row} data-slot="activity-row" className="flex gap-1 overflow-hidden [-webkit-app-region:no-drag]">
			{shown.map(({ id, standing }) => {
				const label = `${id} · ${STANDING_WORD[standing]}`;
				return (
					<HoverTooltip key={id}>
						<TooltipTrigger render={<Button variant="ghost" size="icon-sm" data-agent={id} data-standing={standing} aria-label={label} onClick={() => s.goToActivity(id)} />}>
							<AgentAvatar agent={s.agent(id) ?? { id }} size="sm">
								<AvatarBadge className={BADGE_ROLE[standing]} />
							</AgentAvatar>
						</TooltipTrigger>
						<TooltipContent>{label}</TooltipContent>
					</HoverTooltip>
				);
			})}
			{more ? (
				<HoverTooltip>
					<TooltipTrigger render={<Button variant="ghost" size="icon-sm" data-slot="activity-more" aria-label={`${more} more: open the agent picker`} onClick={() => s.showScopePicker(true)} />}>
						{`+${more}`}
					</TooltipTrigger>
					<TooltipContent>{`${more} more`}</TooltipContent>
				</HoverTooltip>
			) : null}
		</div>
	);
}

/** A lens's scope picker in its place at the top of the side bar. */
export function LensScopeRow({ lens }: { lens: Lens }) {
	return (
		<SidebarMenu>
			<SidebarMenuItem className="[-webkit-app-region:no-drag]">
				<LensScope lens={lens} />
			</SidebarMenuItem>
		</SidebarMenu>
	);
}

/**
 * A section of a lens's list: the stock collapsible group, its label the trigger that folds it (its chevron turns), at
 * the stock gap. Every lens and every way of grouping draws its sections with this. Folded or open is the store's, by
 * lens and name (`sectionOpen`, `setSectionOpen`). Without a label it is the whole list, in the same group, so nothing
 * moves between ways, and there is nothing to fold. With `agent`, the label leads with that agent's avatar; with
 * `every`, with the All agents one; with `icon`, with that. `action` is the group's own action (stock
 * `SidebarGroupAction`), drawn after the label; `title` and `onContextMenu` are the label's; `data` lands on the group.
 */
export function LensSection({ lens, name, label, agent, every, icon, count, title, action, onContextMenu, data, children }: { lens: Lens; name: string; label?: string; agent?: string; every?: boolean; icon?: ReactNode; count?: number; title?: string; action?: ReactNode; onContextMenu?: (e: MouseEvent) => void; data?: Record<`data-${string}`, string | undefined>; children: ReactNode }) {
	const s = store;
	if (label === undefined) {
		return (
			<SidebarGroup className="gap-1" data-slot="lens-section" data-section={name} {...data}>
				{children}
			</SidebarGroup>
		);
	}
	const open = s.sectionOpen(lens, name);
	return (
		<Collapsible open={open} onOpenChange={(to) => s.setSectionOpen(lens, name, to)} className="group/collapsible">
			<SidebarGroup className="gap-1" data-slot="lens-section" data-section={name} data-state={open ? "open" : "closed"} {...data}>
				<SidebarGroupLabel render={<CollapsibleTrigger />} title={title} onContextMenu={onContextMenu} className={cn("gap-2 [-webkit-app-region:no-drag]", action && "pr-8")}>
					{agent ? <AgentAvatar agent={s.agent(agent) ?? { id: agent }} size="sm" className="data-[size=sm]:size-4" /> : every ? <EveryAgentAvatar size="sm" className="data-[size=sm]:size-4" /> : icon}
					<span className="min-w-0 flex-1 truncate text-left">{label}</span>
					{count === undefined ? null : <span className="tabular-nums">{count}</span>}
					<ChevronRightIcon className="transition-transform group-data-open/collapsible:rotate-90" />
				</SidebarGroupLabel>
				{action}
				<CollapsibleContent>
					<SidebarGroupContent className="flex flex-col gap-1">{children}</SidebarGroupContent>
				</CollapsibleContent>
			</SidebarGroup>
		</Collapsible>
	);
}

/** What a section's list is called for a screen reader. */
const listName = (s: Section) => (s.agent ? `Conversations with ${s.agent}` : s.name === "pinned" ? "Pinned conversations" : s.label ? `Conversations, ${s.label.toLowerCase()}` : "Conversations");

/** A lens's conversations in their sections (`sections` in lenses.ts), one stock group each. */
export function EntrySections({ lens, sections, showAgent }: { lens: Lens; sections: Section[]; showAgent: boolean }) {
	return sections.map((section) => (
		<LensSection key={section.name} lens={lens} name={section.name} label={section.label} agent={section.agent}>
			<EntryRows label={listName(section)} entries={section.entries} showAgent={showAgent} />
		</LensSection>
	));
}

export function LensEmpty({ title, children }: { title: string; children: ReactNode }) {
	return (
		<Empty data-slot="lens-empty">
			<EmptyHeader>
				<EmptyTitle>{title}</EmptyTitle>
				<EmptyDescription>{children}</EmptyDescription>
			</EmptyHeader>
		</Empty>
	);
}

export async function pinMenu(key: string): Promise<void> {
	const picked = await contextMenu([{ id: "pin", label: store.lensPins.has(key) ? "Unpin" : "Pin" }]);
	if (picked === "pin") store.toggleLensPin(key);
}

export function pinnedFirst<T>(rows: T[], key: (row: T) => string): T[] {
	return [...rows].sort((x, y) => Number(store.lensPins.has(key(y))) - Number(store.lensPins.has(key(x))));
}
