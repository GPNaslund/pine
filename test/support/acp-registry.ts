// A stand-in for the ACP Registry and the download it names, on a loopback port: the stand-in program
// (acp-agent.mjs) packed as a tar.gz, offered as "claude-acp" (one pine offers). `hold()` makes the next
// download stop after its first bytes until `release()`, so that a test sees an install while it
// downloads. Set PINE_ACP_REGISTRY to `file` (the root tests' daemon and the page tests' run in the
// test's own process).
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { platformKey } from "../../src/acp-install.ts";

const STANDIN = path.join(import.meta.dirname, "acp-agent.mjs");

export interface StandInRegistry {
	/** The registry file, for PINE_ACP_REGISTRY. */
	file: string;
	/** The archive's bytes. */
	bytes: Buffer;
	/** Write the registry with this sha256 (the archive's by default). */
	write(sha256?: string): void;
	/** The next download sends its first bytes and waits. */
	hold(): void;
	release(): void;
	close(): void;
}

export async function standInRegistry(): Promise<StandInRegistry> {
	const work = fs.mkdtempSync(path.join(os.tmpdir(), "pine-acp-reg-"));
	const pack = path.join(work, "pack");
	fs.mkdirSync(pack);
	fs.writeFileSync(path.join(pack, "standin.mjs"), `#!/usr/bin/env node\n${fs.readFileSync(STANDIN, "utf8")}`, { mode: 0o755 });
	const archive = path.join(work, "standin.tar.gz");
	execFileSync("tar", ["-czf", archive, "-C", pack, "standin.mjs"]);
	const bytes = fs.readFileSync(archive);
	let held = false;
	let waiting: Array<() => void> = [];
	const server = http
		.createServer((_req, res) => {
			res.writeHead(200, { "content-length": bytes.length });
			if (!held) return res.end(bytes);
			held = false;
			res.write(bytes.subarray(0, 100));
			waiting.push(() => res.end(bytes.subarray(100)));
		})
		.listen(0, "127.0.0.1");
	await new Promise((r) => server.once("listening", r));
	const url = `http://127.0.0.1:${(server.address() as any).port}/standin.tar.gz`;
	const file = path.join(work, "registry.json");
	const write = (sha256 = crypto.createHash("sha256").update(bytes).digest("hex")) =>
		fs.writeFileSync(file, JSON.stringify({ version: "1", agents: [{ id: "claude-acp", name: "Claude Agent", version: "9.9.9", distribution: { binary: { [platformKey()]: { archive: url, cmd: "./standin.mjs", sha256 } } } }] }));
	write();
	const release = () => {
		for (const go of waiting) go();
		waiting = [];
	};
	return {
		file,
		bytes,
		write,
		hold: () => (held = true),
		release,
		close: () => {
			release();
			server.closeAllConnections();
			server.close();
			fs.rmSync(work, { recursive: true, force: true });
		},
	};
}
