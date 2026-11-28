// The tools an agent has in bb, served to the eval agent over MCP (stdio, JSON-RPC lines). The
// tools themselves live in evals/tools.ts: the same nine bb registers, answered from the case's
// fixtures ($IRIS_EVAL_FIXTURES: its files, earlier cards and pins). A load() of a file the case
// doesn't hold stays pending, as it does before a file exists. Every call is logged as a JSON line
// to $IRIS_EVAL_LOG for scoring.
//   npx tsx evals/mcp-server.ts
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { fixturesFromEnv } from "./fixtures";
import { TOOLS, createTools } from "./tools";

const call = createTools(fixturesFromEnv());

const send = (msg: unknown) => process.stdout.write(`${JSON.stringify(msg)}\n`);
// Calls answer in the order they came, so the log and pins keep the agent's order.
let queue: Promise<void> = Promise.resolve();
createInterface({ input: process.stdin }).on("line", (line) => {
  let msg: { id?: number | string; method?: string; params?: Record<string, unknown> };
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  if (msg.id === undefined) return; // a notification
  if (msg.method === "initialize") {
    send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: (msg.params?.protocolVersion as string) ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "iris", version: "1" } } });
  } else if (msg.method === "tools/list") {
    send({ jsonrpc: "2.0", id: msg.id, result: { tools: TOOLS } });
  } else if (msg.method === "tools/call") {
    const id = msg.id;
    const toolName = String(msg.params?.name);
    const toolArgs = (msg.params?.arguments as Record<string, unknown>) ?? {};
    queue = queue.then(async () => {
      const r = await call(toolName, toolArgs).catch((e: unknown) => ({ text: e instanceof Error ? e.message : String(e), isError: true }));
      if (process.env.IRIS_EVAL_LOG) appendFileSync(process.env.IRIS_EVAL_LOG, `${JSON.stringify({ name: toolName, args: toolArgs, isError: r.isError ?? false })}\n`);
      send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: r.text }], isError: r.isError ?? false } });
    });
  } else {
    send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: `Unknown method ${msg.method}` } });
  }
});
