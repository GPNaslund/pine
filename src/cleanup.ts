import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { TRASH } from "./config.ts";
import { bin, helperArgv, helperBase, helperPath, isInside, realish } from "./security.ts";

// What pine removes by itself, and the hands it removes with. The policy (what goes after how
// long) is the owner's: `cleanup` in pine.json and in an agent's agent.json (src/config.ts). What
// decides here is where a file lies and how old it is, never what an agent says about it:
//
//   an agent's temp folder     files not written for `scratchDays`
//   an agent's caches          the ones written longest ago, once they hold more than `cacheMb`
//   folders of its workspace   only the ones the owner named (`folders`), by age
//   its workspace's trash      what was tidied out of the workspace, after `trashDays`
//   pine's log                 its oldest lines, once it holds more than `logMb`
//
// Nothing else in a workspace is removed by a rule: what an agent keeps there it may rely on, and
// only the agent knows. That is what the review is for (`listWorkspace`, `toTrash`; the tools
// release_files, workspace_files and clean_workspace in src/tools.ts): the agent says what it no
// longer needs, the main agent agrees, and pine takes what both named once nothing has used it for a while.
//
// All of these folders are ones an agent writes in, so a path there is not taken at its word:
// every deletion is done by a program of the system's in the sandbox that lets it write in that
// folder and nowhere else (`boxed`), as the owner's file tree is changed (src/workspace-view.ts).
// Whatever a path has become since it was looked at, nothing outside is removed. Where there is no
// sandbox (Windows, a Linux without bubblewrap) the same is done in this process without following
// a link: there every agent works with the owner's whole account already, and a race it won would
// give it nothing it does not have.

const DAY = 86_400_000;

export interface Size {
	bytes: number;
	files: number;
	/** When the newest file in it was last written; 0 for none. */
	newest: number;
	/** When the oldest was. */
	oldest: number;
	/**
	 * When a file in it was last read, as the system notes it (its access time); 0 for none. A hint and no
	 * more: Linux notes a read about once a day, macOS only the first one after a file was written, and a
	 * volume may be set up to note none. So it can show that a file was used, never that it was not.
	 */
	read: number;
}

const NOTHING: Size = { bytes: 0, files: 0, newest: 0, oldest: 0, read: 0 };

/**
 * How much a folder (or a file) holds. A link counts as itself and is never followed. Gives the
 * event loop time between folders, so a large tree does not hold up the daemon.
 */
export async function sizeOf(target: string, skip?: (full: string) => boolean, each?: (st: fs.Stats) => void): Promise<Size> {
	const out: Size = { ...NOTHING };
	const add = (st: fs.Stats) => {
		each?.(st);
		out.bytes += st.size;
		out.files++;
		if (st.mtimeMs > out.newest) out.newest = st.mtimeMs;
		if (!out.oldest || st.mtimeMs < out.oldest) out.oldest = st.mtimeMs;
		if (st.atimeMs > out.read) out.read = st.atimeMs;
	};
	let top: fs.Stats;
	try {
		top = await fs.promises.lstat(target);
	} catch {
		return out;
	}
	if (!top.isDirectory()) {
		add(top);
		return out;
	}
	const todo = [target];
	while (todo.length) {
		const dir = todo.pop()!;
		let entries: fs.Dirent[];
		try {
			entries = await fs.promises.readdir(dir, { withFileTypes: true });
		} catch {
			continue;
		}
		const files: string[] = [];
		for (const e of entries) {
			const full = path.join(dir, e.name);
			if (skip?.(full)) continue;
			if (e.isDirectory()) todo.push(full);
			else files.push(full);
		}
		for (let i = 0; i < files.length; i += 32) {
			const stats = await Promise.all(files.slice(i, i + 32).map((f) => fs.promises.lstat(f).catch(() => undefined)));
			for (const st of stats) if (st) add(st);
		}
	}
	return out;
}

