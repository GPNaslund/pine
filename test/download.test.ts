import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import zlib from "node:zlib";
import { DownloadError, prepareDownload, prepareHomeDownload } from "../src/workspace-view.ts";
import { cleanZipName, zipBuffer } from "../src/zip.ts";
import { harness } from "./support/harness.ts";

/** Minimal ZIP reader for tests: verifies EOCD, central directory, local headers, and CRC-32. */
function readZip(buf: Buffer): Map<string, { dir: boolean; method: number; data: Buffer }> {
	let eocd = -1;
	for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
		if (buf.readUInt32LE(i) === 0x06054b50) {
			eocd = i;
			break;
		}
	}
	assert.notEqual(eocd, -1, "EOCD signature present");
	const total = buf.readUInt16LE(eocd + 10);
	const cdSize = buf.readUInt32LE(eocd + 12);
	const cdOffset = buf.readUInt32LE(eocd + 16);
	assert.equal(cdOffset + cdSize, eocd, "central directory ends at EOCD");

	const out = new Map<string, { dir: boolean; method: number; data: Buffer }>();
	let pos = cdOffset;
	for (let i = 0; i < total; i++) {
		assert.equal(buf.readUInt32LE(pos), 0x02014b50, "central directory signature");
		const flags = buf.readUInt16LE(pos + 8);
		assert.equal(flags & 0x0800, 0x0800, "UTF-8 flag set");
		const method = buf.readUInt16LE(pos + 10);
		const crc = buf.readUInt32LE(pos + 16);
		const compSize = buf.readUInt32LE(pos + 20);
		const uncompSize = buf.readUInt32LE(pos + 24);
		const nameLen = buf.readUInt16LE(pos + 28);
		const extraLen = buf.readUInt16LE(pos + 30);
		const commentLen = buf.readUInt16LE(pos + 32);
		const localOffset = buf.readUInt32LE(pos + 42);
		const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
		pos += 46 + nameLen + extraLen + commentLen;

		assert.equal(buf.readUInt32LE(localOffset), 0x04034b50, "local header signature");
		const lNameLen = buf.readUInt16LE(localOffset + 26);
		const lExtraLen = buf.readUInt16LE(localOffset + 28);
		const dataStart = localOffset + 30 + lNameLen + lExtraLen;
		const comp = buf.subarray(dataStart, dataStart + compSize);
		const data = method === 8 ? zlib.inflateRawSync(comp) : method === 0 ? Buffer.from(comp) : assert.fail(`unexpected method ${method}`);
		assert.equal(data.length, uncompSize, `uncompressed size matches for ${name}`);
		assert.equal(data.length ? zlib.crc32(data) >>> 0 : 0, crc, `CRC-32 matches for ${name}`);
		out.set(name, { dir: name.endsWith("/"), method, data });
	}
	assert.equal(pos, cdOffset + cdSize, "central directory consumed cleanly");
	return out;
}

const tmp = (t: { after(fn: () => void): void }, name: string) => {
	const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), name)));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
	return dir;
};

test("zip writer round-trips deflated text, stored binary, UTF-8 names, and empty directories", async () => {
	const text = Buffer.from("hello world ".repeat(200), "utf8");
	const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02]);
	const archive = await zipBuffer([
		{ name: "café/notes.txt", data: text, mtime: new Date("2026-05-01T12:30:00Z") },
		{ name: "img/shot.png", data: png },
		{ name: "empty", dir: true },
	]);
	const entries = readZip(archive);
	assert.deepEqual([...entries.keys()], ["café/notes.txt", "img/shot.png", "empty/"]);
	assert.equal(entries.get("café/notes.txt")!.method, 8, "compressible text uses deflate");
	assert.deepEqual(entries.get("café/notes.txt")!.data, text);
	assert.equal(entries.get("img/shot.png")!.method, 0, "png is stored without re-compression");
	assert.deepEqual(entries.get("img/shot.png")!.data, png);
	assert.equal(entries.get("empty/")!.dir, true);

	for (const bad of ["../escape.txt", "a/../b", "", "a\0b"]) {
		assert.throws(() => cleanZipName(bad), bad);
	}
});

