import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, waitFor, within } from "storybook/test";
import { useEffect } from "react";
import { SidebarFooter, SidebarMenu, SidebarProvider, useSidebar } from "@/components/ui/sidebar";
import type { AgentInfo, Conversation } from "./api.ts";
import type { Lens } from "./lenses.ts";
import { AgentConversations, ConversationRow, Machines, Sidebar, TitleBar } from "./App.tsx";
import { defaultLensFilters, type LensFilters, store, Tab } from "./model.ts";

// The foot of the side bar, open on its list of machines, without a daemon: the store is set as
// the bridge's state would set it. `local` stands for what the bridge's `state()` says: false
// under a bridge with no "this computer" (the phone), where the list holds only the machines added.

function Foot({ local }: { local: boolean }) {
	store.local = local;
	store.prefs = { ...store.prefs, hosts: ["me@build-box", "studio"], use: "me@build-box" };
	store.service = { status: "ready", mode: "on build-box", started: false, home: "build-box:~/.pine", version: "0.23.0", from: "ssh me@build-box", host: "me@build-box", label: "build-box" };
	store.connected = true;
	return (
		<SidebarProvider className="min-h-0 w-64">
			<SidebarFooter className="w-full">
				<SidebarMenu>
					<Machines />
				</SidebarMenu>
			</SidebarFooter>
		</SidebarProvider>
	);
}

const meta = {
	component: Foot,
	parameters: { layout: "padded" },
	// What a story sets on the store is put back after it: the next story starts from the store as it was.
	beforeEach: () => {
		const { local, service, prefs, connected, agents, conversations, groups, busy, folded, titled, openHosts, sidebar, tabs, lens, lensFilters, lensPins } = store;
		return () => void Object.assign(store, { local, service, prefs, connected, agents, conversations, groups, busy, folded, titled, openHosts, sidebar, tabs, lens, lensFilters, lensPins });
	},
	// Opened, so that the snapshot shows the list of machines.
	play: async ({ canvas, userEvent }) => await userEvent.click(canvas.getByRole("button", { name: /The pine this app uses/ })),
} satisfies Meta<typeof Foot>;
export default meta;
type Story = StoryObj<typeof meta>;

/** The desktop app: this computer first, then the machines added in Settings > Environments, the one in use checked. */
export const MachinesWithThisComputer: Story = {
	args: { local: true },
	play: async (context) => {
		await meta.play(context);
		const items = await within(document.body).findAllByRole("menuitemradio");
		await expect(items.filter((item) => !item.hasAttribute("data-host"))).toHaveLength(1);
		// This computer is there to go back to: nothing to disconnect.
		await expect(within(document.body).queryByRole("menuitem", { name: "Disconnect" })).toBeNull();
	},
};

const disconnected = fn(async () => ({ ...store.prefs, use: undefined }));

/** A bridge with no local machine: only the machines added, no "This Mac" or "This computer" to pick, and Disconnect, back to the list (the web client's). */
export const MachinesWithoutLocal: Story = {
	args: { local: false },
	beforeEach: () => {
		disconnected.mockClear();
		window.pine.disconnect = disconnected;
		return () => void delete (window.pine as Partial<typeof window.pine>).disconnect;
	},
	play: async (context) => {
		await meta.play(context);
		// The menu is drawn outside the story's root.
		const items = await within(document.body).findAllByRole("menuitemradio");
		await expect(items.map((item) => item.getAttribute("data-host"))).toEqual(["me@build-box", "studio"]);
		await expect(within(document.body).queryAllByText(/This (Mac|computer)/)).toHaveLength(0);
		await context.userEvent.click(await within(document.body).findByRole("menuitem", { name: "Disconnect" }));
		await expect(disconnected).toHaveBeenCalledTimes(1);
		// Opened again for the snapshot.
		await meta.play(context);
	},
};

/**
 * The page as it is drawn on a system: what the bridge's `state()` says (`store.platform`, and
 * `data-platform` on the root element, which the shortcuts are written by). Put back after the story.
 */
const onSystem = (platform: string) => () => {
	const was = { store: store.platform, root: document.documentElement.dataset.platform };
	store.platform = platform;
	document.documentElement.dataset.platform = platform;
	return () => {
		store.platform = was.store;
		if (was.root === undefined) delete document.documentElement.dataset.platform;
		else document.documentElement.dataset.platform = was.root;
	};
};

/** The bar along the top, without tabs: its buttons, and the tooltip of the one that starts a conversation, with its key. */
const bar = (key: string): Story => ({
	args: { local: true },
	parameters: { layout: "fullscreen" },
	render: () => {
		store.tabs = [];
		store.active = undefined;
		return (
			<SidebarProvider className="min-h-0 w-full" open={false}>
				<div className="flex w-full flex-col bg-muted">
					<TitleBar />
				</div>
			</SidebarProvider>
		);
	},
	// Reached with the keyboard, as a tooltip shows for a button the keyboard brought it to.
	play: async ({ canvas, userEvent }) => {
		// (In a phone-wide window the button that shows the side bar comes first.)
		const button = canvas.getByRole("button", { name: /^New conversation/ });
		for (let i = 0; i < 4 && document.activeElement !== button; i++) await userEvent.tab();
		await expect(document.activeElement).toBe(button);
		// A tooltip opens after a moment, the first one of a page later than the next, and fades in.
		const shown = await within(document.body).findByText(key, undefined, { timeout: 4000 });
		await waitFor(() => expect(shown).toBeVisible());
		// Off a Mac the window has no menu bar: the bar has a button that opens its menus.
		if (key.startsWith("⌘")) await expect(canvas.queryByRole("button", { name: "Menu" })).toBeNull();
		else await expect(canvas.getByRole("button", { name: "Menu" })).toBeVisible();
	},
});

