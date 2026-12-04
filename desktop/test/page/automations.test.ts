// The Automations lens and the lists that show sources, schedules and routes, tested through the real store on a
// real pine daemon (test/support/page.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { openPage } from "../support/page.ts";

test("the Automations lens asks again for its lists when a source, schedule, or route is added or removed by another hand", async (t) => {
	const p = await openPage({ agents: { main: {}, ops: {} } });
	t.after(() => p.close());
	const { LISTS } = await p.load<typeof import("../../src/things.ts")>("things.ts");
	p.store.setLens("automations");
	assert.deepEqual(await p.api.sources(), [], "the lens loads an empty list at first");

	// An agent, the CLI or another UI sets one up while the lens is open: the page did not make the change itself.
	const before = LISTS.v;
	await p.call("POST", "/sources", { name: "disk-space", type: "command", options: { run: "df -h /", every: "6h" }, agent: "ops" });
	await p.until(() => LISTS.v > before, "the lists asked again after a source was added");
	assert.deepEqual((await p.api.sources()).map((x) => x.name), ["disk-space"]);

	const seen = LISTS.v;
	await p.call("POST", "/schedules", { name: "plants", task: "Water the plants", every: "3d", agent: "ops" });
	await p.until(() => LISTS.v > seen, "the lists asked again after a schedule was added");
	assert.deepEqual((await p.api.schedules()).map((x) => x.name), ["plants"]);

	const removedBefore = LISTS.v;
	await p.call("POST", "/schedules/remove", { name: "plants", agent: "ops" });
	await p.until(() => LISTS.v > removedBefore, "the lists asked again after a schedule was removed");
	assert.deepEqual(await p.api.schedules(), []);
});

test("sourcePlace opens the right Settings tab, openEvents sets logFilter, and error filtering hides unrelated Recently woke entries", async (t) => {
	const p = await openPage({ agents: { main: {}, ops: {} } });
	t.after(() => p.close());
	const { sourcePlace } = await p.load<typeof import("../../src/things.ts")>("things.ts");

	assert.deepEqual(
		sourcePlace({ name: "global-feed", scope: "global" }, false),
		{ section: "events", tab: "sources", find: '[data-find="source:global:global-feed"]' },
	);
	assert.deepEqual(
		sourcePlace({ name: "ops-watch", scope: "ops" }, true),
		{ section: "agents", agent: "ops", tab: "capabilities", find: '[data-find="source:ops:ops-watch"]' },
	);

	await p.store.openEvents("source/disk/#");
	const eventsTab = p.store.tabs.find((x) => x.kind === "events");
	assert.equal(eventsTab?.logFilter, "source/disk/#");
	await p.store.openEvents("timer/#");
	assert.equal(eventsTab?.logFilter, "timer/#");

	// With "With errors" active and no failing source, Recently woke must also be empty.
	p.store.toggleLensFilter("errors", "automations");
	const res = p.store.automationSections({
		sources: [{ name: "ok", scope: "ops", type: "folder", trust: "untrusted", running: true, subscribers: ["ops"], topic: "source/ok", events: 0 }],
		schedules: [],
		routes: [],
	});
	assert.deepEqual(res.sections, []);
	assert.deepEqual(res.woke, []);
});
