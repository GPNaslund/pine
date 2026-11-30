// A conversation in the page, without a window: what the store holds for a message, its answer,
// the turn's work and what the agent asks for (test/support/page.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { mockMsg } from "../../../test/support/harness.ts";
import { openPage } from "../support/page.ts";

const call = (name: string, args: Record<string, unknown>) => ({ name, args });

test("a message is answered, and the turn's work is one item that is done", async (t) => {
	const p = await openPage({ agents: { main: { files: { "notes.md": "first line\n" } } } });
	t.after(() => p.close());
	const tab = p.tab();
	await p.store.submit(tab, mockMsg([{ tools: [call("read", { path: "notes.md" })], text: "Let me look." }, { text: "The notes say first line." }], "What do the notes say? "));
	await p.until(() => p.answers().length === 1 && !tab.busy, "the answer");
	assert.deepEqual(p.answers(), ["The notes say first line."]);
	// The owner's message, then everything the turn did on the way as one item, then the answer.
	assert.deepEqual(tab.items.map((i) => i.t), ["user", "work", "answer"]);
	const work = tab.items.find((i) => i.t === "work")!;
	await p.until(() => work.done, "the turn's work to be closed once the answer is there");
	const tools = work.parts.filter((x) => x.p === "tool");
	assert.deepEqual(tools.map((x) => [x.tool, x.status]), [["read", "ok"]]);
});

test("what a tool needs the owner's yes for is asked once, and the answer goes on with it", async (t) => {
	const p = await openPage({ agents: { main: { agent: { approve: ["bash"] } } } });
	t.after(() => p.close());
	const tab = p.tab();
	await p.store.submit(tab, mockMsg([{ tools: [call("bash", { command: "echo hello-from-the-test" })] }, { text: "done" }], "run it "));
	await p.until(() => p.store.asking !== undefined, "the approval to be asked");
	const asked = tab.approvals.get(p.store.asking!)!;
	assert.equal(asked.req.tool, "bash");
	assert.ok(asked.req.summary.includes("echo hello-from-the-test"), "the question says what would run");
	assert.equal(asked.state, "open");
	await p.store.decide(asked.req.id, true);
	await p.until(() => p.answers().length === 1 && !tab.busy, "the answer after the yes");
	assert.equal(asked.state, "allowed");
	assert.equal(p.store.asking, undefined, "nothing is asked any more");
	assert.equal(tab.approvals.size, 0);
});

test("a page loaded anew shows what was said before", async (t) => {
	let p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	await p.store.submit(p.tab(), "remember-this-line");
	await p.until(() => p.answers().length === 1 && !p.tab().busy, "the answer");
	p = await p.reload();
	await p.until(() => p.tab().loaded, "the conversation to be read again");
	assert.deepEqual(p.tab().items.filter((i) => i.t === "user").map((i) => i.text), ["remember-this-line"]);
	assert.equal(p.answers().length, 1);
});
