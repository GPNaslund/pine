import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { chapter, chapters, createManual, loadManual, lookUp, partsOf, pineManual, showRead, showSearch, stem } from "../src/manual.ts";
import { harness, mockMsg } from "./support/harness.ts";

const run = promisify(execFile);
const CLI = path.resolve(import.meta.dirname, "../src/cli.ts");
const DOCS = path.resolve(import.meta.dirname, "../docs");

test("manual: a file is cut into a part per heading and a part per row that describes a named thing", () => {
	const parts = partsOf(
		"demo",
		"---\nname: demo\n---\n\n# Demo\n\nIntro.\n\n## Keys\n\n| Key | Default | Meaning |\n|---|---|---|\n| `bashTimeoutSec` | `300` | Longest shell command. |\n| plain | x | not a named thing |\n\n```md\n## not a heading\n```\n\n### Deeper\n\nText.\n\n## Keys\n\nAgain.\n",
	);
	assert.deepEqual(parts.map((p) => [p.id, p.kind, p.path.join(" › ")]), [
		["demo", "section", "Demo"],
		["demo#keys", "section", "Demo › Keys"],
		["demo#keys/bashtimeoutsec", "row", "Demo › Keys › bashTimeoutSec"],
		["demo#deeper", "section", "Demo › Keys › Deeper"],
		["demo#keys-2", "section", "Demo › Keys"],
	]);
	assert.equal(parts[2].text, "`bashTimeoutSec`\nDefault: `300`\nMeaning: Longest shell command.");
	assert.ok(parts[1].text.includes("## not a heading"), "a heading inside a code block is text");
	assert.deepEqual(parts[1].children, ["demo#deeper"]);
	assert.deepEqual(["subscribes", "subscribed", "subscribing", "subscribe"].map(stem), ["subscrib", "subscrib", "subscrib", "subscrib"]);
	assert.deepEqual(["schedules", "scheduled", "scheduling", "policies", "boxes"].map(stem), ["schedul", "schedul", "schedul", "policy", "box"]);
});