/** On a Mac: the keys as the Mac writes them. */
export const TitleBarOnMac: Story = { ...bar("⌘T"), beforeEach: onSystem("darwin") };

/**
 * Off a Mac (Windows here; Linux is drawn the same): the keys are Ctrl chords, the menu button (☰) opens the app's
 * menus, which the window shows in no menu bar there, and the bar keeps room at its right for
 * the system's window controls, which the window draws over it there (`pr-window-controls`; in an ordinary browser,
 * which has no such controls, the room is the bar's own).
 */
export const TitleBarOffMac: Story = { ...bar("Ctrl+T"), beforeEach: onSystem("win32") };

/** On a remote environment with the side bar open: the clickable environment pill identifies the machine and opens the machine menu. */
export const TitleBarWithRemoteEnvironment: Story = {
	args: { local: true },
	parameters: { layout: "fullscreen" },
	beforeEach: onSystem("darwin"),
	render: () => {
		store.local = true;
		store.sidebar = true;
		store.prefs = { ...store.prefs, hosts: ["me@build-box", "studio"], use: "me@build-box" };
		store.service = { status: "ready", mode: "on build-box", started: false, home: "build-box:~/.pine", version: "0.23.0", from: "ssh me@build-box", host: "me@build-box", label: "build-box" };
		store.connected = true;
		return (
			<SidebarProvider className="min-h-0 w-full" open={true}>
				<div className="flex w-full flex-col bg-muted">
					<TitleBar />
				</div>
			</SidebarProvider>
		);
	},
	play: async ({ canvas, userEvent }) => {
		const pill = canvas.getByRole("button", { name: /Environment: build-box/ });
		await expect(pill).toBeVisible();
		await userEvent.click(pill);
		await expect(await within(document.body).findByRole("menuitemradio", { name: "me@build-box" })).toBeVisible();
	},
};

/** The bar with tabs: stock tabs, one stop for the keyboard, where the arrows go from tab to tab and Enter brings one to the front. */
export const TitleBarWithTabs: Story = {
	args: { local: true },
	parameters: { layout: "fullscreen" },
	beforeEach: onSystem("darwin"),
	render: () => {
		store.local = true;
		store.tabs = [new Tab("chat", "main", "main"), new Tab("events", "events", ""), new Tab("settings", "settings", "")];
		store.active = store.tabs[0];
		return (
			<SidebarProvider className="min-h-0 w-full" open={false}>
				<div className="flex w-full flex-col bg-muted">
					<TitleBar />
				</div>
			</SidebarProvider>
		);
	},
	play: async ({ canvas, userEvent }) => {
		const tabs = canvas.getAllByRole("tab");
		await expect(tabs).toHaveLength(3);
		await expect(tabs[0]).toHaveAttribute("data-active");
		tabs[0].focus();
		await userEvent.keyboard("{ArrowRight}{Enter}");
		await waitFor(() => expect(canvas.getAllByRole("tab")[1]).toHaveAttribute("data-active"));
	},
};

// The side bar itself, with agents as the daemon would list them. Its Conversations lens lists every agent's
// conversations or those of the agents its picker names: by agent (each agent's own groups), by time, or in one list.

const agent = (id: string, description: string, main = false): AgentInfo => ({ id, main, description, workspace: `/home/agents/${id}`, model: "claude-sonnet", mode: "safe", thinking: "medium", delegates: [] });
const AGENTS = [agent("main", "Administers pine and is the one to ask", true), agent("scout", "Looks things up on the web"), agent("books", "Keeps the books")];
const HOUR = 3_600_000;
const said = (session: string, hoursAgo: number, more: Partial<Conversation> = {}): Conversation => ({ session, tasks: 4, last: Date.now() - hoursAgo * HOUR, pinned: false, open: false, ...more });
const tree = (name: string, repo: string) => ({ branch: `pine/${name}`, base: "main", path: `${repo}/.pine/worktrees/${name}`, repo });

/** In a phone-wide window the side bar is a sheet, closed until it is asked for: opened here, so that the snapshot shows it. */
function Opened() {
	const { isMobile, setOpenMobile } = useSidebar();
	useEffect(() => void (isMobile && setOpenMobile(true)), [isMobile, setOpenMobile]);
	return null;
}

/** The Conversations lens's filters: none pressed, every agent, and how it is grouped until a way is picked. */
const conversations = (patch: Partial<LensFilters["all"]> = {}): Partial<LensFilters> => ({ all: { ...defaultLensFilters().all, ...patch } });

/** A request of an agent's that waits for the owner, in a tab of that agent's: what makes it "need you". */
function waiting(agent: string): Tab {
	const tab = new Tab("chat", agent, "main");
	tab.approvals.set("story-approval", { req: { id: "story-approval", agent } } as never);
	return tab;
}