test("prepareDownload handles single files, folders, multi-select deduplication, symlinks, and caps", (t) => {
	const root = tmp(t, "pine-dl-root-");
	const outside = tmp(t, "pine-dl-out-");
	fs.writeFileSync(path.join(outside, "secret.txt"), "outside");

	fs.mkdirSync(path.join(root, "src", "sub"), { recursive: true });
	fs.mkdirSync(path.join(root, "src", "empty"), { recursive: true });
	fs.mkdirSync(path.join(root, "src", ".git"), { recursive: true });
	fs.writeFileSync(path.join(root, "src", ".git", "config"), "ignored");
	fs.writeFileSync(path.join(root, "src", ".DS_Store"), "ignored");
	fs.writeFileSync(path.join(root, "src", "a.ts"), "export const a = 1;\n");
	fs.writeFileSync(path.join(root, "src", "sub", "b.ts"), "export const b = 2;\n");
	fs.writeFileSync(path.join(root, "README.md"), "# hi\n");

	if (process.platform !== "win32") {
		fs.symlinkSync(path.join(outside, "secret.txt"), path.join(root, "escape.txt"));
		fs.symlinkSync(path.join(outside, "secret.txt"), path.join(root, "src", "escape-in-dir.txt"));
		fs.symlinkSync(path.join(root, "src"), path.join(root, "src", "loop"));
	}

	// Single file -> raw file plan
	const one = prepareDownload(root, ["README.md"]);
	assert.equal(one.kind, "file");
	assert.equal(one.name, "README.md");
	assert.equal(one.size, 5);

	// Single directory -> zip named after directory, skipping .git/.DS_Store/outside symlinks/loops, keeping empty dir
	const dirPlan = prepareDownload(root, ["src"]);
	assert.equal(dirPlan.kind, "zip");
	assert.equal(dirPlan.name, "src.zip");
	const dirNames = dirPlan.entries.map((e) => e.name);
	assert.deepEqual(dirNames, ["src/a.ts", "src/empty/", "src/sub/b.ts"]);

	// Multi-select of folder + child inside it deduplicates cleanly
	const dedup = prepareDownload(root, ["src/a.ts", "src"]);
	assert.equal(dedup.kind, "zip");
	assert.equal(dedup.name, "src.zip");
	assert.deepEqual(dedup.entries.map((e) => e.name), ["src/a.ts", "src/empty/", "src/sub/b.ts"]);

	// Multi-select of sibling files strips common parent directory
	const siblings = prepareDownload(root, ["src/a.ts", "src/sub/b.ts"]);
	assert.equal(siblings.kind, "zip");
	assert.equal(siblings.name, "src.zip");
	assert.deepEqual(siblings.entries.map((e) => e.name), ["a.ts", "sub/b.ts"]);

	// Multi-select across root preserves paths and names zip after folderName
	const mixed = prepareDownload(root, ["src/a.ts", "README.md"], { folderName: "demo-project" });
	assert.equal(mixed.kind, "zip");
	assert.equal(mixed.name, "demo-project.zip");
	assert.deepEqual(mixed.entries.map((e) => e.name), ["README.md", "src/a.ts"]);

	// Traversal and escaping symlinks refused
	for (const bad of [["../secret.txt"], ["/etc/passwd"], [""], []]) {
		assert.throws(() => prepareDownload(root, bad), (e) => e instanceof DownloadError && e.status === 400);
	}
	if (process.platform !== "win32") {
		assert.throws(() => prepareDownload(root, ["escape.txt"]), (e) => e instanceof DownloadError && e.status === 404);
	}

	// Size and file count caps enforced before reading contents
	assert.throws(() => prepareDownload(root, ["README.md"], { maxBytes: 2 }), (e) => e instanceof DownloadError && e.status === 413);
	assert.throws(() => prepareDownload(root, ["src"], { maxBytes: 10 }), (e) => e instanceof DownloadError && e.status === 413);
	assert.throws(() => prepareDownload(root, ["src"], { maxFiles: 1 }), (e) => e instanceof DownloadError && e.status === 413);
});

