// Settings > Models > Agent Client Protocol, without a window: what the page holds of the programs
// installed, what asking one again gives, and a removal the daemon refuses while an agent runs on it
// (src/acp-programs.ts, test/support/page.ts). The stand-in program of the root tests
// (test/support/acp-agent.mjs) is installed by its entry in the test home's acp/acp.json. What the
// daemon does with each call is tested at the root (test/acp.test.ts); here it is what the page keeps.
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { cannotRun } from "../../../src/acp.ts";
import { standInRegistry } from "../../../test/support/acp-registry.ts";
import { openPage } from "../support/page.ts";

const STANDIN = path.resolve(import.meta.dirname, "..", "..", "..", "test", "support", "acp-agent.mjs");
const skip = cannotRun();

/** acp.json with the stand-in as "standin", and one that ends as soon as it starts as "broken". */
const installed = {
	"acp/acp.json": JSON.stringify({
		harnesses: {
			standin: { name: "Stand-in", dir: path.dirname(STANDIN), command: process.execPath, args: [STANDIN], models: [{ id: "fast" }, { id: "smart" }] },
			broken: { name: "Broken", dir: path.dirname(STANDIN), command: process.execPath, args: ["-e", "process.exit(3)"] },
		},
	}),
};

test("the programs installed are listed with their models and who runs on them, and asking one again says so, keeping only a sign-in it needs", { skip }, async (t) => {
	const p = await openPage({ files: installed, agents: { main: {}, scout: { agent: { model: "acp-standin/fast" } } } });
	t.after(() => p.close());
	const { AcpPrograms } = await p.load<typeof import("../../src/acp-programs.ts")>("acp-programs.ts");
	const acp = new AcpPrograms();
	await acp.load();
	assert.equal(acp.error, undefined);
	assert.equal(acp.list?.cannot, undefined);
	const standin = acp.list!.installed.find((x) => x.id === "standin")!;
	assert.deepEqual(standin.models, ["acp-standin/default", "acp-standin/fast", "acp-standin/smart"]);
	assert.deepEqual(standin.users, ["scout"]);
	assert.equal(standin.running, false, "nothing has started it yet");
	assert.match(standin.login, /\bstandin\b/);

	// Asked again: its models, as it names them, and no sign-in to do.
	const answer = await acp.refresh("standin");
	assert.ok(answer, JSON.stringify(p.toasts));
	assert.deepEqual(answer.models, ["fast", "smart"]);
	assert.equal(answer.signIn, undefined);
	assert.equal(acp.answers.get("standin"), undefined, "nothing is left to do on its row");
	assert.ok(p.toasts.some((x) => /Stand-in/.test(String(x.title ?? x.description))), JSON.stringify(p.toasts));
	assert.equal(acp.busy, undefined);
	assert.ok(acp.list!.installed.some((x) => x.id === "standin"), "the list was asked again");

	// A program that does not answer: what it said is kept, with the command that signs it in.
	const broken = await acp.refresh("broken");
	assert.ok(broken?.signIn, JSON.stringify(broken));
	assert.match(broken.login, /\bbroken\b/);
	assert.equal(acp.answers.get("broken"), broken);

	// The registry, which is on the web, was never read.
	assert.equal(acp.available, undefined);
});

test("a program an agent runs on is not removed, and one nothing runs on is", { skip }, async (t) => {
	const p = await openPage({ files: installed, agents: { main: {}, scout: { agent: { model: "acp-standin/smart" } } } });
	t.after(() => p.close());
	const { AcpPrograms } = await p.load<typeof import("../../src/acp-programs.ts")>("acp-programs.ts");
	const acp = new AcpPrograms();
	await acp.load();
	assert.equal(await acp.remove("standin"), false);
	assert.ok(p.toasts.some((x) => x.type === "error" && /scout/.test(String(x.description))), JSON.stringify(p.toasts));
	assert.ok(acp.list!.installed.some((x) => x.id === "standin"), "still installed");

	assert.equal(await acp.remove("broken"), true);
	assert.deepEqual(acp.list!.installed.map((x) => x.id), ["standin"]);
	assert.equal(acp.busy, undefined);
});