test("manual: a search answers with the row or the sentence that matched, and a part is read whole, in pages, or by what is close to a wrong id", () => {
	const manual = createManual(loadManual(DOCS));
	assert.ok(manual.parts.length > 300, `${manual.parts.length} parts`);
	// A row answers by itself; a section with the sentence that matched.
	const key = manual.search("bashTimeoutSec").hits[0];
	assert.match(key.line, /`bashTimeoutSec` · Default: from `defaults` · Meaning: Longest shell command\./);
	assert.match(manual.search("looking again failed look").hits[0].line, /failed look/i);
	// Nothing found is said as what it is, and never as "pine cannot".
	assert.match(showSearch(manual, ["zzzqqq"]), /nothing in the manual has these words\. That does not mean pine cannot do it/);
	assert.equal(manual.search("the of and").hits.length, 0);
	// Reading: a part in full with what lies below it, a long one in pages, a wrong id with what is close.
	const read = showRead(manual, ["source-types#telegram"]);
	assert.ok(read.startsWith("## source-types#telegram   (source-types.md › The types › telegram)") && read.includes("six-digit code"));
	assert.match(showRead(manual, ["configuration#tools-and-extensions/bashtimeoutsec"]), /\(This is one row of a table in configuration#tools-and-extensions\. Read that part for what stands around it\.\)$/);
	assert.match(showRead(manual, ["sources"]), /Parts below this one: sources#a-first-example, sources#configuring-sources/);
	const long = createManual(partsOf("long", `# Long\n\n${Array.from({ length: 300 }, (_, i) => `Paragraph ${i} of a long part.\n`).join("\n")}`));
	assert.match(showRead(long, ["long"]), /^## long   \(long\.md › Long, page 1 of 2\)[\s\S]*\(continues: read long@2\)$/);
	assert.match(showRead(long, ["long@2"]), /page 2 of 2\)[\s\S]*Paragraph 299 of a long part\.$/);
	assert.match(showRead(manual, ["telegram"]), /^## source-types#telegram/, "the last piece of an id is enough when it is the only one");
	assert.match(showRead(manual, ["source-types#telegramm"]), /"source-types#telegramm" is not a part of the manual\. Close to it: [^\n]*source-types#telegram/);
	assert.match(manual.contents(), /^pine: Introduction\n[\s\S]*\nsources: Event sources and subscriptions\n    sources#a-first-example/);
});

test("manual: every agent has it as a tool instead of a skill in its prompt, and pine manual is the same search in a shell", async () => {
	const h = await harness({ pine: { main: "main", sourceTypes: { bell: "./sources/bell.ts" } }, files: { "sources/bell.ts": `export const type = { summary: "a doorbell on the network", options: { type: "object", properties: { url: { type: "string", description: "its address" } }, required: ["url"] } };\nexport default function () {}\n` }, agents: { main: {} } });
	const call = (args: any) => ({ name: "manual", args });
	await h.pine.agents.run({ agent: "main", prompt: mockMsg([{ tools: [call({ search: "telegram pairing code" }), call({ search: ["doorbell", "bashTimeoutSec"] }), call({ read: "source-types#telegram" }), call({})] }]), trust: "owner" });
	const [one, two, read, all] = h.toolResults().slice(-4);
	assert.match(one, /^"telegram pairing code": \d of \d+ parts, the best first\n1\. source-types#telegram /);
	assert.match(two, /"doorbell": [^\n]*\n1\. source-type#bell   \(this pine › bell, registered in this pine\)\n   `bell`: a doorbell on the network · Options: url \(required\): its address/, "what this installation has beyond the manual is found too");
	assert.match(two, /"bashTimeoutSec": [^\n]*\n1\. configuration#/);
	assert.ok(read.startsWith("## source-types#telegram") && all.startsWith("The parts of pine's manual."));
	const req = h.mock.state.requests[0];
	assert.ok(h.toolsOffered(req).includes("manual"));
	assert.ok(!h.system(req).includes("<name>pine</name>"), "the manual is not carried in the prompt");
	assert.ok(h.system(req).length < 9000, `the fixed part of a prompt stays small: ${h.system(req).length}`);
	await h.close();

	const found = await run(process.execPath, [CLI, "manual", "telegram", "pairing"]);
	assert.match(found.stdout, /^"telegram pairing": \d of \d+ parts, the best first\n1\. source-types#telegram /);
	const part = await run(process.execPath, [CLI, "manual", "--read", "source-types#telegram"]);
	assert.ok(part.stdout.startsWith("## source-types#telegram"));
});

test("manual: a person reads it as a book, chapters in the order of the index's table, each whole, and searches it as an agent does", () => {
	const manual = pineManual(DOCS);
	const list = chapters(manual);
	assert.equal(list[0].id, "pine", "the index comes first");
	assert.equal(list[1].id, "overview", "then the files in the order the index's table names them");
	assert.deepEqual([...new Set(list.map((c) => c.group))], ["Start here", "Where you talk to pine", "Agents", "Reacting to the world", "Setting pine up", "Reference"], "each chapter in its part of the manual, the index in the first");
	assert.equal(new Set(list.map((c) => c.id)).size, list.length);
	assert.ok(list.find((c) => c.id === "sources")!.sections.some((x) => x.id === "sources#a-first-example"));

	const sources = chapter(manual, "sources")!;
	assert.equal(sources.sections[0].level, 1);
	assert.ok(sources.sections.slice(1).every((x) => x.level === 2 || x.level === 3));
	assert.ok(sources.sections.every((x) => x.id === "sources" || x.id.startsWith("sources#")), "a chapter holds its own file and nothing else");
	assert.equal(chapter(manual, "../package"), undefined, "a chapter is named by its id, never a path");
	assert.equal(chapter(manual, "sources#a-first-example"), undefined, "a section is not a chapter");

	const hits = lookUp(manual, "remind me every morning");
	assert.ok(hits.length);
	assert.equal(hits[0].chapter, "events", "a reminder is a schedule");
	const row = lookUp(manual, "bashTimeoutSec").find((h) => h.row);
	assert.ok(row, "a key is found by its name");
	assert.ok(chapter(manual, row!.chapter)!.sections.some((x) => x.id === row!.section), "a row opens at the section it stands in");
});

test("manual: the control API hands the owner's UI the chapters, a chapter and a search", async () => {
	const h = await harness({ pine: { http: { port: 0 } }, agents: { main: {} } });
	const base = `http://127.0.0.1:${h.pine.http!.port}`;
	const get = async (url: string, token = h.pine.token) => {
		const res = await fetch(base + url, { headers: { authorization: `Bearer ${token}` } });
		return { status: res.status, body: (await res.json()) as any };
	};
	const list = await get("/manual");
	assert.equal(list.status, 200);
	assert.equal(list.body[0].id, "pine");
	const one = await get("/manual/chapter?id=overview");
	assert.equal(one.body.title, "How pine works");
	assert.equal((await get("/manual/chapter?id=..%2F..%2Fpackage.json")).status, 404);
	const found = await get(`/manual/search?q=${encodeURIComponent("telegram pairing")}`);
	assert.ok(found.body.some((x: any) => x.chapter === "source-types"));
	assert.equal((await get("/manual", "wrong")).status, 401, "the manual is behind the token like the rest of the control API");
});