/**
 * Run a program of the system's with fixed arguments in a sandbox that lets it write in `base` and
 * nowhere else. Undefined where there is no sandbox. `lines` counts what it printed.
 */
function boxed(base: string, argv: string[], timeoutMs = 300_000): Promise<{ code: number; err: string; lines: number; deleteErrors: number }> | undefined {
	const jail = helperArgv([base]);
	if (!jail) return undefined;
	return new Promise((resolve) => {
		const child = spawn(jail[0], [...jail.slice(1), ...argv], { stdio: ["ignore", "pipe", "pipe"], env: { ...helperBase(), PATH: helperPath(), LC_ALL: "C" } });
		let err = "";
		let errTail = "";
		let deleteErrors = 0;
		let lines = 0;
		child.stdout!.on("data", (d: Buffer) => {
			for (const b of d) if (b === 0) lines++;
		});
		child.stderr!.on("data", (d: Buffer) => {
			const chunk = d.toString("utf8");
			if (err.length < 2000) err += chunk.slice(0, 2000 - err.length);
			// BSD find's -delete returns true even when unlink fails, logging "find: -delete: ..." per file.
			const parts = (errTail + chunk).split("\n");
			errTail = parts.pop()!;
			for (const line of parts) if (line.startsWith("find: -delete:")) deleteErrors++;
		});
		const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
		child.on("error", (e) => (clearTimeout(timer), resolve({ code: 127, err: e.message, lines, deleteErrors })));
		child.on("close", (code) => {
			clearTimeout(timer);
			if (errTail.startsWith("find: -delete:")) deleteErrors++;
			resolve({ code: code ?? 1, err, lines, deleteErrors });
		});
	});
}

/** A real folder (no link) that lies where its name says, inside `base` or `base` itself. */
function realFolder(base: string, dir: string): boolean {
	try {
		if (!fs.lstatSync(dir).isDirectory()) return false;
	} catch {
		return false;
	}
	const real = realish(dir);
	return real === realish(base) || isInside(realish(base), real);
}

/** A path as `find -path` takes it literally: its pattern characters escaped. */
const literal = (p: string) => p.replace(/[[\]*?\\]/g, "\\$&");

/**
 * Remove the files (and links) under `dir` that were not written for `days`, and the folders that
 * are empty then; `dir` itself stays. `base` is the folder the removal is held to (the agent's
 * temp folder, its workspace); `keep` names files and folders that stay whatever their age, with
 * everything in them. Returns how many files went.
 */
export async function removeOld(base: string, dir: string, days: number, keep: string[] = []): Promise<number> {
	if (!(days > 0) || !realFolder(base, dir)) return 0;
	const root = realish(dir);
	const kept = [...new Set(keep.map((k) => realish(k)))];
	// A folder inside a kept one is not looked at at all.
	if (kept.some((k) => k === root || isInside(k, root))) return 0;
	const minutes = Math.max(1, Math.ceil(days * 1440));
	// (Not -prune: -delete works from the deepest entry up, and -prune does nothing then.)
	const not = kept.flatMap((k) => ["!", "-path", literal(k), "!", "-path", `${literal(k)}/*`]);
	const run = boxed(realish(base), [bin("find"), root, "-mindepth", "1", ...not, "(", "-type", "f", "-o", "-type", "l", ")", "-mmin", `+${minutes}`, "-delete", "-print0"]);
	if (run) {
		const done = await run;
		// (-delete works from the deepest entry up; a folder that is in use stays, which is no error.)
		await boxed(realish(base), [bin("find"), root, "-mindepth", "1", ...not, "-depth", "-type", "d", "-empty", "-delete"]);
		return Math.max(0, done.lines - done.deleteErrors);
	}
	// No sandbox on this system: the same in this process, never through a link.
	let gone = 0;
	const before = Date.now() - days * DAY;
	const walk = (d: string): boolean => {
		let entries: fs.Dirent[];
		try {
			entries = fs.readdirSync(d, { withFileTypes: true });
		} catch {
			return false;
		}
		let left = 0;
		for (const e of entries) {
			const full = path.join(d, e.name);
			if (kept.some((k) => k === full || isInside(k, full))) {
				left++;
				continue;
			}
			if (e.isDirectory()) {
				if (walk(full)) {
					try {
						fs.rmdirSync(full);
					} catch {
						left++;
					}
				} else left++;
				continue;
			}
			try {
				if (fs.lstatSync(full).mtimeMs < before) {
					fs.unlinkSync(full);
					gone++;
				} else left++;
			} catch {
				left++;
			}
		}
		return left === 0;
	};
	walk(root);
	return gone;
}