test("an install shows how far its download is while it runs, and says when it is done", { skip }, async (t) => {
	const reg = await standInRegistry();
	t.after(() => reg.close());
	process.env.PINE_ACP_REGISTRY = reg.file;
	t.after(() => delete process.env.PINE_ACP_REGISTRY);
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	const { AcpPrograms, progressText, progressValue } = await p.load<typeof import("../../src/acp-programs.ts")>("acp-programs.ts");
	const acp = new AcpPrograms();
	await acp.load();

	reg.hold();
	const installing = acp.install("claude-acp");
	await p.until(() => acp.progress?.step === "download" && acp.progress.done === 100, "the download's progress");
	assert.equal(acp.progress!.total, reg.bytes.length);
	assert.equal(progressValue(acp.progress), Math.floor((100 / reg.bytes.length) * 100));
	assert.match(progressText(acp.progress), /^Downloading 0 MB of 0 MB$/);
	reg.release();
	const answer = await installing;
	assert.ok(answer, JSON.stringify(p.toasts));
	assert.equal(acp.progress, undefined);
	assert.equal(acp.busy, undefined);
	assert.equal(acp.answers.size, 0, "nothing more to show: no sign-in needed");
	assert.ok(p.toasts.some((x) => /Installed Claude Agent/.test(String(x.title ?? x.description))), JSON.stringify(p.toasts));
	assert.deepEqual(acp.list!.installed.map((x) => x.id), ["claude-acp"]);
});

test("signing in from Settings: the page to open, the code pasted back, a notice when it is done; closing it stops the sign-in", { skip }, async (t) => {
	const files = { "acp/acp.json": JSON.stringify({ harnesses: { standin: { name: "Stand-in", dir: path.dirname(STANDIN), command: process.execPath, args: [STANDIN], env: { ACP_STANDIN_ASK: "1" } } } }) };
	const p = await openPage({ files, agents: { main: {} } });
	t.after(() => p.close());
	const { AcpPrograms } = await p.load<typeof import("../../src/acp-programs.ts")>("acp-programs.ts");
	const acp = new AcpPrograms();
	await acp.load();

	await acp.signIn("standin");
	await p.until(() => acp.signing?.asks, "the sign-in asks for its code");
	assert.equal(acp.signing!.url, "https://sign-in.example/oauth?state=abc");
	assert.equal(await acp.sendCode("good"), true);
	await p.until(() => !acp.signing, "the sign-in ends");
	assert.ok(p.toasts.some((x) => /Signed in to Stand-in/.test(String(x.title ?? x.description))), JSON.stringify(p.toasts));

	// Closed before it is done: the daemon's sign-in is stopped too.
	await acp.signIn("standin");
	await p.until(() => acp.signing?.asks, "the sign-in asks for its code");
	await acp.cancelSignIn();
	assert.equal(acp.signing, undefined);
	const { api } = await p.load<typeof import("../../src/api.ts")>("api.ts");
	assert.deepEqual((await api.acp()).signIn, {});
});

test("a program that needs an interactive terminal to sign in (OpenCode) settles immediately in the terminal step", { skip }, async (t) => {
	const files = { "acp/acp.json": JSON.stringify({ harnesses: { opencode: { name: "OpenCode", dir: path.dirname(STANDIN), command: process.execPath, args: [STANDIN] } } }) };
	const p = await openPage({ files, agents: { main: {} } });
	t.after(() => p.close());
	const { AcpPrograms } = await p.load<typeof import("../../src/acp-programs.ts")>("acp-programs.ts");
	const acp = new AcpPrograms();
	await acp.load();

	await acp.signIn("opencode");
	assert.equal(acp.signing?.id, "opencode");
	assert.equal(acp.signing?.step, "terminal");
	await acp.cancelSignIn();
	assert.equal(acp.signing, undefined);
});

test("on a home with no model, signing in to an ACP program settles the default model and brings agents online", { skip }, async (t) => {
	const files = {
		"models.json": JSON.stringify({ providers: {} }),
		"acp/acp.json": JSON.stringify({
			harnesses: {
				standin: {
					name: "Stand-in",
					dir: path.dirname(STANDIN),
					command: process.execPath,
					args: [STANDIN],
					env: { ACP_STANDIN_ASK: "1" },
					signIn: "Authentication required",
				},
			},
		}),
	};
	const p = await openPage({ files, agents: { main: {} }, pine: { defaults: { model: undefined } } });
	t.after(() => p.close());
	assert.equal(p.store.hasModel, false);
	await p.until(() => p.store.active && p.store.isSetup(p.store.active), "Onboarding opens in front");

	const { AcpPrograms } = await p.load<typeof import("../../src/acp-programs.ts")>("acp-programs.ts");
	const acp = new AcpPrograms();
	await acp.load();
	assert.equal(acp.list!.installed[0].signIn, "Authentication required");

	await acp.signIn("standin");
	await p.until(() => acp.signing?.asks, "the sign-in asks for its code");
	assert.equal(await acp.sendCode("good"), true);
	await p.until(() => !acp.signing, "the sign-in ends");
	await p.until(() => p.store.hasModel, "Onboarding hears that a model answers now");
	assert.equal(p.store.agents.find((a) => a.main)!.model, "acp-standin/default");
	assert.ok(p.store.isSetup(p.tab()), "Onboarding stays in front for the default-model step");
});
