// Which pine and which Node the app runs (findPine in electron/service.ts), without a window.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { findPine, readLoginEnv } from "../electron/service.ts";

test("find-pine: the app's pine runs on the app's Node, even when that Node is slow to answer the first time", { skip: process.platform === "win32" ? "the stand-in for the app's Node is a shell script" : false }, async () => {
	const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pine-find-")));
	const saved = { PINE_CLI: process.env.PINE_CLI, PINE_NODE: process.env.PINE_NODE };
	try {
		// A packed app's Resources: pine, and a Node that answers nothing for longer than any
		// question about its version waits, as macOS holds the first run of a downloaded program
		// while it checks it.
		const resources = path.join(dir, "Resources");
		fs.mkdirSync(path.join(resources, "pine", "bin"), { recursive: true });
		fs.writeFileSync(path.join(resources, "pine", "bin", "pine.js"), "");
		const own = path.join(resources, "node", "bin", "node");
		fs.mkdirSync(path.dirname(own), { recursive: true });
		fs.writeFileSync(own, "#!/bin/sh\nsleep 30\n", { mode: 0o755 });
		delete process.env.PINE_CLI;
		delete process.env.PINE_NODE;
		const started = Date.now();
		// The app's own folder lies outside any checkout, as in a packed app.
		const launch = await findPine(path.join(dir, "app"), resources);
		assert.deepEqual(launch.argv, [own, path.join(resources, "pine", "bin", "pine.js")]);
		assert.equal(launch.from, "the app");
		// The login shell is asked for its environment; the app's Node is not asked anything.
		assert.ok(Date.now() - started < 7000, `findPine took ${Date.now() - started} ms`);
	} finally {
		for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key];
		else process.env[key] = value;
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

const hasZsh = process.platform !== "win32" && fs.existsSync("/bin/zsh");

test("readLoginEnv: interactive zsh prompt reading stdin gets EOF immediately instead of hanging", { skip: !hasZsh && "requires /bin/zsh" }, async () => {
	const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pine-zsh-read-")));
	try {
		fs.writeFileSync(path.join(dir, ".zshrc"), "read answer\nexport PINE_AFTER_READ=ok\n");
		const started = Date.now();
		const env = await readLoginEnv({ shell: "/bin/zsh", timeoutMs: 2000, fallbackTimeoutMs: 1000, baseEnv: { ...process.env, ZDOTDIR: dir } });
		assert.equal(env.PINE_AFTER_READ, "ok");
		assert.ok(Date.now() - started < 1500, `readLoginEnv took ${Date.now() - started} ms`);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test("readLoginEnv: hanging interactive zsh (which ignores SIGTERM) times out and falls back to non-interactive login shell", { skip: !hasZsh && "requires /bin/zsh" }, async () => {
	const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pine-zsh-hang-")));
	try {
		fs.writeFileSync(path.join(dir, ".zprofile"), "export PINE_FROM_ZPROFILE=found\n");
		// Interactive zsh ignores SIGTERM; a blocking command in .zshrc used to hang execFile forever.
		fs.writeFileSync(path.join(dir, ".zshrc"), "sleep 30\n");
		const started = Date.now();
		const env = await readLoginEnv({ shell: "/bin/zsh", timeoutMs: 300, fallbackTimeoutMs: 1500, baseEnv: { ...process.env, ZDOTDIR: dir } });
		assert.equal(env.PINE_FROM_ZPROFILE, "found");
		assert.ok(Date.now() - started < 2500, `readLoginEnv took ${Date.now() - started} ms`);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test("readLoginEnv: background helper holding stdout open does not stall after env markers arrive", { skip: !hasZsh && "requires /bin/zsh" }, async () => {
	const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pine-zsh-bg-")));
	const pidFile = path.join(dir, "bg.pid");
	try {
		fs.writeFileSync(path.join(dir, ".zshrc"), `sleep 10 &\necho $! > ${JSON.stringify(pidFile)}\nexport PINE_BG_OK=yes\n`);
		const started = Date.now();
		const env = await readLoginEnv({ shell: "/bin/zsh", timeoutMs: 4000, fallbackTimeoutMs: 1000, baseEnv: { ...process.env, ZDOTDIR: dir } });
		assert.equal(env.PINE_BG_OK, "yes");
		assert.ok(Date.now() - started < 2000, `readLoginEnv stalled for ${Date.now() - started} ms`);
	} finally {
		try {
			const pid = Number(fs.readFileSync(pidFile, "utf8").trim());
			if (pid > 0) process.kill(pid, "SIGKILL");
		} catch {
			// already exited
		}
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test("readLoginEnv: falls back to baseEnv when both interactive and non-interactive login shells hang", { skip: process.platform === "win32" && "POSIX shell script stand-in" }, async () => {
	const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pine-shell-hang-")));
	try {
		const fakeShell = path.join(dir, "hang-shell");
		fs.writeFileSync(fakeShell, "#!/bin/sh\ntrap '' TERM\nsleep 30\n", { mode: 0o755 });
		const started = Date.now();
		const env = await readLoginEnv({ shell: fakeShell, timeoutMs: 250, fallbackTimeoutMs: 250, baseEnv: { PINE_BASE_ONLY: "kept" } });
		assert.equal(env.PINE_BASE_ONLY, "kept");
		assert.ok(Date.now() - started < 2000, `readLoginEnv took ${Date.now() - started} ms`);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
