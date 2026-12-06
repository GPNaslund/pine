import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
// @ts-ignore: a plain script, without types
import { needsInstall, npmArgs, runDesktop } from "../scripts/desktop.mjs";

function fakeRunner(codes: number[]) {
	const calls: { args: string[]; cwd: string }[] = [];
	const runner = (args: string[], cwd: string) => {
		calls.push({ args, cwd });
		const child = new EventEmitter();
		const code = codes.shift() ?? 0;
		queueMicrotask(() => child.emit("close", code, null));
		return child as unknown as ChildProcess;
	};
	return { calls, runner };
}

test("desktop script: installs when node_modules is missing, skips when installed, and forwards extra args", async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pine-desktop-script-"));
	try {
		assert.equal(needsInstall(dir), true);
		assert.deepEqual(npmArgs("start"), ["run", "start"]);
		assert.deepEqual(npmArgs("pack", ["--dist"]), ["run", "pack", "--", "--dist"]);

		// Fresh clone: installs first, then runs the target script.
		const first = fakeRunner([0, 0]);
		const logs: string[] = [];
		assert.equal(await runDesktop(dir, "pack", ["--dist"], { runner: first.runner, log: (m: string) => logs.push(m) }), 0);
		assert.deepEqual(first.calls, [
			{ args: ["install"], cwd: dir },
			{ args: ["run", "pack", "--", "--dist"], cwd: dir },
		]);
		assert.equal(logs.length, 1);

		// Failed install stops before running the target script and propagates its exit code.
		const failed = fakeRunner([2, 0]);
		assert.equal(await runDesktop(dir, "start", [], { runner: failed.runner, log: () => {} }), 2);
		assert.deepEqual(failed.calls, [{ args: ["install"], cwd: dir }]);

		// Already installed: skips install and runs the script directly.
		fs.mkdirSync(path.join(dir, "node_modules"), { recursive: true });
		fs.writeFileSync(path.join(dir, "node_modules", ".package-lock.json"), "{}\n");
		assert.equal(needsInstall(dir), false);

		const second = fakeRunner([0]);
		assert.equal(await runDesktop(dir, "test", [], { runner: second.runner, log: () => {} }), 0);
		assert.deepEqual(second.calls, [{ args: ["run", "test"], cwd: dir }]);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
