import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ComponentProps } from "react";
import { expect, fn, within } from "storybook/test";
import { PaletteIcon, PencilLineIcon } from "lucide-react";
import { CommandGroup, CommandItem } from "@/components/ui/command";
import { SidebarMenu, SidebarMenuItem, SidebarProvider } from "@/components/ui/sidebar";
import { AgentScopePicker as ScopePicker } from "./agent-switcher.tsx";
import type { Standing } from "../standing.ts";

// Whose conversations a lens lists, at the top of the side bar: all agents, one, or several.
const AGENTS = [
	{ id: "main", main: true, description: "Administers pine and is the one to ask", model: "claude-sonnet" },
	{ id: "scout", color: "#e0805a", description: "Looks things up on the web", model: "claude-sonnet" },
	{ id: "books", model: "qwen3-8b" },
];

/** Fifty agents, a few of which call for something: the list scrolls, what is under it stays in reach. */
const MANY = [...AGENTS, ...Array.from({ length: 47 }, (_, i) => ({ id: `agent-${i + 1}`, model: "qwen3-8b" }))];
const MANY_STANDING = (id: string): Standing | undefined => ({ "agent-31": "waits", "agent-12": "working", "agent-40": "failed", books: "unread" } as Record<string, Standing>)[id];

function Scoped(args: ComponentProps<typeof ScopePicker>) {
	return (
		<SidebarProvider className="min-h-0 w-64">
			<SidebarMenu>
				<SidebarMenuItem>
					<ScopePicker {...args} />
				</SidebarMenuItem>
			</SidebarMenu>
		</SidebarProvider>
	);
}

const meta = {
	title: "Components/AgentScopePicker",
	component: ScopePicker,
	parameters: { layout: "centered" },
	args: { agents: AGENTS, picked: [], toggleKey: "meta", onPick: fn(), onToggle: fn() },
	render: (args) => <Scoped {...args} />,
} satisfies Meta<typeof ScopePicker>;
export default meta;
type Story = StoryObj<typeof meta>;

