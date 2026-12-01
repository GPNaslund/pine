import { FolderPlusIcon, PaletteIcon, PencilLineIcon, PlusIcon, SettingsIcon, Trash2Icon } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useEffect, useRef, useState } from "react";
import { CommandGroup, CommandItem } from "@/components/ui/command";
import { SidebarGroup, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AgentAvatar } from "@/components/agent-avatar";
import { AgentColorPicker, AgentNameInput } from "@/components/agent-identity";
import { HoverTooltip } from "@/components/hover-tooltip";
import { GroupByMenu } from "@/components/lens-bar";
import { defaultGroupBy, groupings, groupLabel } from "../lenses.ts";
import { store } from "../model.ts";
import { AgentConversations } from "./groups.tsx";
import { ConversationsSkeleton, EntrySections, ForAgentItem, LensEmpty, LensScope, LensSection, RowFilterMenu } from "./rows.tsx";

/** Until when the picker takes the keyboard back after an agent's name was edited (a rename draws it anew, under the new name). */
let focusPickerUntil = 0;

/**
 * Whose conversations the lens lists: the scope picker, with New agent under its list, and with one agent picked that
 * agent's actions: Rename (its name edited in the picker's place), Color (the color picker, from its avatar), its
 * settings, and Remove (never for the main agent).
 */
function ConversationsScope() {
	const s = store;
	const sole = s.soleScope("all");
	const a = sole ? s.agent(sole) : undefined;
	const item = useRef<HTMLLIElement>(null);
	const [renaming, setRenaming] = useState(false);
	const [coloring, setColoring] = useState(false);
	const [next, setNext] = useState<"rename" | "color">();
	useEffect(() => {
		if (renaming || Date.now() > focusPickerUntil) return;
		if (document.activeElement && document.activeElement !== document.body) return;
		item.current?.querySelector<HTMLElement>("[data-slot=lens-scope]")?.focus();
	});
	const closed = () => {
		if (next === "rename") setRenaming(true);
		if (next === "color") setColoring(true);
		setNext(undefined);
	};
	return (
		<SidebarMenu>
			<SidebarMenuItem ref={item} className="[-webkit-app-region:no-drag]">
				{a ? <AgentColorPicker agent={a} open={coloring} onOpenChange={setColoring} onChange={(c) => void s.colorAgent(a.id, c)} nativeButton={false} trigger={<span aria-hidden tabIndex={-1} className="pointer-events-none absolute top-2 left-2 size-8" />} /> : null}
				{a && renaming ? (
					<div className="flex h-12 items-center gap-2 p-2">
						<AgentAvatar agent={a} />
						<AgentNameInput id={a.id} className="h-8" onDone={(to) => ((focusPickerUntil = Date.now() + 3000), setRenaming(false), to && void s.renameAgent(a.id, to))} />
					</div>
				) : (
					<LensScope
						lens="all"
						onNewAgent={() => ((s.newAgent = true), s.touch())}
						onClosed={closed}
						returnFocus={!next}
						actions={a ? (close) => (
							<CommandGroup forceMount>
								<CommandItem forceMount value="rename" data-agent-action="rename" onSelect={() => (setNext("rename"), close())}><PencilLineIcon />Rename…</CommandItem>
								<CommandItem forceMount value="color" data-agent-action="color" onSelect={() => (setNext("color"), close())}><PaletteIcon />Color…</CommandItem>
								<CommandItem forceMount value="agent settings" data-agent-action="settings" onSelect={() => (close(), s.openSettings("agents", a.id))}><SettingsIcon />Agent settings…</CommandItem>
								{a.main ? null : <CommandItem forceMount value="remove" data-agent-action="remove" className="text-destructive data-selected:text-destructive" onSelect={() => (close(), void s.removeAgent(a.id))}><Trash2Icon />Remove {a.id}…</CommandItem>}
							</CommandGroup>
						) : undefined}
					/>
				)}
			</SidebarMenuItem>
		</SidebarMenu>
	);
}

export function AllHeader() {
	return <ConversationsScope />;
}

/**
 * The `+` of the Conversations lens: a new conversation and a new group (groups hold conversations, and show by Agent),
 * each for the one agent picked, or from a submenu of the agents picked (`ForAgentItem`); with one agent, the order of
 * its conversations and groups too.
 */