function Side({ conversations, working = [], lens = "all", filters, tabs = [], folded = [] }: { conversations: Record<string, Conversation[]>; working?: string[]; lens?: Lens; filters?: Partial<LensFilters>; tabs?: Tab[]; folded?: string[] }) {
	store.local = true;
	store.service = { status: "ready", mode: "started here", started: true, home: "~/.pine", version: "0.23.0" } as typeof store.service;
	store.connected = true;
	store.agents = AGENTS;
	// Every agent's conversations are loaded, and what was said: no skeleton here.
	store.conversations = new Map(AGENTS.map((a) => [a.id, conversations[a.id] ?? []]));
	store.titled = true;
	store.groups = new Map([["books", { order: "recent", groups: conversations.books?.some((c) => c.group) ? [{ name: "Taxes", conversations: 2 }] : [] }]]);
	store.busy = new Map(working.map((key) => [key, new Set([1])]));
	store.folded = new Set();
	store.foldedSections = new Set(folded);
	store.tabs = tabs;
	store.lens = lens;
	store.lensFilters = { ...defaultLensFilters(), ...filters };
	store.lensPins = new Set();
	return (
		<SidebarProvider className="h-140 min-h-0 w-72 rounded-lg border bg-sidebar">
			<Opened />
			<Sidebar />
		</SidebarProvider>
	);
}

const side = { args: { local: true }, parameters: { layout: "centered" } } as const;

/** One agent picked: its list as the owner grouped it (a group, the others), under no heading; by agent, the default for one. */
export const OneAgentByAgent: Story = {
	...side,
	render: () => (
		<Side
			filters={conversations({ agents: ["books"] })}
			conversations={{
				main: [said("main", 2), said("release notes", 5), said("the okapi invoice", 30, { pinned: true })],
				scout: [said("main", 1)],
				books: [said("main", 50), said("vat 2026", 3, { group: "Taxes" }), said("receipts", 26, { group: "Taxes" }), said("payroll", 8)],
			}}
			working={["books:vat 2026"]}
		/>
	),
	play: async () => {
		await waitFor(() => expect(document.querySelector("[data-slot=lens-scope]")).toHaveAttribute("data-value", "books"));
		await expect(document.querySelector("[data-slot=lens-list]")).toHaveAttribute("data-group-by", "agent");
		await expect(document.querySelector("[data-slot=sidebar-agent-conversations]")).toHaveAttribute("data-agent", "books");
		await expect(document.querySelectorAll("[data-slot=conversation-group]")).toHaveLength(1);
		await expect(document.querySelectorAll("[data-slot=sidebar-menu-button][data-agent]:not([data-agent=books])")).toHaveLength(0);
		// No heading: the picker names the agent; no avatar at the rows' end either; the default is not marked as a pick.
		await expect(document.querySelector("[data-slot=lens-list] [data-slot=sidebar-group-label]")).toBeNull();
		await expect(document.querySelector("[data-slot=lens-list] [data-session] [data-slot=avatar]")).toBeNull();
		await expect(document.querySelector("[data-lens-action=group-by]")).not.toHaveAttribute("data-active");
		// Rows are dragged between groups here.
		await expect(document.querySelector("[data-slot=sidebar-menu-item][data-session=payroll]")).toHaveAttribute("draggable", "true");
	},
};

