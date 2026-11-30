import { Listbox } from "@ui-sdk/react/listbox";
import { FolderClosedIcon, FolderIcon, FolderOpenIcon, FolderPlusIcon, PaletteIcon, PencilLineIcon, PlusIcon, SettingsIcon, Trash2Icon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { CommandGroup, CommandItem } from "@/components/ui/command";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { SidebarGroup, SidebarMenu, SidebarMenuAction, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem, useSidebar } from "@/components/ui/sidebar";
import { Spinner } from "@/components/ui/spinner";
import { TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AgentActivity } from "@/components/agent-activity";
import { AgentAvatar } from "@/components/agent-avatar";
import { AgentColorPicker, AgentNameInput } from "@/components/agent-identity";
import { AgentSwitcher, byStanding } from "@/components/agent-switcher";
import { HoverTooltip } from "@/components/hover-tooltip";
import { contextMenu } from "@/components/page-menu";
import { StatusMark } from "@/components/status-mark";
import type { AgentInfo, Conversation as Conv } from "../api.ts";
import { LISTBOX, onPick } from "../lists.tsx";
import { store } from "../model.ts";
import { ConversationRow, ConversationsSkeleton, RowSkeleton, UNDER_ACTIONS, useDrop } from "./rows.tsx";

/** The conversations in their order, with each branch right under the one it was made from, newest first. */
function threaded(rows: Conv[]): Array<{ c: Conv; depth: number }> {
	const names = new Set(rows.map((c) => c.session));
	const kids = new Map<string, Conv[]>();
	for (const c of rows) if (c.branch && names.has(c.branch.from) && c.branch.from !== c.session) kids.set(c.branch.from, [...(kids.get(c.branch.from) ?? []), c]);
	const out: Array<{ c: Conv; depth: number }> = [];
	const seen = new Set<string>();
	const put = (c: Conv, depth: number) => {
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
 * A group of an agent's conversations: its line folds it (Enter or Space where the keyboard is on it)
 * and is where conversations are dropped, and under it its conversations, one step in, each with its branches.
 * Folded, its line shows what its conversations call for; open, only that one waits, since its rows show the rest.
 */
function ConversationGroup({ agent, name, rows }: { agent: string; name: string; rows: Conv[] }) {
	const s = store;
	const folded = s.folded.has(`${agent}:group:${name}`);
	const drop = useDrop(agent, name);
	const all = s.standing(agent, rows.map((c) => c.session));
	const standing = folded || all === "waits" ? all : undefined;
	const count = rows.filter((c) => c.session !== "main" || c.tasks).length;
	const menu = async () => {
		const picked = await contextMenu([
			{ id: "new", label: `New Conversation in ${name}` },
			{ id: "sep", label: "", separator: true },
			{ id: "rename", label: "Rename…" },
			{ id: "remove", label: "Remove Group…" },
		]);
		if (picked === "new") await s.newConversationIn(agent, name);
		if (picked === "rename") await s.renameGroup(agent, name);
		if (picked === "remove") await s.removeGroup(agent, name);
	};
	return (
		<div data-slot="conversation-group" data-state={folded ? "closed" : "open"} {...drop} className="rounded-md data-[drop]:bg-accent">
			<Collapsible open={!folded} onOpenChange={() => s.toggleGroupFold(agent, name)}>
				<SidebarMenu>
					<SidebarMenuItem className="[-webkit-app-region:no-drag]" onContextMenu={(e) => (e.preventDefault(), void menu())}>
						<CollapsibleTrigger render={<SidebarMenuButton title={`${name}: ${count === 1 ? "1 conversation" : `${count} conversations`}, kept even when unused`} />}>
							<span className="grid size-4 flex-none place-items-center">{standing ? <StatusMark standing={standing} /> : folded ? <FolderClosedIcon className="text-faint" /> : <FolderOpenIcon className="text-faint" />}</span>
							<span data-slot="group-label" className="min-w-0 flex-1 truncate">{name}</span>
						</CollapsibleTrigger>
						<SidebarMenuBadge className={UNDER_ACTIONS}>{count}</SidebarMenuBadge>
						<HoverTooltip><TooltipTrigger render={<SidebarMenuAction showOnHover onClick={() => void s.newConversationIn(agent, name)} aria-label={`New conversation in ${name}`} />}><PlusIcon /></TooltipTrigger><TooltipContent>{`New conversation in ${name}`}</TooltipContent></HoverTooltip>
					</SidebarMenuItem>
				</SidebarMenu>
				<CollapsibleContent>
					<Listbox aria-label={`Conversations in ${name}`} className="outline-none" {...LISTBOX} value={s.active?.kind === "chat" && s.active.agent === agent ? s.active.session : null} onValueChange={onPick((session) => void s.openTab(agent, session))} render={<SidebarMenu />}>
						{threaded(rows).map(({ c, depth }) => <ConversationRow key={c.session} agent={agent} c={c} depth={depth} inset={1} />)}
					</Listbox>
				</CollapsibleContent>
			</Collapsible>
		</div>
	);
}

/** The conversations of the agent the side bar shows: its groups, then the others; with `skeleton`, their shape while they load. */
export function AgentConversations(props: { skeleton?: false; a: AgentInfo } | { skeleton: true; a?: AgentInfo }) {
	if (props.skeleton) return <ConversationsSkeleton />;
	return <Conversations a={props.a} />;
}

function Conversations({ a }: { a: AgentInfo }) {
	const s = store;
	const list = s.conversations.get(a.id) ?? [];
	const grouping = s.groups.get(a.id) ?? { order: "recent" as const, groups: [] };
	const rows: Conv[] = list.some((c) => c.session === "main") ? [...list] : [{ session: "main", tasks: 0, last: 0, pinned: false, open: false }, ...list];
	for (const t of s.tabs) if (t.kind === "chat" && t.agent === a.id && !rows.some((c) => c.session === t.session)) rows.push({ session: t.session, tasks: 0, last: t.createdAt, pinned: s.pins.has(t.key), open: true, group: s.placed.get(`${a.id}:${t.session}`) });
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
	const groupOf = (c: Conv) => (!ownThread(c.session) && c.group && names.includes(c.group) ? c.group : undefined);
	const byName = grouping.order === "name";
	const sort = (cs: Conv[]) => [...cs].sort((x, y) => Number(y.session === "main") - Number(x.session === "main") || Number(y.pinned) - Number(x.pinned) || (byName ? s.titleOf(a.id, x.session).localeCompare(s.titleOf(a.id, y.session)) : y.last - x.last));
	const members = (n: string) => sort(rows.filter((c) => groupOf(c) === n));
	const newest = (n: string) => Math.max(-1, ...rows.filter((c) => groupOf(c) === n).map((c) => c.last));
	const groups = byName ? [...names].sort((x, y) => x.localeCompare(y)) : [...names].sort((x, y) => newest(y) - newest(x));
	const loose = threaded(sort(rows.filter((c) => !groupOf(c))));
	const next = loose.findIndex((r, i) => i > 0 && r.depth === 0);
	const own = loose[0]?.c.session !== "main" ? 0 : next < 0 ? loose.length : next;
	const head = loose.slice(0, own);
	const rest = loose.slice(own);
	const looseDrop = useDrop(a.id, null);
	const ownDrop = useDrop(a.id, null);
	const value = s.active?.kind === "chat" && s.active.agent === a.id ? s.active.session : null;
	const open = onPick((session) => void s.openTab(a.id, session));
	return (
		<>
			{head.length ? (
				<div data-slot="own-conversation" {...ownDrop} className="rounded-md data-[drop]:bg-accent">
					<Listbox aria-label={`${a.id}'s own conversation`} className="outline-none" {...LISTBOX} value={value} onValueChange={open} render={<SidebarMenu />}>
						{head.map(({ c, depth }) => <ConversationRow key={c.session} agent={a.id} c={c} depth={depth} />)}
					</Listbox>
				</div>
			) : null}
			{groups.map((n) => <ConversationGroup key={n} agent={a.id} name={n} rows={members(n)} />)}
			<div data-slot="loose-conversations" {...looseDrop} className="rounded-md data-[drop]:bg-accent">
				<Listbox aria-label={`Conversations with ${a.id}`} className="outline-none" {...LISTBOX} value={value} onValueChange={open} render={<SidebarMenu />}>
					{rest.map(({ c, depth }) => <ConversationRow key={c.session} agent={a.id} c={c} depth={depth} />)}
				</Listbox>
			</div>
		</>
	);
}

/** Until when the switcher takes the keyboard back after its name was edited (a rename draws it anew, under the new name). */
let focusSwitcherUntil = 0;

function SidebarAgent({ a }: { a: AgentInfo }) {
	const s = store;
	const { isMobile, setOpenMobile } = useSidebar();
	const item = useRef<HTMLLIElement>(null);
	const [picking, setPicking] = useState(false);
	const [renaming, setRenaming] = useState(false);
	useEffect(() => {
		if (renaming || Date.now() > focusSwitcherUntil) return;
		if (document.activeElement && document.activeElement !== document.body) return;
		item.current?.querySelector<HTMLElement>("[data-slot=agent-switcher]")?.focus();
	});
	const [coloring, setColoring] = useState(false);
	const [next, setNext] = useState<"rename" | "color">();
	const closed = () => {
		if (next === "rename") setRenaming(true);
		if (next === "color") setColoring(true);
		setNext(undefined);
	};
	const calling = byStanding(s.agents.filter((o) => o.id !== a.id), (id) => s.standing(id)).flatMap((o) => {
		const standing = s.standing(o.id);
		return standing ? [{ agent: o, standing }] : [];
	});
	const go = (id: string) => {
		setOpenMobile(false);
		const at = s.calling(id);
		void (at ? s.showAgent(at.agent, at.session) : s.showAgent(id));
	};
	return (
		<>
			<SidebarMenu>
				<SidebarMenuItem ref={item} className="[-webkit-app-region:no-drag]">
					<AgentColorPicker agent={a} open={coloring} onOpenChange={setColoring} onChange={(c) => void s.colorAgent(a.id, c)} nativeButton={false} trigger={<span aria-hidden tabIndex={-1} className="pointer-events-none absolute top-2 left-2 size-8" />} />
					{renaming ? (
						<div className="flex h-12 items-center gap-2 p-2">
							<AgentAvatar agent={a} />
							<AgentNameInput id={a.id} className="h-8" onDone={(to) => ((focusSwitcherUntil = Date.now() + 3000), setRenaming(false), to && void s.renameAgent(a.id, to))} />
						</div>
					) : (
						<AgentSwitcher agents={s.agents} current={a} standing={(id) => s.standing(id)} onSelect={(id) => (id === a.id ? undefined : isMobile ? s.listAgent(id) : void s.showAgent(id))} onNewAgent={() => ((s.newAgent = true), s.touch())} onClosed={closed} returnFocus={!next} open={picking} onOpenChange={setPicking}>
							{(close) => (
								<CommandGroup forceMount>
									<CommandItem forceMount value="rename" data-agent-action="rename" onSelect={() => (setNext("rename"), close())}><PencilLineIcon />Rename…</CommandItem>
									<CommandItem forceMount value="color" data-agent-action="color" onSelect={() => (setNext("color"), close())}><PaletteIcon />Color…</CommandItem>
									<CommandItem forceMount value="agent settings" data-agent-action="settings" onSelect={() => (close(), s.openSettings("agents", a.id))}><SettingsIcon />Agent settings…</CommandItem>
									{a.main ? null : <CommandItem forceMount value="remove" data-agent-action="remove" className="text-destructive data-selected:text-destructive" onSelect={() => (close(), void s.removeAgent(a.id))}><Trash2Icon />Remove {a.id}…</CommandItem>}
								</CommandGroup>
							)}
						</AgentSwitcher>
					)}
				</SidebarMenuItem>
			</SidebarMenu>
			<AgentActivity calling={calling} onOpen={go} onMore={() => setPicking(true)} />
		</>
	);
}

export function AgentsHeader() {
	const scoped = store.scopedAgent;
	return scoped ? <SidebarAgent key={scoped.id} a={scoped} /> : <SidebarMenu><SidebarMenuItem><RowSkeleton width="50%" className="h-12" /></SidebarMenuItem></SidebarMenu>;
}

export function AgentsAdd() {
	const s = store;
	const a = s.scopedAgent;
	if (!a) return null;
	const byName = s.groups.get(a.id)?.order === "name";
	const label = `Conversations with ${a.id}: new, folder, group, sort`;
	const pickFolder = async () => {
		const dir = await s.chooseFolder(`Choose a folder for a conversation with ${a.id}`);
		if (dir) await s.openFolder(dir, a.id);
	};
	return (
		<DropdownMenu>
			<HoverTooltip>
				<TooltipTrigger render={<DropdownMenuTrigger render={<SidebarMenuButton data-actions="conversations" className="w-8 flex-none aria-expanded:bg-sidebar-accent" aria-label={label} aria-busy={s.choosingFolder || undefined} disabled={s.choosingFolder} />} />}>{s.choosingFolder ? <Spinner /> : <PlusIcon />}</TooltipTrigger>
				<TooltipContent>{label}</TooltipContent>
			</HoverTooltip>
			<DropdownMenuContent align="start" className="w-fit min-w-56">
				<DropdownMenuGroup>
					<DropdownMenuItem data-agent-action="new" onClick={() => void s.newConversation(a.id)}><PlusIcon />New conversation with {a.id}</DropdownMenuItem>
					<DropdownMenuItem data-agent-action="folder" onClick={() => void pickFolder()}><FolderIcon />Open a folder with {a.id}…</DropdownMenuItem>
					<DropdownMenuItem data-agent-action="group" onClick={() => void s.newGroup(a.id)}><FolderPlusIcon />New Group…</DropdownMenuItem>
				</DropdownMenuGroup>
				<DropdownMenuSeparator />
				<DropdownMenuGroup>
					<DropdownMenuLabel>Sort by</DropdownMenuLabel>
					<DropdownMenuRadioGroup value={byName ? "name" : "recent"} onValueChange={(order: string) => void s.sortConversations(a.id, order === "name" ? "name" : "recent")}>
						<DropdownMenuRadioItem value="recent" closeOnClick data-agent-action="recent">Last Used</DropdownMenuRadioItem>
						<DropdownMenuRadioItem value="name" closeOnClick data-agent-action="name">Name</DropdownMenuRadioItem>
					</DropdownMenuRadioGroup>
				</DropdownMenuGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

export function AgentsBody() {
	const s = store;
	const scoped = s.scopedAgent;
	if (!scoped) return null;
	return (
		<SidebarGroup className="gap-1" data-slot="sidebar-agent-conversations" data-agent={scoped.id}>
			{s.conversations.has(scoped.id) ? <AgentConversations a={scoped} /> : <ConversationsSkeleton />}
		</SidebarGroup>
	);
}
