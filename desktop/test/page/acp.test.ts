// Settings > Models > Agent Client Protocol, without a window: what the page holds of the programs
// installed, what asking one again gives, and a removal the daemon refuses while an agent runs on it
// (src/acp-programs.ts, test/support/page.ts). The stand-in program of the root tests
// (test/support/acp-agent.mjs) is installed by its entry in the test home's acp/acp.json. What the
// daemon does with each call is tested at the root (test/acp.test.ts); here it is what the page keeps.
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { cannotRun } from "../../../src/acp.ts";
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

test("the programs installed are listed with their models and who runs on them, and asking one again keeps what it answered", { skip }, async (t) => {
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
	assert.equal(acp.answers.get("standin"), answer, "the answer stays with its row");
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