/** Remove these files and folders, each with what is in it, all of them inside `base`. A link is removed itself, never what it points at. */
export async function removeAll(base: string, targets: string[]): Promise<void> {
	const real = realish(base);
	// Resolve symlinks on the parent chain so a symlinked `base` (e.g. /var -> /private/var) matches,
	// while keeping the final entry name untouched so a link is removed itself, never its target.
	const inside = targets
		.map((t) => {
			const abs = path.resolve(t);
			return path.join(realish(path.dirname(abs)), path.basename(abs));
		})
		.filter((t) => t !== real && isInside(real, t) && (realish(path.dirname(t)) === real || isInside(real, realish(path.dirname(t)))));
	if (!inside.length) return;
	if (helperArgv([real])) {
		for (let i = 0; i < inside.length; i += 400) {
			const done = await boxed(real, [bin("rm"), "-rf", "--", ...inside.slice(i, i + 400)])!;
			if (done.code !== 0) throw new Error(done.err.trim().split("\n")[0] || `rm ended with ${done.code}`);
		}
		return;
	}
	for (const t of inside) fs.rmSync(t, { recursive: true, force: true });
}

// ---- caches ----------------------------------------------------------------------------------------

/** Folders in an agent's private home that hold only what a program can fetch or build again. */
const CACHES = [
	".npm",
	".bun/install/cache",
	".cargo/registry",
	".gradle/caches",
	".m2/repository",
	".pnpm-store",
	".local/share/pnpm/store",
	"Library/pnpm/store",
	".yarn/cache",
	".nuget/packages",
	"go/pkg/mod/cache",
	"AppData/Local/npm-cache",
	"AppData/Local/pnpm/store",
	"AppData/Local/Yarn/Cache",
	"AppData/Local/pip/Cache",
	"AppData/Local/go-build",
];
/** Folders whose every entry is such a cache, one per program. */
const CACHE_FOLDERS = [".cache", "Library/Caches"];

/** The caches in an agent's private home, each with what it holds. */
export async function caches(home: string): Promise<Array<{ path: string } & Size>> {
	const found: string[] = [];
	for (const rel of CACHES) if (realFolder(home, path.join(home, rel))) found.push(path.join(home, rel));
	for (const rel of CACHE_FOLDERS) {
		const dir = path.join(home, rel);
		if (!realFolder(home, dir)) continue;
		let names: string[];
		try {
			names = fs.readdirSync(dir);
		} catch {
			continue;
		}
		for (const name of names) found.push(path.join(dir, name));
	}
	return Promise.all(found.map(async (p) => ({ path: p, ...(await sizeOf(p)) })));
}

/**
 * Keep an agent's caches under `capMb`: the ones written longest ago go first, each whole, until
 * what is left fits. Returns the bytes that went.
 */
export async function capCaches(home: string, capMb: number): Promise<number> {
	if (!(capMb > 0) || !fs.existsSync(home)) return 0;
	const all = (await caches(home)).sort((a, b) => a.newest - b.newest);
	let total = all.reduce((n, c) => n + c.bytes, 0);
	const cap = capMb * 1024 * 1024;
	const going: typeof all = [];
	for (const c of all) {
		if (total <= cap) break;
		going.push(c);
		total -= c.bytes;
	}
	if (!going.length) return 0;
	await removeAll(home, going.map((c) => c.path));
	return going.reduce((n, c) => n + c.bytes, 0);
}

