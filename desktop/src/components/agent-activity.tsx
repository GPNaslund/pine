import { SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { AgentAvatar } from "@/components/agent-avatar";
import { type Standing, STANDING_WORD, StatusMark } from "@/components/status-mark";

type Calling = { agent: { id: string; color?: string; main?: boolean }; standing: Standing };

/**
 * The other agents that call for something, one line each under the switcher (avatar, name, what it calls for, its
 * mark), the weightiest first, so that a glance tells who needs the owner, who works, whose run failed and who has an
 * answer waiting. A click goes there (`onOpen`). Past `max` lines, one more says how many are left and opens the
 * switcher (`onMore`). Nothing is drawn when no other agent calls for anything.
 */
export function AgentActivity({ calling, onOpen, onMore, max = 3 }: { calling: Calling[]; onOpen: (id: string) => void; onMore: () => void; max?: number }) {
	if (!calling.length) return null;
	const shown = calling.length > max + 1 ? calling.slice(0, max) : calling;
	const left = calling.length - shown.length;
	return (
		<SidebarMenu data-agent-activity="">
			{shown.map(({ agent, standing }) => (
				<SidebarMenuItem key={agent.id} data-activity={agent.id} data-standing={standing} className="[-webkit-app-region:no-drag]">
					<SidebarMenuButton size="sm" onClick={() => onOpen(agent.id)} aria-label={`${agent.id}, ${STANDING_WORD[standing]}`}>
						<AgentAvatar agent={agent} size="sm" className="data-[size=sm]:size-5" />
						<span className="truncate">{agent.id}</span>
						<span className="min-w-0 flex-1 truncate text-muted-foreground">{STANDING_WORD[standing]}</span>
					</SidebarMenuButton>
					<SidebarMenuBadge>
						<StatusMark standing={standing} />
					</SidebarMenuBadge>
				</SidebarMenuItem>
			))}
			{left ? (
				<SidebarMenuItem data-activity-more={left} className="[-webkit-app-region:no-drag]">
					<SidebarMenuButton size="sm" onClick={onMore}>
						<span className="truncate text-muted-foreground">{left} more</span>
					</SidebarMenuButton>
				</SidebarMenuItem>
			) : null}
		</SidebarMenu>
	);
}
