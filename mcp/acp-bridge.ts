// pine's tools for an ACP program that starts its MCP servers itself (src/acp.ts): a relay from its
// stdin and stdout to the bridge's door on the loopback, whose address and word it is given in
// PINE_ACP_BRIDGE. It decides nothing and runs nothing: every message goes to the door as it came,
// and every answer back.

const url = process.env.PINE_ACP_BRIDGE ?? "";
const word = /\/mcp\/([\w-]+)$/.exec(url)?.[1];
if (!word || !/^http:\/\/127\.0\.0\.1:\d+\/mcp\/[\w-]+$/.test(url)) {
	process.stderr.write("PINE_ACP_BRIDGE names no door of pine's\n");
	process.exit(2);
}

async function relay(line: string): Promise<void> {
	try {
		const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: `Bearer ${word}` }, body: line });
		if (res.status === 202) return;
		const text = await res.text();
		if (!res.ok) throw new Error(`pine answered ${res.status}`);
		const reply = JSON.parse(text);
		for (const r of Array.isArray(reply) ? reply : [reply]) process.stdout.write(`${JSON.stringify(r)}\n`);
	} catch (e) {
		let id: unknown;
		try {
			id = JSON.parse(line)?.id;
		} catch {}
		if (id !== undefined && id !== null) process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32603, message: e instanceof Error ? e.message : String(e) } })}\n`);
	}
}

let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk: string) => {
	buf += chunk;
	for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
		const line = buf.slice(0, i).trim();
		buf = buf.slice(i + 1);
		// Each on its own: a call of a tool waits for pine, the others must not wait behind it.
		if (line) void relay(line);
	}
});
process.stdin.on("end", () => process.exit(0));