/** Remove all of an agent's caches: the owner's own hand (the storage page's Clear). Returns the bytes that went. */
export async function clearCaches(home: string): Promise<number> {
	if (!fs.existsSync(home)) return 0;
	const all = await caches(home);
	await removeAll(home, all.map((c) => c.path));
	return all.reduce((n, c) => n + c.bytes, 0);
}

// ---- the log ---------------------------------------------------------------------------------------

const ROLL_CHUNK = 1024 * 1024;

/**
 * Keep pine's log under `capMb`: once it holds more, its newer half stays, from the start of a
 * line. The log is appended to by its path, so the next line goes into the new file.
 */
export function rollLog(file: string, capMb: number): boolean {
	if (!(capMb > 0)) return false;
	const cap = Math.floor(capMb * 1024 * 1024);
	let size = 0;
	try {
		size = fs.statSync(file).size;
	} catch {
		return false;
	}
	if (size <= cap) return false;
	const keep = Math.floor(cap / 2);
	const from = size - keep;
	const buf = Buffer.allocUnsafe(Math.max(1, Math.min(ROLL_CHUNK, keep)));
	const fresh = `${file}.rolling`;
	const rfd = fs.openSync(file, "r");
	try {
		let start = from;
		let pos = from;
		while (pos < size) {
			const n = fs.readSync(rfd, buf, 0, Math.min(buf.length, size - pos), pos);
			if (n <= 0) break;
			const cut = buf.subarray(0, n).indexOf(10);
			if (cut >= 0) {
				start = pos + cut + 1;
				break;
			}
			pos += n;
		}
		const wfd = fs.openSync(fresh, "w", 0o600);
		try {
			let cur = start;
			while (cur < size) {
				const n = fs.readSync(rfd, buf, 0, Math.min(buf.length, size - cur), cur);
				if (n <= 0) break;
				let off = 0;
				while (off < n) off += fs.writeSync(wfd, buf, off, n - off);
				cur += n;
			}
		} finally {
			fs.closeSync(wfd);
		}
	} catch (e) {
		try {
			fs.unlinkSync(fresh);
		} catch {}
		throw e;
	} finally {
		fs.closeSync(rfd);
	}
	try {
		fs.renameSync(fresh, file);
	} catch (e) {
		const code = (e as NodeJS.ErrnoException).code;
		if (code !== "EBUSY" && code !== "EPERM") {
			try {
				fs.unlinkSync(fresh);
			} catch {}
			throw e;
		}
		const sfd = fs.openSync(fresh, "r");
		const dfd = fs.openSync(file, "w", 0o600);
		try {
			let n: number;
			while ((n = fs.readSync(sfd, buf, 0, buf.length, null)) > 0) {
				let off = 0;
				while (off < n) off += fs.writeSync(dfd, buf, off, n - off);
			}
		} finally {
			fs.closeSync(sfd);
			fs.closeSync(dfd);
			try {
				fs.unlinkSync(fresh);
			} catch {}
		}
	}
	return true;
}

// ---- a workspace's trash -----------------------------------------------------------------------------

/** A file of a workspace as the review names it: from the top of the workspace, forward slashes. */
const relOf = (workspace: string, full: string) => path.relative(workspace, full).split(path.sep).join("/");

/**
 * A name in the workspace as it is acted on: the folder it lies in with links resolved (which has
 * to be inside), and its last part as it is, so that a link is moved itself. Throws for a name
 * that is none, leads out, or is not there.
 */