/** The picker open with one agent picked: every agent with what it calls for, that agent's actions, and New agent. */
export const PickerOpenOneAgent: Story = {
	...side,
	render: () => <Side filters={conversations({ agents: ["main"] })} conversations={{ main: [said("main", 2)], scout: [said("main", 0)], books: [said("main", 50)] }} working={["scout:main"]} />,
	play: async ({ userEvent }) => {
		await userEvent.click(await within(document.body).findByRole("button", { name: /main: show other agents' conversations/ }));
		await waitFor(() => expect(document.querySelectorAll("[data-slot=agent-option]")).toHaveLength(3));
		await expect(document.querySelector("[data-slot=agent-option][data-agent=scout]")).toHaveAttribute("data-standing", "working");
		await expect([...document.querySelectorAll("[data-agent-action]")].map((x) => x.getAttribute("data-agent-action"))).toEqual(["rename", "color", "settings"]);
		await expect(document.querySelector("[data-action=new-agent]")).not.toBeNull();
	},
};

/** The picker open while scout needs you and books works: no Activity group, each agent once in its order, with its mark. */
export const PickerActivity: Story = {
	...side,
	render: () => <Side filters={conversations({ agents: ["main"] })} conversations={{ main: [said("main", 2)], scout: [said("main", 1)], books: [said("main", 0)] }} working={["books:main"]} tabs={[waiting("scout")]} />,
	play: async ({ userEvent }) => {
		await userEvent.click(await within(document.body).findByRole("button", { name: /main: show other agents' conversations/ }));
		await waitFor(() => expect(document.querySelector("[data-slot=agent-option][data-agent=scout]")).not.toBeNull());
		await expect(document.querySelector("[data-slot=agent-activity]")).toBeNull();
		await expect(new Set([...document.querySelectorAll("[data-slot=agent-option]")].map((x) => x.getAttribute("data-agent")))).toEqual(new Set(["main", "scout", "books"]));
		await expect(document.querySelector("[data-slot=agent-option][data-agent=scout]")).toHaveAttribute("data-standing", "waits");
	},
};

/** One agent picked, its `+` open: a new conversation and a group for that agent, and the order. */
export const ConversationsActionsOpen: Story = {
	...side,
	render: () => <Side filters={conversations({ agents: ["books"] })} conversations={{ main: [said("main", 2)], books: [said("main", 50), said("vat 2026", 3, { group: "Taxes" }), said("payroll", 8)] }} />,
	play: async ({ userEvent }) => {
		await userEvent.click(await within(document.body).findByRole("button", { name: /Conversations with books/ }));
		await waitFor(() => expect(document.querySelector("[data-agent-action=recent]")).toHaveAttribute("aria-checked", "true"));
		await expect([...document.querySelectorAll("[role=menuitem][data-lens-action]")].map((x) => [x.getAttribute("data-lens-action"), x.textContent])).toEqual([["new", "New conversation with books"], ["group", "New Group…"]]);
		await expect(document.querySelector("[role=menuitem][data-lens-action=new]")).toHaveAttribute("data-agent", "books");
	},
};

/** Every agent, the `+` open: each item opens a submenu of the agents, those at work first. */
export const ConversationsActionsMany: Story = {
	...side,
	render: () => <Side conversations={MANY} working={["books:vat 2026"]} />,
	play: async ({ userEvent }) => {
		await userEvent.click(await within(document.body).findByRole("button", { name: "New conversation or group" }));
		const sub = await waitFor(() => document.querySelector<HTMLElement>("[data-lens-action=new][aria-haspopup]") ?? Promise.reject(new Error("no submenu")));
		await expect(sub).toHaveTextContent("New conversation with…");
		await userEvent.click(sub);
		await waitFor(() => expect([...document.querySelectorAll("[role=menuitem][data-agent]")].map((x) => x.getAttribute("data-agent"))).toEqual(["books", "main", "scout"]));
		await expect(document.querySelector("[data-agent-action=recent]")).toBeNull();
	},
};

/** Projects, two agents picked, the `+` open: Open a folder with… opens a submenu of the two; New conversation in… lists the projects. */
export const ProjectsActionsMany: Story = {
	...side,
	render: () => <Side lens="projects" conversations={MANY} filters={{ projects: { agents: ["main", "scout"], filters: [] } }} />,
	play: async ({ userEvent }) => {
		await userEvent.click(await within(document.body).findByRole("button", { name: "Open a folder or a project" }));
		const open = await waitFor(() => document.querySelector<HTMLElement>("[data-lens-action=open-folder][aria-haspopup]") ?? Promise.reject(new Error("no submenu")));
		await userEvent.click(open);
		await waitFor(() => expect([...document.querySelectorAll("[role=menuitem][data-agent]")].map((x) => x.getAttribute("data-agent"))).toEqual(["main", "scout"]));
		await expect(document.querySelector("[data-lens-action=in-project]")).toHaveTextContent("New conversation in…");
	},
};

/** Under the picker, who needs you (scout, its red dot) then who works (books, its muted dot); a click shows that agent alone. */
export const ActivityRowShown: Story = {
	...side,
	render: () => <Side filters={conversations({ agents: ["main"] })} conversations={{ main: [said("main", 2)], scout: [said("main", 1)], books: [said("main", 0)] }} working={["books:main"]} tabs={[waiting("scout")]} />,
	play: async ({ userEvent }) => {
		await waitFor(() => expect([...document.querySelectorAll("[data-slot=activity-row] > [data-standing]")].map((x) => [x.getAttribute("data-agent"), x.getAttribute("data-standing")])).toEqual([["scout", "waits"], ["books", "working"]]));
		await expect(within(document.body).getByRole("button", { name: "scout · needs you" })).toBeInTheDocument();
		await expect(document.querySelectorAll("[data-slot=activity-row] [data-slot=avatar-badge]")).toHaveLength(2);
		await userEvent.click(within(document.body).getByRole("button", { name: "books · working" }));
		await waitFor(() => expect(document.querySelector("[data-slot=lens-scope]")).toHaveAttribute("data-value", "books"));
		await expect([...document.querySelectorAll("[data-slot=activity-row] > [data-standing]")].map((x) => x.getAttribute("data-agent"))).toEqual(["scout"]);
	},
};

/** The activity row at rest, every agent listed: scout needs you, books works. */
export const ActivityRowAtRest: Story = {
	...side,
	render: () => <Side conversations={MANY} working={["books:vat 2026"]} tabs={[waiting("scout")]} />,
	play: async () => {
		await waitFor(() => expect(document.querySelectorAll("[data-slot=activity-row] > [data-standing]")).toHaveLength(2));
	},
};

/** Nobody at work, nobody waiting: no activity row, and no gap for it. */
export const ActivityRowNone: Story = {
	...side,
	render: () => <Side conversations={{ main: [said("main", 2)] }} />,
	play: async () => {
		await waitFor(() => expect(document.querySelector("[data-slot=lens-scope]")).not.toBeNull());
		await expect(document.querySelector("[data-slot=activity-row]")).toBeNull();
	},
};

const MANY = {
	main: [said("main", 2), said("release notes", 5, { folder: "/home/me/dev/pine" }), said("lens switcher", 1, { folder: "/home/me/dev/pine", worktree: tree("lens-proto", "/home/me/dev/pine") }), said("the okapi invoice", 30, { pinned: true })],
	scout: [said("main", 1), said("manifest v3 perms", 28, { folder: "/home/me/dev/zen-ext", worktree: tree("mv3-perms", "/home/me/dev/zen-ext") }), said("tauri spike", 400, { folder: "/home/me/dev/pine", worktree: tree("tauri-spike", "/home/me/dev/pine") })],
	books: [said("main", 50), said("vat 2026", 3, { group: "Taxes" }), said("receipts", 26, { group: "Taxes" }), said("payroll", 8, { folder: "/home/me/Documents/finance" })],
};

export const LensAll: Story = {
	...side,
	render: () => <Side lens="all" conversations={MANY} working={["books:vat 2026"]} />,
	play: async () => {
		await waitFor(() => expect(document.querySelector("[data-slot=lens-section][data-section=pinned]")).not.toBeNull());
		await expect(document.querySelectorAll("[data-slot=lens-list] [data-slot=sidebar-menu-item][data-session]")).toHaveLength(11);
		// No chips: the toolbar is +, then Filter and Group by; Search is in the top row, beside the side bar's button.
		await expect(document.querySelector("[data-slot=lens-chips]")).toBeNull();
		await expect([...document.querySelectorAll("[data-slot=lens-toolbar] [data-lens-action]")].map((x) => x.getAttribute("data-lens-action"))).toEqual(["conversation", "filter", "group-by"]);
		await expect(document.querySelector("[data-lens-action=filter]")).not.toHaveAttribute("data-active");
		await expect(document.querySelector("[data-slot=sidebar-header] [data-slot=sidebar-search]")).toHaveAccessibleName("Search");
		// Every agent picked: by time, the default for several; each row says whose it is with an avatar at its end.
		await expect(document.querySelector("[data-slot=lens-scope]")).not.toHaveAttribute("data-value");
		await expect(document.querySelectorAll("[data-slot=lens-list] [data-slot=sidebar-menu-item][data-session] [data-slot=avatar]")).toHaveLength(11);
		// A title stays on one line, the avatar after it notwithstanding; a conversation in a folder is still a message.
		for (const title of document.querySelectorAll("[data-slot=lens-list] [data-session] > [data-session] > span.flex-1")) await expect(getComputedStyle(title).whiteSpace).toBe("nowrap");
		await expect(document.querySelector("[data-slot=lens-list] [data-session] .lucide-folder")).toBeNull();
	},
};

export const LensAllWorking: Story = {
	...side,
	render: () => <Side lens="all" conversations={MANY} working={["books:vat 2026"]} filters={conversations({ filters: ["working"] })} />,
	play: async () => {
		await waitFor(() => expect(document.querySelectorAll("[data-slot=lens-list] [data-slot=sidebar-menu-item][data-session]")).toHaveLength(1));
		await expect(document.querySelector("[data-lens-action=filter]")).toHaveAttribute("data-value", "working");
		await expect(document.querySelector("[data-lens-action=filter]")).toHaveAttribute("data-active");
	},
};

/**
 * Every agent, grouped by agent: a section for each, main first, named with its avatar, and in it that agent's own
 * groups as one agent's list draws them; the rows no longer name it.
 */
export const LensAllByAgent: Story = {
	...side,
	render: () => <Side lens="all" conversations={MANY} filters={conversations({ groupBy: "agent" })} />,
	play: async () => {
		await waitFor(() => expect(document.querySelector("[data-slot=lens-list]")).toHaveAttribute("data-group-by", "agent"));
		await expect([...document.querySelectorAll("[data-slot=lens-section]")].map((x) => x.getAttribute("data-section"))).toEqual(["agent:main", "agent:books", "agent:scout"]);
		await expect(document.querySelectorAll("[data-slot=lens-section] [data-slot=sidebar-group-label] [data-slot=avatar]")).toHaveLength(3);
		await expect(document.querySelectorAll("[data-slot=lens-section][data-section='agent:books'] [data-slot=conversation-group]")).toHaveLength(1);
		await expect(document.querySelectorAll("[data-slot=lens-list] [data-slot=sidebar-menu-item][data-session]")).toHaveLength(11);
		await expect(document.querySelector("[data-slot=lens-list] [data-slot=sidebar-menu-item][data-session] [data-slot=avatar]")).toBeNull();
		// Not the default: the button stands active, as a pressed chip does.
		await expect(document.querySelector("[data-lens-action=group-by]")).toHaveAttribute("data-active");
	},
};

/** All, grouped by nothing: one list, the newest first, with no section label. */
export const LensAllUngrouped: Story = {
	...side,
	render: () => <Side lens="all" conversations={MANY} filters={conversations({ groupBy: "none" })} />,
	play: async () => {
		await waitFor(() => expect(document.querySelectorAll("[data-slot=lens-section]")).toHaveLength(1));
		await expect(document.querySelector("[data-slot=lens-section] [data-slot=sidebar-group-label]")).toBeNull();
		await expect(document.querySelectorAll("[data-slot=lens-list] [data-slot=sidebar-menu-item][data-session]")).toHaveLength(11);
	},
};

/** The group-by menu of the Conversations lens, open: Agent, Time and None, Time picked (the default for every agent). */
export const LensAllGroupByMenu: Story = {
	...side,
	render: () => <Side lens="all" conversations={MANY} />,
	play: async ({ userEvent }) => {
		const button = await waitFor(() => document.querySelector<HTMLElement>("[data-lens-action=group-by]") ?? Promise.reject(new Error("no group-by button")));
		await expect(button).not.toHaveAttribute("data-active");
		await userEvent.click(button);
		await waitFor(() => expect([...document.querySelectorAll("[data-group-by][role=menuitemradio]")].map((x) => x.getAttribute("data-group-by"))).toEqual(["agent", "time", "none"]));
		await expect(document.querySelector("[role=menuitemradio][data-group-by=time]")).toHaveAttribute("aria-checked", "true");
	},
};

/** One agent picked, grouped by time by the owner's pick: the scope shows that agent, and the rows no longer name it. */
export const LensAllOneAgent: Story = {
	...side,
	render: () => <Side lens="all" conversations={MANY} filters={conversations({ agents: ["main"], groupBy: "time" })} />,
	play: async () => {
		await waitFor(() => expect(document.querySelector("[data-slot=lens-scope]")).toHaveAttribute("data-value", "main"));
		await expect(document.querySelectorAll("[data-slot=lens-list] [data-slot=sidebar-menu-item][data-session]")).toHaveLength(4);
		await expect(document.querySelector("[data-slot=lens-list] [data-slot=avatar]")).toBeNull();
	},
};

/** Two agents picked: their avatars on the scope, by time, and each row still says whose it is. */
export const LensAllTwoAgents: Story = {
	...side,
	render: () => <Side lens="all" conversations={MANY} filters={conversations({ agents: ["main", "books"] })} />,
	play: async () => {
		await waitFor(() => expect(document.querySelector("[data-slot=lens-scope]")).toHaveAttribute("data-value", "main,books"));
		await expect(document.querySelectorAll("[data-slot=lens-list] [data-slot=sidebar-menu-item][data-session]")).toHaveLength(8);
		await expect(document.querySelectorAll("[data-slot=lens-list] [data-slot=avatar]")).toHaveLength(8);
	},
};

/**
 * Projects by folder: each project a section, as every lens draws its sections, named after its folder, with its
 * menu (new conversation, new worktree, pin) as the group's action; its worktrees and conversations under it.
 */
export const LensProjects: Story = {
	...side,
	render: () => <Side lens="projects" conversations={MANY} />,
	play: async () => {
		const projects = () => [...document.querySelectorAll("[data-slot=lens-section][data-folder]")];
		await waitFor(() => expect(projects()).toHaveLength(3));
		await expect(document.querySelector("[data-slot=project]")).toBeNull();
		await expect(document.querySelector('[data-slot=lens-section][data-folder=""]')).toBeNull();
		await expect(projects().map((x) => x.querySelector("[data-slot=sidebar-group-label]")?.textContent)).toEqual(["pine", "zen-ext", "finance"]);
		await expect(document.querySelector('[data-folder="/home/me/dev/pine"] [data-slot=sidebar-group-label]')).toHaveAttribute("title", "/home/me/dev/pine: 3 conversations");
		await expect(document.querySelectorAll('[data-folder="/home/me/dev/pine"] [data-slot=worktree-line]')).toHaveLength(2);
		await expect(document.querySelectorAll("[data-slot=lens-section][data-folder] [data-slot=sidebar-group-action]")).toHaveLength(3);
		await expect(document.querySelector("[data-slot=lens-scope]")).not.toBeNull();
		await expect(document.querySelector("[data-slot=lens-toolbar] [data-lens-action=filter]")).not.toBeNull();
		// The conversations in a project are messages, not folders again.
		await expect(document.querySelector("[data-slot=lens-list] [data-session] .lucide-folder")).toBeNull();
	},
};

/** A project's section folded by its label (Enter where the keyboard is on it): its rows go, its label stays; Enter again brings them back. */
export const LensProjectsFolded: Story = {
	...side,
	render: () => <Side lens="projects" conversations={MANY} />,
	play: async ({ userEvent }) => {
		const label = await waitFor(() => document.querySelector<HTMLElement>('[data-folder="/home/me/dev/pine"] [data-slot=sidebar-group-label]') ?? Promise.reject(new Error("no project label")));
		await expect(label).toHaveAttribute("aria-expanded", "true");
		label.focus();
		await userEvent.keyboard("{Enter}");
		await waitFor(() => expect(label).toHaveAttribute("aria-expanded", "false"));
		await expect(document.querySelector('[data-folder="/home/me/dev/pine"] [data-slot=worktree-line]')).toBeNull();
		await expect(document.querySelectorAll("[data-slot=lens-section][data-folder] [data-slot=worktree-line]")).toHaveLength(1);
		await userEvent.keyboard("{Enter}");
		await waitFor(() => expect(document.querySelectorAll('[data-folder="/home/me/dev/pine"] [data-slot=worktree-line]')).toHaveLength(2));
	},
};

/** Conversations by time with Today folded: its label with a chevron, nothing under it; the other days as they were. */
export const LensAllFolded: Story = {
	...side,
	render: () => <Side lens="all" conversations={MANY} folded={["all|today"]} />,
	play: async () => {
		await waitFor(() => expect(document.querySelector("[data-slot=lens-section][data-section=today]")).toHaveAttribute("data-state", "closed"));
		await expect(document.querySelector("[data-section=today] [data-slot=sidebar-group-label]")).toHaveAttribute("aria-expanded", "false");
		await expect(document.querySelector("[data-section=today] [data-session]")).toBeNull();
		await expect(document.querySelector("[data-section=pinned]")).toHaveAttribute("data-state", "open");
	},
};

/** Projects by agent: a section for each agent, main first, with its projects drawn as by folder; no avatar at the rows' end. */
export const LensProjectsByAgent: Story = {
	...side,
	render: () => <Side lens="projects" conversations={MANY} filters={{ projects: { agents: [], filters: [], groupBy: "agent" } }} />,
	play: async () => {
		await waitFor(() => expect(document.querySelector("[data-slot=lens-list]")).toHaveAttribute("data-group-by", "agent"));
		await expect([...document.querySelectorAll("[data-slot=lens-section]")].map((x) => x.getAttribute("data-section"))).toEqual(["agent:main", "agent:books", "agent:scout"]);
		await expect(document.querySelectorAll("[data-slot=lens-section][data-section='agent:scout'] [data-slot=project]")).toHaveLength(2);
		await expect(document.querySelector("[data-slot=lens-list] [data-session] [data-slot=avatar]")).toBeNull();
		await expect(document.querySelector("[data-lens-action=group-by]")).toHaveAttribute("data-active");
	},
};

/** Projects with one agent picked after Agent was: drawn by folder, and its menu offers Folder alone. */
export const LensProjectsOneAgent: Story = {
	...side,
	render: () => <Side lens="projects" conversations={MANY} filters={{ projects: { agents: ["scout"], filters: [], groupBy: "agent" } }} />,
	play: async ({ userEvent }) => {
		await waitFor(() => expect(document.querySelector("[data-slot=lens-list]")).toHaveAttribute("data-group-by", "folder"));
		await expect(document.querySelector("[data-slot=lens-section][data-section^=agent]")).toBeNull();
		await userEvent.click(document.querySelector<HTMLElement>("[data-lens-action=group-by]")!);
		await waitFor(() => expect([...document.querySelectorAll("[role=menuitemradio]")].map((x) => x.getAttribute("data-group-by"))).toEqual(["folder"]));
		await expect(document.querySelector("[role=menuitemradio][data-group-by=folder]")).toHaveAttribute("aria-checked", "true");
	},
};

/** Conversations with one agent picked: its group-by menu calls Agent Groups, checked, the default for one agent. */
export const LensOneAgentGroupByMenu: Story = {
	...side,
	render: () => <Side filters={conversations({ agents: ["books"] })} conversations={MANY} />,
	play: async ({ userEvent }) => {
		await userEvent.click(await waitFor(() => document.querySelector<HTMLElement>("[data-lens-action=group-by]") ?? Promise.reject(new Error("no group-by button"))));
		await waitFor(() => expect([...document.querySelectorAll("[role=menuitemradio]")].map((x) => x.textContent)).toEqual(["Groups", "Time", "None"]));
		await expect(document.querySelector("[role=menuitemradio][data-group-by=agent]")).toHaveAttribute("aria-checked", "true");
	},
};

/** The Filter menu open: Unread, Working, Pinned, each with how many of the listed conversations it keeps. */
export const LensAllFilterMenu: Story = {
	...side,
	render: () => <Side lens="all" conversations={MANY} working={["books:vat 2026"]} />,
	play: async ({ userEvent }) => {
		await userEvent.click(await waitFor(() => document.querySelector<HTMLElement>("[data-lens-action=filter]") ?? Promise.reject(new Error("no filter button"))));
		await waitFor(() => expect([...document.querySelectorAll("[role=menuitemcheckbox]")].map((x) => x.getAttribute("data-filter"))).toEqual(["unread", "working", "pinned"]));
		await expect(document.querySelector("[role=menuitemcheckbox][data-filter=working] [data-slot=dropdown-menu-shortcut]")).toHaveTextContent("1");
		await expect(document.querySelector("[role=menuitemcheckbox][data-filter=pinned] [data-slot=dropdown-menu-shortcut]")).toHaveTextContent("1");
		await expect(document.querySelector("[data-lens-action=clear-filters]")).toBeNull();
	},
};

/** Two filters on: the button stands active and says 2, and the menu offers Clear filters. */
export const LensAllFiltersOn: Story = {
	...side,
	render: () => <Side lens="all" conversations={MANY} working={["books:vat 2026"]} filters={conversations({ filters: ["unread", "working"] })} />,
	play: async ({ userEvent }) => {
		const button = await waitFor(() => document.querySelector<HTMLElement>("[data-lens-action=filter]") ?? Promise.reject(new Error("no filter button")));
		await expect(button).toHaveAttribute("data-active");
		await expect(button.querySelector("[data-slot=filter-count]")).toHaveTextContent("2");
		await userEvent.click(button);
		await waitFor(() => expect(document.querySelector("[data-lens-action=clear-filters]")).not.toBeNull());
	},
};

/** Projects with Working: only the project with a conversation at work, and in it only that conversation. */
export const LensProjectsWorking: Story = {
	...side,
	render: () => <Side lens="projects" conversations={MANY} working={["books:payroll"]} filters={{ projects: { agents: [], filters: ["working"] } }} />,
	play: async () => {
		await waitFor(() => expect([...document.querySelectorAll("[data-slot=lens-section][data-folder]")].map((x) => x.getAttribute("data-folder"))).toEqual(["/home/me/Documents/finance"]));
		await expect([...document.querySelectorAll("[data-slot=lens-list] [data-session]")].map((x) => x.getAttribute("data-session"))).toContain("payroll");
	},
};

/** What the daemon answers about automations in these stories: two sources, two schedules, a route of scout's own. */
const AUTOMATIONS: Record<string, unknown> = {
	"/sources": [
		{ name: "inbox", scope: "global", type: "mail", trust: "untrusted", running: true, subscribers: ["all agents"], topic: "source/inbox", events: 3 },
		{ name: "news", scope: "global", type: "feed", trust: "untrusted", running: true, subscribers: ["scout", "books/digest"], topic: "source/news", events: 9 },
	],
	"/schedules": [
		{ name: "morning", scope: "global", when: "every day at 07:00", task: "Read the mail", topic: "schedule/morning" },
		{ name: "taxes", scope: "books", when: "every month", task: "File the VAT", topic: "schedule/taxes" },
	],
	"/routes": [{ name: "door", on: ["source/door"], agent: "scout", of: "scout" }],
};

/** The daemon answers the automations above, and nothing else. */
const answersAutomations = () => {
	const call = window.pine.call;
	window.pine.call = async (method: string, url: string, body?: unknown) => (url in AUTOMATIONS ? { ok: true, status: 200, data: AUTOMATIONS[url] } : call(method as never, url, body));
	return () => void (window.pine.call = call);
};

/** Automations by kind, its default: Sources, Schedules, Routes, each with how many. */
export const LensAutomations: Story = {
	...side,
	beforeEach: answersAutomations,
	render: () => <Side lens="automations" conversations={MANY} />,
	play: async () => {
		await waitFor(() => expect([...document.querySelectorAll("[data-slot=lens-section]")].map((x) => x.getAttribute("data-section")).filter((x) => x !== "woke")).toEqual(["sources", "schedules", "routes"]));
		await expect(document.querySelector("[data-slot=lens-list]")).toHaveAttribute("data-group-by", "kind");
		await expect(document.querySelector("[data-lens-action=group-by]")).not.toHaveAttribute("data-active");
	},
};

/** Automations by agent: All agents first with its own avatar, then each agent; the news source under both agents it is for. */
export const LensAutomationsByAgent: Story = {
	...side,
	beforeEach: answersAutomations,
	render: () => <Side lens="automations" conversations={MANY} filters={{ automations: { agents: [], filters: [], groupBy: "agent" } }} />,
	play: async () => {
		await waitFor(() => expect([...document.querySelectorAll("[data-slot=lens-section]")].map((x) => x.getAttribute("data-section")).filter((x) => x !== "woke")).toEqual(["every", "agent:books", "agent:scout"]));
		await expect(document.querySelectorAll("[data-automation=source][data-name=news]")).toHaveLength(2);
		await expect(document.querySelector("[data-section=every] [data-slot=sidebar-group-label] [data-slot=avatar]")).not.toBeNull();
		await expect(document.querySelector("[data-lens-action=group-by]")).toHaveAttribute("data-active");
	},
};

/** Automations: no chips; its Filter menu has With errors alone. */
export const LensAutomationsFilterMenu: Story = {
	...side,
	beforeEach: answersAutomations,
	render: () => <Side lens="automations" conversations={MANY} />,
	play: async ({ userEvent }) => {
		await waitFor(() => expect(document.querySelector("[data-slot=lens-section][data-section=sources]")).not.toBeNull());
		await expect(document.querySelector("[data-slot=lens-chips]")).toBeNull();
		await userEvent.click(document.querySelector<HTMLElement>("[data-lens-action=filter]")!);
		await waitFor(() => expect([...document.querySelectorAll("[role=menuitemcheckbox]")].map((x) => x.getAttribute("data-filter"))).toEqual(["errors"]));
	},
};

/** Automations with books picked: what is books' and every agent's, the latter with the All agents avatar at its end; scout's route is gone. */
export const LensAutomationsScoped: Story = {
	...side,
	beforeEach: answersAutomations,
	render: () => <Side lens="automations" conversations={MANY} filters={{ automations: { agents: ["books"], filters: [] } }} />,
	play: async () => {
		await waitFor(() => expect(document.querySelector("[data-slot=lens-scope]")).toHaveAttribute("data-value", "books"));
		await waitFor(() => expect([...document.querySelectorAll("[data-automation]")].map((x) => x.getAttribute("data-name"))).toEqual(["inbox", "news", "morning", "taxes"]));
		await expect([...document.querySelectorAll("[data-automation] [data-slot=avatar]")].map((x) => x.closest("[data-automation]")!.getAttribute("data-name"))).toEqual(["inbox", "morning"]);
	},
};

/** A conversation's row in the side bar while the conversations load. */
export const ConversationRowSkeleton: Story = {
	args: { local: true },
	play: async () => {},
	render: () => (
		<SidebarProvider className="min-h-0 w-64">
			<SidebarMenu>
				<ConversationRow skeleton />
			</SidebarMenu>
		</SidebarProvider>
	),
};

/** An agent's conversations in the side bar while they load. */
export const AgentConversationsSkeleton: Story = {
	args: { local: true },
	play: async () => {},
	render: () => (
		<SidebarProvider className="min-h-0 w-64">
			<AgentConversations skeleton />
		</SidebarProvider>
	),
};
