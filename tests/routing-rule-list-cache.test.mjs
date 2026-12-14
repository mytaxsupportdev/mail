import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = mkdtempSync(join(root, "tests", ".tmp-routing-rule-cache-"));
const realFetch = globalThis.fetch;
after(() => { rmSync(outDir, { recursive: true, force: true }); globalThis.fetch = realFetch; });
await build({
	stdin: { contents: "export * from './src/lib/cloudflare-api';", resolveDir: root, loader: "ts" },
	outfile: join(outDir, "api.mjs"),
	bundle: true,
	platform: "node",
	format: "esm",
	packages: "external",
	alias: { "@": join(root, "src") },
	logLevel: "silent",
});
const api = await import(pathToFileURL(join(outDir, "api.mjs")).href);

test("addresses of one operation share a single rules listing per zone", async () => {
	const calls = [];
	globalThis.fetch = async (url, init = {}) => {
		const method = init.method ?? "GET";
		calls.push(`${method} ${new URL(String(url)).pathname}`);
		const result = method === "GET" ? [] : { id: "new-rule" };
		return new Response(JSON.stringify({ success: true, errors: [], result, result_info: { total_pages: 1 } }));
	};
	const cache = new Map();
	const env = { CF_TOKEN: "token" };
	await Promise.all(["a", "b", "c", "d"].map((name) => api.ensureEmailRoutingRuleToWorker(env, "zone", `${name}@example.com`, undefined, cache)));
	assert.equal(calls.filter((call) => call.startsWith("GET")).length, 1);
	assert.equal(calls.filter((call) => call.startsWith("POST")).length, 4);
});

// Cloudflare answers 409 code 2014 when a rule with the same matcher exists; its list can lag right after a create.
function duplicateAware(listings) {
	const calls = [];
	globalThis.fetch = async (url, init = {}) => {
		const method = init.method ?? "GET";
		calls.push(method);
		if (method === "POST") {
			return new Response(JSON.stringify({ success: false, errors: [{ code: 2014, message: "Duplicated Zone rule" }], result: null }), { status: 409 });
		}
		const result = listings.shift() ?? [];
		return new Response(JSON.stringify({ success: true, errors: [], result, result_info: { total_pages: 1 } }));
	};
	return calls;
}
const workerRule = (address) => ({ id: "existing", enabled: true, matchers: [{ type: "literal", field: "to", value: address }], actions: [{ type: "worker", value: ["mailflare"] }] });

test("a duplicate the rules list does not show yet is the rule this attempt just made, not a failure", async () => {
	const calls = duplicateAware([[], []]);
	const changes = [];
	const rule = await api.ensureEmailRoutingRuleToWorker({ CF_TOKEN: "token" }, "zone", "me@example.com", changes);
	assert.equal(rule.enabled, true);
	assert.deepEqual(changes, [], "nothing new to roll back");
	assert.deepEqual(calls, ["GET", "POST", "GET"]);
});

test("a duplicate that the second listing shows as a Worker route is returned", async () => {
	duplicateAware([[], [workerRule("me@example.com")]]);
	const rule = await api.ensureEmailRoutingRuleToWorker({ CF_TOKEN: "token" }, "zone", "me@example.com");
	assert.equal(rule.id, "existing");
});

test("a duplicate that forwards the address elsewhere is a clear conflict", async () => {
	const forward = { id: "fwd", enabled: true, matchers: [{ type: "literal", field: "to", value: "me@example.com" }], actions: [{ type: "forward", value: ["me@gmail.com"] }] };
	duplicateAware([[forward], [forward]]);
	await assert.rejects(api.ensureEmailRoutingRuleToWorker({ CF_TOKEN: "token" }, "zone", "me@example.com"), /already has an Email Routing rule for me@example\.com/);
});

test("a rule created in one call is seen by the next call that shares the cache", async () => {
	const calls = [];
	globalThis.fetch = async (url, init = {}) => {
		const method = init.method ?? "GET";
		calls.push(method);
		const result = method === "GET" ? [] : workerRule("me@example.com");
		return new Response(JSON.stringify({ success: true, errors: [], result, result_info: { total_pages: 1 } }));
	};
	const cache = new Map();
	await api.ensureEmailRoutingRuleToWorker({ CF_TOKEN: "token" }, "zone", "me@example.com", undefined, cache);
	await api.ensureEmailRoutingRuleToWorker({ CF_TOKEN: "token" }, "zone", "me@example.com", undefined, cache);
	assert.deepEqual(calls, ["GET", "POST"]);
});
