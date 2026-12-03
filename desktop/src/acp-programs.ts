// Settings > Models > Agent Client Protocol as the page follows it: the programs installed, what the
// ACP Registry offers (read only when the owner asks: it is on the web), and what a program said when
// it was installed or asked again (its models, or that it needs a sign-in). The daemon does each step
// (src/acp-install.ts); here is what the page holds of it. No React: the section subscribes (`useModel`).
import { type AcpAnswer, type AcpAvailable, type AcpPrograms as Listed, api } from "./api.ts";
import { Model, store } from "./model.ts";
import { errText } from "./text.ts";

export type AcpStep = "install" | "refresh" | "remove";

export class AcpPrograms extends Model {
	/** What is installed, and whether anything can run here. Not there until it loaded. */
	list?: Listed;
	/** Why the list did not load. */
	error?: string;
	/** What can be installed, once the owner asked. */
	available?: AcpAvailable[];
	/** The registry is being read. */
	looking = false;
	/** Why the registry could not be read. */
	lookError?: string;
	/** The program a step is under way for. */
	busy?: { id: string; step: AcpStep };
	/** What each program said the last time it was installed or asked again, by its id. */
	answers = new Map<string, AcpAnswer>();

	async load(): Promise<void> {
		try {
			this.list = await api.acp();
			this.error = undefined;
		} catch (e) {
			this.error = errText(e);
		}
		this.touch();
	}

	/** What can be installed: asked of the registry now, since the owner asked. */
	async look(): Promise<void> {
		this.looking = true;
		this.lookError = undefined;
		this.touch();
		try {
			this.available = await api.acpAvailable();
		} catch (e) {
			this.lookError = errText(e);
		}
		this.looking = false;
		this.touch();
	}

	/** Install a program the owner confirmed. Its answer is kept (`answers`); nothing when it failed, which is said. */
	install(id: string): Promise<AcpAnswer | undefined> {
		return this.ask(id, "install", () => api.acpInstall(id));
	}

	/** Ask a program again for its models (after a sign-in, or when it has new ones). */
	refresh(id: string): Promise<AcpAnswer | undefined> {
		return this.ask(id, "refresh", () => api.acpRefresh(id));
	}

	/** Remove a program with its sign-in. The daemon refuses while something runs on it, and that is said. */
	async remove(id: string): Promise<boolean> {
		if (this.busy) return false;
		this.busy = { id, step: "remove" };
		this.touch();
		const done = await store.attempt(() => api.acpRemove(id));
		this.busy = undefined;
		if (done) {
			const name = this.list?.installed.find((p) => p.id === id)?.name ?? id;
			this.answers.delete(id);
			if (this.available) this.available = this.available.map((a) => (a.id === id ? { ...a, installed: undefined } : a));
			store.flash(`Removed ${name}.`);
		}
		await this.after();
		return Boolean(done);
	}

	private async ask(id: string, step: AcpStep, call: () => Promise<AcpAnswer>): Promise<AcpAnswer | undefined> {
		if (this.busy) return undefined;
		this.busy = { id, step };
		this.answers.delete(id);
		this.touch();
		const answer = await store.attempt(call);
		this.busy = undefined;
		if (answer) {
			this.answers.set(id, answer);
			if (this.available) this.available = this.available.map((a) => (a.id === id ? { ...a, installed: answer.version ?? a.version } : a));
		}
		await this.after();
		return answer;
	}

	/** The list again, and the agents, whose model may answer now (or no more). */
	private async after(): Promise<void> {
		await Promise.all([this.load(), store.refreshAgents()]);
	}
}