export function nameIn(workspace: string, rel: unknown): string {
	const base = realish(workspace);
	if (typeof rel !== "string" || !rel.trim() || rel.includes("\0")) throw new Error("a path from the top of the workspace, as workspace_files lists it");
	const named = path.resolve(base, rel.trim());
	if (named === base || !isInside(base, named)) throw new Error(`${rel} is not a name in the workspace`);
	const dir = realish(path.dirname(named));
	if (dir !== base && !isInside(base, dir)) throw new Error(`${rel} leads out of the workspace: a link on the way points elsewhere`);
	const full = path.join(dir, path.basename(named));
	try {
		fs.lstatSync(full);
	} catch {
		throw new Error(`there is no ${rel} in the workspace`);
	}
	return full;
}

/**
 * Move files and folders of a workspace into its trash (`.trash/<when>/<where they were>`), where
 * they wait until `emptyTrash` removes them. `targets` are names `nameIn` gave. Returns the folder
 * of the trash they are in now, from the top of the workspace.
 */
export async function toTrash(workspace: string, targets: string[], now = Date.now()): Promise<string> {
	const base = realish(workspace);
	const trash = path.join(base, TRASH);
	try {
		if (!fs.lstatSync(trash).isDirectory()) throw new Error(`${TRASH} in the workspace is not a folder; nothing was moved. Remove it or give it another name`);
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
	}
	let stamp = String(now);
	while (fs.existsSync(path.join(trash, stamp))) stamp = String(Number(stamp) + 1);
	const into = path.join(trash, stamp);
	const pairs = targets.flatMap((t) => [t, path.join(into, path.relative(base, t))]);
	const script = 'set -e; while [ $# -gt 1 ]; do mkdir -p -- "$(dirname -- "$2")"; mv -- "$1" "$2"; shift 2; done';
	if (helperArgv([base])) {
		// In batches: a released folder can be thousands of files, more than one command line holds.
		for (let i = 0; i < pairs.length; i += 400) {
			const done = await boxed(base, [bin("sh"), "-c", script, "sh", ...pairs.slice(i, i + 400)])!;
			if (done.code !== 0) throw new Error(done.err.trim().split("\n")[0] || `the helper ended with ${done.code}`);
		}
	} else {
		for (let i = 0; i < pairs.length; i += 2) {
			fs.mkdirSync(path.dirname(pairs[i + 1]), { recursive: true });
			fs.renameSync(pairs[i], pairs[i + 1]);
		}
	}
	return relOf(base, into);
}

/** What waits in a workspace's trash, by when it was put there. */
export function trashed(workspace: string): Array<{ path: string; at: number }> {
	const trash = path.join(realish(workspace), TRASH);
	if (!realFolder(workspace, trash)) return [];
	let names: string[];
	try {
		names = fs.readdirSync(trash);
	} catch {
		return [];
	}
	return names.map((name) => {
		const full = path.join(trash, name);
		let at = /^\d{10,16}$/.test(name) ? Number(name) : 0;
		if (!at) {
			try {
				at = fs.lstatSync(full).mtimeMs;
			} catch {
				at = Date.now();
			}
		}
		return { path: full, at };
	});
}

/** Delete what has waited in a workspace's trash for `days`; all of it with `days` 0. Returns how many batches went. */
export async function emptyTrash(workspace: string, days: number): Promise<number> {
	const all = trashed(workspace);
	const going = days <= 0 ? all : all.filter((t) => Date.now() - t.at >= days * DAY);
	if (!going.length) return 0;
	await removeAll(workspace, going.map((t) => t.path));
	return going.length;
}

/** A scan reads at least this many files of a workspace, and at least this share of them, within a few minutes. */
const SCAN_LEAST = 5;
const SCAN_SHARE = 0.4;

/**
 * The minutes in which most of a workspace's files were read at once. That is a program going through the
 * whole folder (a backup, a copy, a search, the system's index), not the agent using a file, so a read then
 * tells nothing about use. A minute counts with the minutes beside it, since such a pass can cross one.
 */
