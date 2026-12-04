// The Work lens (boards, step lists, goals and swarms), tested through the real store on a real pine daemon.
import assert from "node:assert/strict";
import { test } from "node:test";
import { mockMsg } from "../../../test/support/harness.ts";
import { openPage } from "../support/page.ts";

test("GET /work aggregates boards, step lists, goals and swarms and WORK updates live", async (t) => {
	const p = await openPage({ agents: { main: {}, ops: {} } });
	t.after(() => p.close());
	const { WORK } = await p.load<typeof import("../../src/model.ts")>("model.ts");

	p.store.setLens("work");
	const empty = await p.api.work();
	assert.deepEqual(empty, { boards: [], todos: [], goals: [], swarms: [] });

	// Posting a board task notifies WORK and shows up in /work.
	const vBoard = WORK.v;
	const posted = await p.api.boardPost({ agent: "ops", session: "main" }, "audit the backups");
	await p.until(() => WORK.v > vBoard, "WORK updated after board post");
	const afterBoard = await p.api.work();
	assert.equal(afterBoard.boards.length, 1);
	assert.equal(afterBoard.boards[0].id, posted.board);
	assert.equal(afterBoard.boards[0].counts.open, 1);

	// openBoard opens the owning conversation, selects the board, and shows the board panel.
	await p.store.openBoard(afterBoard.boards[0]);
	assert.equal(p.store.active?.kind, "chat");
	assert.equal(p.store.active?.agent, "ops");
	assert.equal(p.store.active?.session, "main");
	assert.equal(p.store.active?.boardPicked, posted.board);
	assert.equal(p.store.codeView, "board");
	assert.equal(p.store.isOpen("code"), true);

	// Running a turn that writes a step list notifies WORK and appears in /work.todos.
	const tab = p.store.active!;
	const vTodo = WORK.v;
	await p.store.submit(
		tab,
		mockMsg(
			[
				{
					tools: [
						{
							name: "todo",
							args: {
								items: [
									{ text: "Check disks", status: "done" },
									{ text: "Verify snapshots", status: "in_progress" },
								],
							},
						},
					],
				},
				{ text: "Working through the checklist." },
			],
			"Audit backups. ",
		),
	);
	await p.until(() => WORK.v > vTodo && !tab.busy, "WORK updated after todo tool call");
	const afterTodo = await p.api.work();
	assert.equal(afterTodo.todos.length, 1);
	assert.equal(afterTodo.todos[0].agent, "ops");
	assert.equal(afterTodo.todos[0].session, "main");
	assert.equal(afterTodo.todos[0].items.length, 2);
	assert.equal(afterTodo.todos[0].items[1].status, "in_progress");

	// Setting and clearing a goal updates WORK live.
	const vGoal = WORK.v;
	await p.store.setGoal(tab, "Finish the backup audit");
	await p.until(() => WORK.v > vGoal, "WORK updated after goal set");
	const afterGoal = await p.api.work();
	assert.equal(afterGoal.goals.length, 1);
	assert.equal(afterGoal.goals[0].agent, "ops");
	assert.equal(afterGoal.goals[0].objective, "Finish the backup audit");

	const vClear = WORK.v;
	await p.store.setGoal(tab, "clear");
	await p.until(() => WORK.v > vClear, "WORK updated after goal cleared");
	assert.equal((await p.api.work()).goals.length, 0);
});
