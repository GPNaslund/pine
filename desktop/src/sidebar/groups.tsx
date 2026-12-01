import { Listbox } from "@ui-sdk/react/listbox";
import { FolderClosedIcon, FolderOpenIcon, PlusIcon } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { SidebarMenu, SidebarMenuAction, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { HoverTooltip } from "@/components/hover-tooltip";
import { contextMenu } from "@/components/page-menu";
import { StatusMark } from "@/components/status-mark";
import type { Conversation as Conv } from "../api.ts";
import { agentGroups, threaded } from "../lenses.ts";
import { LISTBOX, onPick } from "../lists.tsx";
import { store } from "../model.ts";
import { ConversationRow, ConversationsSkeleton, UNDER_ACTIONS, useDrop } from "./rows.tsx";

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
		<div data-slot="conversation-group" data-agent={agent} data-state={folded ? "closed" : "open"} {...drop} className="rounded-md data-[drop]:bg-accent">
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
						{threaded(rows).map(({ c, depth }) => <ConversationRow key={c.session} agent={agent} c={c} depth={depth} inset={1} grouped />)}
					</Listbox>
				</CollapsibleContent>
			</Collapsible>
		</div>
	);
}

/**
 * An agent's conversations as the owner grouped them (`agentGroups`): its main conversation, its groups, then the
 * others; with `skeleton`, their shape while they load. A chip of the lens other than All keeps only the
 * conversations that pass it, and the groups left with one.
 */
export function AgentConversations(props: { skeleton?: false; agent: string } | { skeleton: true; agent?: string }) {
	if (props.skeleton || !store.conversations.has(props.agent)) return <ConversationsSkeleton />;
	return <Conversations agent={props.agent} />;
}

function Conversations({ agent }: { agent: string }) {
	const s = store;
	const filtered = s.filtering();
	const rows = s.agentRows(agent).filter((c) => s.keepsRow(agent, c));
	const { head, groups, rest } = agentGroups(rows, s.groups.get(agent) ?? { order: "recent", groups: [] }, (session) => s.titleOf(agent, session));
	const looseDrop = useDrop(agent, null);
	const ownDrop = useDrop(agent, null);
	const value = s.active?.kind === "chat" && s.active.agent === agent ? s.active.session : null;
	const open = onPick((session) => void s.openTab(agent, session));
	return (
		<>
			{head.length ? (
				<div data-slot="own-conversation" data-agent={agent} {...ownDrop} className="rounded-md data-[drop]:bg-accent">
					<Listbox aria-label={`${agent}'s own conversation`} className="outline-none" {...LISTBOX} value={value} onValueChange={open} render={<SidebarMenu />}>
						{head.map(({ c, depth }) => <ConversationRow key={c.session} agent={agent} c={c} depth={depth} grouped />)}
					</Listbox>
				</div>
			) : null}
			{groups.filter((g) => !filtered || g.rows.length).map((g) => <ConversationGroup key={g.name} agent={agent} name={g.name} rows={g.rows} />)}
			<div data-slot="loose-conversations" data-agent={agent} {...looseDrop} className="rounded-md data-[drop]:bg-accent">
				<Listbox aria-label={`Conversations with ${agent}`} className="outline-none" {...LISTBOX} value={value} onValueChange={open} render={<SidebarMenu />}>
					{rest.map(({ c, depth }) => <ConversationRow key={c.session} agent={agent} c={c} depth={depth} grouped />)}
				</Listbox>
			</div>
		</>
	);
}