/** All agents first, then every agent with a plus to add it; without `onNewAgent` (the Projects lens), nothing under them. */
export const AgentScope: Story = {
	play: async ({ args, canvas, userEvent }) => {
		await expect(document.querySelector("[data-slot=lens-scope]")).not.toHaveAttribute("data-value");
		await userEvent.click(canvas.getByRole("button", { name: /All agents: show other agents' conversations/ }));
		await within(document.body).findByRole("combobox");
		await expect(document.querySelector("[data-slot=every-option]")).toHaveAttribute("data-checked", "true");
		await expect(document.querySelector("[data-slot=checkbox]")).toBeNull();
		await expect(document.querySelectorAll("[data-slot=agent-option]")).toHaveLength(3);
		await expect(document.querySelector("[data-action=new-agent]")).toBeNull();
		// Nothing under the list; All agents has no button of its own.
		await expect(document.querySelector("[data-slot=scope-hint]")).toBeNull();
		await expect(document.querySelector("[data-slot=every-option] [data-slot=button]")).toBeNull();
		// A click on a row's plus adds it and keeps the picker open; a plain click on a row picks that agent alone.
		await userEvent.click(within(document.body).getByRole("button", { name: "Add books" }));
		await expect(args.onToggle).toHaveBeenCalledWith("books");
		await expect(args.onPick).not.toHaveBeenCalled();
		// From the keyboard: the key with Return toggles the highlighted row, and the picker stays open.
		await userEvent.keyboard("main{Meta>}{Enter}{/Meta}");
		await expect(args.onToggle).toHaveBeenCalledWith("main");
		await expect(args.onPick).not.toHaveBeenCalled();
		await userEvent.clear(within(document.body).getByRole("combobox"));
		await userEvent.click(document.querySelector<HTMLElement>("[data-slot=agent-option][data-agent=scout]")!);
		await expect(args.onPick).toHaveBeenCalledWith("scout");
	},
};

/** A lens scoped to one agent: the button shows that agent. */
export const AgentScopeOne: Story = { ...AgentScope, args: { picked: ["scout"] }, play: async () => {
	await expect(document.querySelector("[data-slot=lens-scope]")).toHaveAttribute("data-value", "scout");
} };

/** Three agents picked, open: their avatars on the button, each checked, All agents not; a check takes one out. */
export const AgentScopeMany: Story = {
	...AgentScope,
	args: { picked: ["main", "scout", "books"] },
	play: async ({ args, canvas, userEvent }) => {
		await expect(document.querySelector("[data-slot=lens-scope] [data-slot=scope-avatars]")).not.toBeNull();
		await userEvent.click(canvas.getByRole("button", { name: /3 agents: show other agents' conversations/ }));
		await within(document.body).findByRole("combobox");
		await expect(document.querySelectorAll("[data-slot=agent-option][data-checked=true]")).toHaveLength(3);
		await expect(document.querySelector("[data-slot=every-option]")).toHaveAttribute("data-checked", "false");
		await userEvent.click(within(document.body).getByRole("button", { name: "Remove scout" }));
		await expect(args.onToggle).toHaveBeenCalledWith("scout");
		await expect(args.onPick).not.toHaveBeenCalled();
	},
};

/** Whether a button is drawn as the outline variant (its border and background) rather than ghost. */
const outlined = (button: HTMLElement) => button.className.split(" ").includes("border-border");

/** Opens the scope picker and puts the pointer on a row, which highlights it as cmdk does. */
async function hoverRow(canvas: { getByRole: (role: string, o: { name: RegExp }) => HTMLElement }, userEvent: { click: (e: Element) => Promise<void>; hover: (e: Element) => Promise<void> }, agent: string) {
	await userEvent.click(canvas.getByRole("button", { name: /show other agents' conversations/ }));
	await within(document.body).findByRole("combobox");
	const row = document.querySelector<HTMLElement>(`[data-slot=agent-option][data-agent=${agent}]`)!;
	await userEvent.hover(row);
	await expect(row).toHaveAttribute("data-selected", "true");
	return row;
}

/** The pointer on a row not picked: a small ghost plus at its end, the row's status beside it; elsewhere nothing at the end. */
export const AgentScopeAddHovered: Story = {
	...AgentScope,
	args: { picked: ["main"], toggleKey: "ctrl", standing: (id: string): Standing | undefined => (id === "scout" ? "working" : undefined) },
	play: async ({ canvas, userEvent }) => {
		const row = await hoverRow(canvas, userEvent, "scout");
		const plus = row.querySelector<HTMLElement>("[data-action=add-agent]")!;
		await expect(plus).toHaveAccessibleName("Add scout");
		// A ghost button on the highlighted row: no border, no background of its own.
		await expect(outlined(plus)).toBe(false);
	},
};

/** The pointer on a row picked: its check turns into a small minus, which takes it out. */
export const AgentScopeRemoveHovered: Story = {
	...AgentScope,
	args: { picked: ["main", "scout"] },
	play: async ({ canvas, userEvent }) => {
		const row = await hoverRow(canvas, userEvent, "scout");
		const minus = row.querySelector<HTMLElement>("[data-action=remove-agent]")!;
		await expect(minus).toHaveAccessibleName("Remove scout");
		await expect(outlined(minus)).toBe(false);
	},
};

/** The pointer on the plus itself: the button takes its outline (border and background), the row stays highlighted. */
export const AgentScopeToggleHovered: Story = {
	args: { picked: ["main"] },
	play: async ({ canvas, userEvent }) => {
		const row = await hoverRow(canvas, userEvent, "scout");
		const plus = row.querySelector<HTMLElement>("[data-action=add-agent]")!;
		await userEvent.hover(plus);
		await expect(outlined(plus)).toBe(true);
		await userEvent.unhover(plus);
		await expect(outlined(plus)).toBe(false);
	},
};

const ACTIONS = (close: () => void) => (
	<CommandGroup forceMount>
		<CommandItem forceMount value="rename" data-agent-action="rename" onSelect={close}><PencilLineIcon />Rename…</CommandItem>
		<CommandItem forceMount value="color" data-agent-action="color" onSelect={close}><PaletteIcon />Color…</CommandItem>
	</CommandGroup>
);

/** The Conversations lens with one agent picked, open: under the agents that agent's actions, then New agent. */
export const AgentScopeActions: Story = {
	args: { picked: ["scout"], onNewAgent: fn(), actions: ACTIONS, standing: (id: string): Standing | undefined => (id === "books" ? "working" : undefined) },
	play: async ({ args, canvas, userEvent }) => {
		await userEvent.click(canvas.getByRole("button", { name: /scout: show other agents' conversations/ }));
		await within(document.body).findByRole("combobox");
		await expect(document.querySelectorAll("[data-agent-action]")).toHaveLength(2);
		// A word that finds no action keeps them in reach.
		await userEvent.keyboard("books");
		await expect(document.querySelectorAll("[data-agent-action]")).toHaveLength(2);
		await userEvent.click(document.querySelector<HTMLElement>("[data-action=new-agent]")!);
		await expect(args.onNewAgent).toHaveBeenCalled();
	},
};

/** Several agents picked: no agent's actions, New agent alone under the list. */
export const AgentScopeActionsMany: Story = {
	args: { picked: ["scout", "books"], onNewAgent: fn(), actions: ACTIONS },
	play: async ({ canvas, userEvent }) => {
		await userEvent.click(canvas.getByRole("button", { name: /2 agents: show other agents' conversations/ }));
		await within(document.body).findByRole("combobox");
		await expect(document.querySelector("[data-agent-action]")).toBeNull();
		await expect(document.querySelector("[data-action=new-agent]")).not.toBeNull();
	},
};


/** Fifty agents: the ones that call for something come first, the list scrolls on its own, a word finds one, New agent stays. */
export const AgentScopeLongList: Story = {
	args: { agents: MANY, standing: MANY_STANDING, onNewAgent: fn() },
	play: async ({ canvas, userEvent }) => {
		await userEvent.click(canvas.getByRole("button", { name: /show other agents' conversations/ }));
		await within(document.body).findByRole("combobox");
		await expect(document.querySelector("[data-slot=agent-option]")).toHaveAttribute("data-agent", "agent-31");
		await userEvent.keyboard("agent-4");
		await expect(document.querySelector("[data-slot=agent-option][data-agent=main]")).toBeNull();
		await expect(document.querySelector("[data-action=new-agent]")).not.toBeNull();
	},
};
