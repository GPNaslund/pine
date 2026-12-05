// Runs a desktop/ npm script from the repository root, installing desktop/'s dependencies first
// when desktop/node_modules is missing (the checkout does not use npm workspaces so root
// `npm install` stays light and Electron-free).
//   node scripts/desktop.mjs <script> [args...]
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");

/** Whether `dir` still needs `npm install` (missing or incomplete node_modules). */
export function needsInstall(dir) {
	return !fs.existsSync(path.join(dir, "node_modules", ".package-lock.json"));
}

/** Arguments passed to npm to run `script` (with any extra arguments forwarded after `--`). */
export function npmArgs(script, extra = []) {
	return extra.length ? ["run", script, "--", ...extra] : ["run", script];
}

/** Spawns npm in `cwd`, reusing npm's own CLI script when invoked via `npm run` (shell-free on Windows too). */
export function spawnNpm(args, cwd, env = process.env) {
	const cli = env.npm_execpath;
	if (cli && path.basename(cli).toLowerCase() === "npm-cli.js") {
		return spawn(process.execPath, [cli, ...args], { cwd, stdio: "inherit", env });
	}
	if (process.platform === "win32") {
		return spawn("npm.cmd", args, { cwd, stdio: "inherit", env, shell: true });
	}
	return spawn("npm", args, { cwd, stdio: "inherit", env });
}

/** Runs `script` inside `dir`, installing dependencies first when missing. Returns the exit code. */
export async function runDesktop(dir, script, extra = [], { runner = spawnNpm, log = console.log } = {}) {
	let active;
	const forward = (signal) => active?.kill(signal);
	for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, forward);

	const run = (args) =>
		new Promise((resolve, reject) => {
			const child = runner(args, dir);
			active = child;
			child.on("error", reject);
			child.on("close", (code, signal) => {
				active = undefined;
				resolve(code ?? (signal ? 1 : 0));
			});
		});

	try {
		if (needsInstall(dir)) {
			log(`Installing ${path.basename(dir)}/ dependencies...`);
			const installCode = await run(["install"]);
			if (installCode !== 0) return installCode;
		}
		return await run(npmArgs(script, extra));
	} finally {
		for (const signal of ["SIGINT", "SIGTERM"]) process.off(signal, forward);
	}
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
	const [script, ...extra] = process.argv.slice(2);
	if (!script) {
		console.error("Usage: node scripts/desktop.mjs <script> [args...]");
		process.exit(1);
	}
	process.exit(await runDesktop(path.join(root, "desktop"), script, extra));
}