test("control API downloads raw files, multi-select ZIPs, and refuses secrets/escapes/unauthenticated requests", async (t) => {
	const h = await harness({ pine: { http: { port: 0 } }, agents: { main: {} } });
	t.after(() => h.close());
	const base = `http://127.0.0.1:${h.pine.http!.port}`;
	const auth = { authorization: `Bearer ${h.pine.token}`, "content-type": "application/json" };
	const ws = path.join(h.home, "agents", "main", "workspace");

	const binBytes = Buffer.from([0x00, 0xff, 0x42, 0x13, 0x37, 0x00, 0xde, 0xad, 0xbe, 0xef]);
	fs.writeFileSync(path.join(ws, "data.bin"), binBytes);
	fs.mkdirSync(path.join(ws, "notes"), { recursive: true });
	fs.writeFileSync(path.join(ws, "notes", "one.md"), "first\n");
	fs.writeFileSync(path.join(ws, "notes", "two.md"), "second\n");

	// Single binary file download returns exact bytes
	const r1 = await fetch(`${base}/agents/main/view/download`, { method: "POST", headers: auth, body: JSON.stringify({ session: "main", paths: ["data.bin"] }) });
	assert.equal(r1.status, 200);
	assert.equal(r1.headers.get("content-type"), "application/octet-stream");
	assert.match(r1.headers.get("content-disposition") ?? "", /filename="data\.bin"/);
	assert.deepEqual(Buffer.from(await r1.arrayBuffer()), binBytes);

	// Multi-select download returns valid ZIP with all selected files
	const r2 = await fetch(`${base}/agents/main/view/download`, { method: "POST", headers: auth, body: JSON.stringify({ session: "main", paths: ["data.bin", "notes"] }) });
	assert.equal(r2.status, 200);
	assert.equal(r2.headers.get("content-type"), "application/zip");
	const entries = readZip(Buffer.from(await r2.arrayBuffer()));
	assert.deepEqual([...entries.keys()], ["data.bin", "notes/one.md", "notes/two.md"]);
	assert.deepEqual(entries.get("data.bin")!.data, binBytes);
	assert.equal(entries.get("notes/one.md")!.data.toString("utf8"), "first\n");
	assert.equal(entries.get("notes/two.md")!.data.toString("utf8"), "second\n");

	// Unauthenticated request refused
	const unauth = await fetch(`${base}/agents/main/view/download`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ paths: ["data.bin"] }) });
	assert.equal(unauth.status, 401);

	// Unknown agent / traversal refused
	const missing = await fetch(`${base}/agents/nobody/view/download`, { method: "POST", headers: auth, body: JSON.stringify({ paths: ["data.bin"] }) });
	assert.equal(missing.status, 404);
	const escape = await fetch(`${base}/agents/main/view/download`, { method: "POST", headers: auth, body: JSON.stringify({ paths: ["../agent.json"] }) });
	assert.equal(escape.status, 400);

	// Home download allows non-secret files and refuses secrets (and symlinks to secrets)
	fs.writeFileSync(path.join(h.home, ".env"), "SECRET_KEY=topsecret\n");
	fs.writeFileSync(path.join(h.home, "note.txt"), "hello home\n");
	if (process.platform !== "win32") {
		fs.symlinkSync(path.join(h.home, ".env"), path.join(h.home, "harmless.txt"));
	}

	const okHome = await fetch(`${base}/home/download`, { method: "POST", headers: auth, body: JSON.stringify({ path: "note.txt" }) });
	assert.equal(okHome.status, 200);
	assert.equal(Buffer.from(await okHome.arrayBuffer()).toString("utf8"), "hello home\n");

	for (const secretPath of [".env", "data/http-token", ...(process.platform !== "win32" ? ["harmless.txt"] : [])]) {
		const refused = await fetch(`${base}/home/download`, { method: "POST", headers: auth, body: JSON.stringify({ path: secretPath }) });
		assert.equal(refused.status, 403, `home download must refuse ${secretPath}`);
	}

	// Direct prepareHomeDownload check on a directory
	assert.throws(() => prepareHomeDownload({ home: h.home, workspaces: { main: ws } }, "agents"), (e) => e instanceof DownloadError && e.status === 400);
});