export async function scanMinutes(workspace: string): Promise<Set<number>> {
	const base = realish(workspace);
	const counts = new Map<number, number>();
	const s = await sizeOf(base, (f) => f === path.join(base, TRASH), (st) => {
		const m = Math.floor(st.atimeMs / 60_000);
		counts.set(m, (counts.get(m) ?? 0) + 1);
	});
	const least = Math.max(SCAN_LEAST, Math.ceil(s.files * SCAN_SHARE));
	const out = new Set<number>();
	for (const m of counts.keys()) {
		if ((counts.get(m - 1) ?? 0) + counts.get(m)! + (counts.get(m + 1) ?? 0) >= least) {
			if (counts.has(m - 1)) out.add(m - 1);
			out.add(m);
			if (counts.has(m + 1)) out.add(m + 1);
		}
	}
	return out;
}

/** Whether a read fell in one of those minutes. */
export const scanned = (minutes: Set<number>, at: number) => minutes.has(Math.floor(at / 60_000));

// ---- a workspace, listed for its review ------------------------------------------------------------

export interface WorkspaceEntry {
	/** From the top of the workspace; a folder ends with "/". */
	path: string;
	folder: boolean;
	bytes: number;
	/** For a folder: the files in it, at any depth. */
	files: number;
	/** When it (for a folder: its newest file) was last written. */
	changed: number;
	/** For a folder: when its oldest file was last written. */
	oldest?: number;
	/** When it (for a folder: any file in it) was last read, as the system notes it (`Size.read`). */
	read: number;
	/** Why it stays whatever is asked: the agent's own file, a skill folder. */
	own?: string;
	/** A link: it is listed as itself, and what it points at is not looked at. */
	link?: boolean;
}

/**
 * What lies in one folder of a workspace (the top without `rel`), as names with sizes and ages:
 * a folder as one line with what it holds in all. The trash is left out. Links are never
 * followed, and a folder that leads out of the workspace is not listed.
 */
export async function listWorkspace(workspace: string, rel = "", own: (full: string) => string | undefined = () => undefined): Promise<{ entries: WorkspaceEntry[]; total: Size } | undefined> {
	const base = realish(workspace);
	const dir = rel ? path.resolve(base, rel) : base;
	if (!realFolder(base, dir)) return undefined;
	const real = realish(dir);
	const entries: WorkspaceEntry[] = [];
	const total: Size = { ...NOTHING };
	for (const e of await fs.promises.readdir(real, { withFileTypes: true })) {
		const full = path.join(real, e.name);
		if (real === base && e.name === TRASH) continue;
		const why = own(full);
		if (e.isDirectory()) {
			const s = await sizeOf(full);
			entries.push({ path: `${relOf(base, full)}/`, folder: true, bytes: s.bytes, files: s.files, changed: s.newest, oldest: s.oldest || undefined, read: s.read, ...(why ? { own: why } : {}) });
			total.bytes += s.bytes;
			total.files += s.files;
			continue;
		}
		let st: fs.Stats;
		try {
			st = await fs.promises.lstat(full);
		} catch {
			continue;
		}
		entries.push({ path: relOf(base, full), folder: false, bytes: st.size, files: 1, changed: st.mtimeMs, read: st.atimeMs, ...(why ? { own: why } : {}), ...(st.isSymbolicLink() ? { link: true } : {}) });
		total.bytes += st.size;
		total.files++;
	}
	entries.sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path));
	return { entries, total };
}

/** "3.2 MB", "410 KB", "12 bytes": a size for a person to read. */
export function sizeText(bytes: number): string {
	if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
	if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
	if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
	return `${bytes} byte${bytes === 1 ? "" : "s"}`;
}

/** "today", "yesterday", "12 days ago": how long ago something was written. */
export function agoText(at: number, now = Date.now()): string {
	const days = Math.floor((now - at) / DAY);
	return days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
}