export function AllAdd() {
	const s = store;
	const sole = s.soleScope("all");
	const byName = sole ? s.groups.get(sole)?.order === "name" : false;
	const label = sole ? `Conversations with ${sole}: new, group, sort` : "New conversation or group";
	return (
		<DropdownMenu>
			<HoverTooltip>
				<TooltipTrigger render={<DropdownMenuTrigger render={<SidebarMenuButton data-actions="conversations" data-lens-action="conversation" className="w-8 flex-none aria-expanded:bg-sidebar-accent" aria-label={label} />} />}>
					<PlusIcon />
				</TooltipTrigger>
				<TooltipContent>{label}</TooltipContent>
			</HoverTooltip>
			<DropdownMenuContent align="start" className="w-fit min-w-56">
				<DropdownMenuGroup>
					<ForAgentItem lens="all" action="new" icon={<PlusIcon />} label={(id) => `New conversation with ${id}`} many="New conversation with…" onPick={(id) => id && void s.newConversation(id)} />
					<ForAgentItem lens="all" action="group" icon={<FolderPlusIcon />} label={() => "New Group…"} many="New Group…" onPick={(id) => id && void s.newGroup(id)} />
				</DropdownMenuGroup>
				{sole ? (
					<>
						<DropdownMenuSeparator />
						<DropdownMenuGroup>
							<DropdownMenuLabel>Sort by</DropdownMenuLabel>
							<DropdownMenuRadioGroup value={byName ? "name" : "recent"} onValueChange={(order: string) => void s.sortConversations(sole, order === "name" ? "name" : "recent")}>
								<DropdownMenuRadioItem value="recent" closeOnClick data-agent-action="recent">Last Used</DropdownMenuRadioItem>
								<DropdownMenuRadioItem value="name" closeOnClick data-agent-action="name">Name</DropdownMenuRadioItem>
							</DropdownMenuRadioGroup>
						</DropdownMenuGroup>
					</>
				) : null}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/**
 * The end of the Conversations lens's toolbar: its Filter menu, then how it is grouped: Agent (called Groups with
 * one agent), Time or None; the default follows the scope until one is picked.
 */
export function AllView() {
	const s = store;
	const scope = s.lensFilters.all.agents;
	return (
		<>
			<RowFilterMenu lens="all" />
			<GroupByMenu value={s.groupByOf("all")} options={groupings("all", scope)} fallback={defaultGroupBy("all", scope)} label={(by) => groupLabel("all", by, scope)} onChange={(by) => s.setGroupBy("all", by)} />
		</>
	);
}

/**
 * The Conversations lens by agent: each agent's conversations as the owner grouped them, under a heading with its
 * avatar; one agent's alone under none, which is the list the Agents lens drew.
 */
function ByAgent() {
	const s = store;
	const sole = s.soleScope("all");
	if (sole) {
		return (
			<SidebarGroup className="gap-1" data-slot="sidebar-agent-conversations" data-agent={sole}>
				<AgentConversations agent={sole} />
			</SidebarGroup>
		);
	}
	return s.groupsAgents().map((id) => (
		<LensSection key={id} lens="all" name={`agent:${id}`} label={id} agent={id}>
			<AgentConversations agent={id} />
		</LensSection>
	));
}

export function AllBody() {
	const s = store;
	if (s.agents.length > 0 && s.conversations.size === 0) return <SidebarGroup className="gap-1"><ConversationsSkeleton /></SidebarGroup>;
	const by = s.groupByOf();
	const entries = s.allEntries();
	const empty = by === "agent" ? s.groupsAgents().length === 0 : s.allShown().length === 0;
	return (
		<div data-slot="lens-list" data-lens="all" data-group-by={by} className="flex flex-col">
			{empty ? <LensEmpty title="No conversations">{entries.length ? "None matches the filters above." : "What you say to an agent shows here, the newest first."}</LensEmpty> : null}
			{by === "agent" ? <ByAgent /> : <EntrySections lens="all" sections={s.allSections()} showAgent={s.rowsNameAgent("all")} />}
		</div>
	);
}
