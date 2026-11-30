// Which pine and which Node the app runs (findPine in electron/service.ts), without a window.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { connect, findPine, pineIn, ServiceError } from "../electron/service.ts";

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

test("find-pine: the pine of a folder the owner chose comes before the app's own, and a folder that holds no pine is refused", async () => {
	const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pine-find-")));
	const saved = { PINE_CLI: process.env.PINE_CLI, PINE_NODE: process.env.PINE_NODE };
	const file = (name: string) => {
		fs.mkdirSync(path.dirname(name), { recursive: true });
		fs.writeFileSync(name, "");
		return name;
	};
	try {
		const resources = path.join(dir, "Resources");
		const own = file(path.join(resources, "pine", "bin", "pine.js"));
		// A checkout of pine: its launcher, its sources, and what it is built on, installed.
		const checkout = (name: string) => {
			file(path.join(dir, name, "src", "cli.ts"));
			return file(path.join(dir, name, "bin", "pine.js"));
		};
		const folder = path.join(dir, "clone");
		const theirs = checkout("clone");
		fs.mkdirSync(path.join(folder, "node_modules", "@earendil-works", "pi-coding-agent"), { recursive: true });
		// What PINE_CLI names does not come before the owner's choice either.
		process.env.PINE_CLI = file(path.join(dir, "elsewhere", "pine.js"));
		process.env.PINE_NODE = process.execPath;

		const chosen = await findPine(path.join(dir, "app"), resources, folder);
		assert.deepEqual(chosen.argv, [process.execPath, theirs]);
		assert.equal(chosen.folder, folder, "and it says so in what it returns");

		// Without a choice nothing changed: PINE_CLI, then the app's own.
		delete process.env.PINE_CLI;
		const plain = await findPine(path.join(dir, "app"), resources);
		assert.deepEqual(plain.argv, [process.execPath, own]);
		assert.equal(plain.from, "the app");
		assert.equal(plain.folder, undefined);

		// A folder with a launcher and no sources (an installed pine), one with neither, and one not named in full.
		file(path.join(dir, "installed", "bin", "pine.js"));
		fs.mkdirSync(path.join(dir, "empty"));
		for (const no of [path.join(dir, "installed"), path.join(dir, "empty"), path.join(dir, "missing"), "clone"]) {
			await assert.rejects(findPine(path.join(dir, "app"), resources, no), (e: unknown) => e instanceof ServiceError && e.kind === "no-pine", no);
			assert.throws(() => pineIn(no), ServiceError, no);
		}
		assert.equal(pineIn(folder), theirs);
		// A clone nobody ran `npm install` in: its launcher would install at the first start, which the app does not set off.
		checkout("fresh");
		assert.throws(() => pineIn(path.join(dir, "fresh")), (e: unknown) => e instanceof ServiceError && e.kind === "no-pine" && e.message.includes("npm install"));
	} finally {
		for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key];
		else process.env[key] = value;
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test("connect: a pine that says something else than its service line is ended before the failure is said, so that it does not become the daemon after all", async () => {
	const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pine-find-")));
	const noted = path.join(dir, "pid");
	const pid = () => Number(fs.readFileSync(noted, "utf8"));
	try {
		// A stand-in for `pine service` that goes on after a line of its own, as a daemon would.
		const script = path.join(dir, "service.mjs");
		fs.writeFileSync(script, `import fs from "node:fs";\nfs.writeFileSync(${JSON.stringify(noted)}, String(process.pid));\nconsole.log("a line of its own");\nsetInterval(() => {}, 1000);\n`);
		await assert.rejects(connect({ argv: [process.execPath, script], env: process.env, from: "a test" }), (e: unknown) => e instanceof ServiceError && e.kind === "failed");
		assert.throws(() => process.kill(pid(), 0), "what was started still runs");
	} finally {
		try {
			process.kill(pid());
		} catch {
			// gone, as it has to be
		}
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test("connect: a daemon the app starts is told where the app's own folder is, so that it keeps it closed to agents", async () => {
	const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pine-find-")));
	try {
		// A stand-in for `pine service`: its one line says what it was told.
		const script = path.join(dir, "service.mjs");
		fs.writeFileSync(script, 'console.log(JSON.stringify({ base: "http://127.0.0.1:1", token: "t", started: false, home: process.env.PINE_APP_DATA ?? "not told" }));\n');
		const launch = { argv: [process.execPath, script], env: { ...process.env, PINE_APP_DATA: undefined }, from: "a test" };
		assert.equal((await connect(launch, { appData: path.join(dir, "Pine") })).home, path.join(dir, "Pine"));
		assert.equal((await connect(launch)).home, "not told");
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
