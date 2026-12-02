// What pine has to tell or ask its owner at a start: something this version needs that is not here (the
// browser build of the web tools), something it offers (its extension for the owner's own browser), something
// that changed in pine's home while the owner was away (views of pine's that are new, a view of the owner's
// that was moved aside). One list, kept by the daemon, so that every UI reads the same list and an answer
// given in one holds in all of them.
//
// A notice is fixed text of pine's own, with values pine itself made (its version, the name of a view out of
// pine's own folder): never a word from an agent, an event or a page. It decides nothing and starts nothing.
// What a yes does, a UI does with the calls it has anyway; `action.do` names which, and a UI that does not
// know a name shows the text alone.
//
// A new thing of this kind is one more entry in `open()`, with a test in test/notices.test.ts:
// - needed: this pine lacks something until it is done. "Not now" holds until pine is another version.
// - offer:  something the owner may want. "Not now" holds for good; Settings still has it.
// - news:   something changed. It goes when the owner has seen it.
// A worktree that was left behind (a conversation was removed while its work was not merged) is news of
// that kind, told with a number and nothing else: no path and no name, which a conversation chose.
import fs from "node:fs";
import path from "node:path";
import { browserReady } from "./browser-build.ts";
import { type ChromeState, chromeState } from "./chrome.ts";
import { PINE_ROOT, type PineConfig } from "./config.ts";
import type { Kv } from "./store.ts";
import type { ViewNews } from "./views.ts";

export interface Notice {
	id: string;
	kind: "needed" | "offer" | "news";
	title: string;
	text: string;
	/** What a yes does, by a name the UIs know, and what its button says. */
	action?: { do: "fetch-browser" | "own-browser" | "views" | "storage"; label: string; url?: string };
	/** What does the same in a terminal. */
	terminal?: string;
	/** Only a UI on the computer pine runs on can do it: it is about that computer. */
	here?: boolean;
}

/** What `open()` goes by. A test hands its own. */
export interface NoticeFacts {
	version: string;
	/** Whether the browser build this pine drives is on this computer; nothing when it cannot be told. */
	browser: boolean | undefined;
	chrome: Pick<ChromeState, "browsers" | "connected" | "store">;
}

const IDS = ["browser", "own-browser", "views", "worktrees"] as const;
const LATER = "notice:later:";
const VIEWS = "notice:news:views";
const WORKTREES = "notice:news:worktrees";

const names = (list: string[]) => (list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`);

export class Notices {
	private cfg: PineConfig;
	private kv: Kv;
	/** What the list goes by: this computer and this pine. A test hands its own. */
	facts: () => Promise<NoticeFacts>;

	constructor(cfg: PineConfig, kv: Kv, facts?: () => Promise<NoticeFacts>) {
		this.cfg = cfg;
		this.kv = kv;
		this.facts = facts ?? (async () => ({ version: String(JSON.parse(fs.readFileSync(path.join(PINE_ROOT, "package.json"), "utf8")).version), browser: await browserReady(), chrome: chromeState(this.cfg) }));
	}

	/** What is open now, what is needed first. */
	async open(): Promise<Notice[]> {
		const f = await this.facts();
		const later = (id: string) => this.kv.get<string>(LATER + id);
		const out: Notice[] = [];
		if (f.browser === false && later("browser") !== f.version) {
			out.push({
				id: "browser",
				kind: "needed",
				title: "The browser for the web tools is not on this computer",
				text: "For pages that need a real browser, your agents use one that pine downloads. Each version of pine needs a specific browser build, and the build for this version is not here yet. Either it was never downloaded, or the one here belongs to an older pine. The download is about 600 MB and happens once. Until then the browser tools do not work, but web search and reading a page do.",
				action: { do: "fetch-browser", label: "Download" },
				terminal: "pine browser-install",
				here: true,
			});
		}
		if (f.chrome.store && f.chrome.browsers.length && !f.chrome.connected && later("own-browser") === undefined) {
			out.push({
				id: "own-browser",
				kind: "offer",
				title: "Let your agents use your browser",
				text: "Agents browse in a browser of pine's own, which has none of your logins and which some sites refuse. With the Pine extension they can also work in your Chrome, Brave or Edge: in a tab group of their own, in the tabs they open and the tabs you drag in. You can set this up later under Settings > General.",
				action: { do: "own-browser", label: "Get the extension", url: f.chrome.store },
				terminal: `pine chrome install, then add the extension to your browser: ${f.chrome.store}`,
				here: true,
			});
		}
		const views = this.kv.get<ViewNews>(VIEWS);
		if (views && (views.added?.length || views.kept?.length)) {
			const said: string[] = [];
			if (views.added?.length) said.push(views.added.length === 1 ? `pine has a new view: ${views.added[0]}.` : `pine has new views: ${names(views.added)}.`);
			for (const k of views.kept ?? []) said.push(`pine's view ${k.view} was updated. You had changed it, so your version is kept as ${k.as}.`);
			out.push({ id: "views", kind: "news", title: views.added?.length ? "New views" : "A view of yours was kept", text: `${said.join(" ")} You choose the view in the view's panel in the Pine app.`, action: { do: "views", label: "Show the view" } });
		}
		const left = this.kv.get<number>(WORKTREES);
		if (left) {
			out.push({
				id: "worktrees",
				kind: "news",
				title: left === 1 ? "A worktree was left behind" : `${left} worktrees were left behind`,
				text: `${left === 1 ? "A conversation that worked in a worktree was removed, and its work was not merged, so the worktree" : `${left} conversations that worked in a worktree were removed, and their work was not merged, so the worktrees`} stayed in your repository. pine removes ${left === 1 ? "it" : "each"} once that work is merged. Until then you can fold ${left === 1 ? "it" : "one"} (what is open is committed on its branch and the folder goes) or discard it under Settings > Storage, and set there after how many days pine folds one by itself.`,
				action: { do: "storage", label: "Show storage" },
				terminal: "pine storage",
			});
		}
		return out;
	}

	/**
	 * The owner's answer in a UI. "later": not now (until the next version for what is needed, for good for an
	 * offer). "seen": news was read. What was done needs no answer: it is not open any more.
	 */
	async answer(id: string, answer: string): Promise<Notice[]> {
		if (!(IDS as readonly string[]).includes(id)) throw new Error(`there is no notice "${id}". There are: ${IDS.join(", ")}`);
		if (answer !== "later" && answer !== "seen") throw new Error('answer is "later" or "seen"');
		if (id === "views") this.kv.forget(VIEWS);
		else if (id === "worktrees") this.kv.forget(WORKTREES);
		else this.kv.set(LATER + id, (await this.facts()).version);
		return this.open();
	}

	/** A conversation was removed and its worktree stayed, since its work is not merged: told until the owner has seen it. */
	worktreeLeft(): void {
		this.kv.set(WORKTREES, (this.kv.get<number>(WORKTREES) ?? 0) + 1);
	}

	/** No worktree is nobody's any more: there is nothing left to tell. */
	worktreesSettled(): void {
		if (this.kv.get<number>(WORKTREES)) this.kv.forget(WORKTREES);
	}

	/** A start gave this home views or moved one of the owner's aside: told until the owner has seen it. */
	views(news: ViewNews): void {
		if (!news.added.length && !news.kept.length) return;
		const had = this.kv.get<ViewNews>(VIEWS);
		const kept = [...(had?.kept ?? []), ...news.kept];
		this.kv.set(VIEWS, { added: [...new Set([...(had?.added ?? []), ...news.added])], kept: kept.filter((k, i) => kept.findIndex((x) => x.as === k.as) === i) });
	}
}
