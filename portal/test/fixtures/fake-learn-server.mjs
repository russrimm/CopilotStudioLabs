// A tiny fake Microsoft Learn MCP server for browser tests and visual checks: no network, fully scripted.
// The portal under test is started with LEARN_MCP_URL set to `endpoint`, so its server-side search and page reads talk to this.
import { createServer } from "node:http";
import { once } from "node:events";

/**
 * @param {{search?: (query: string) => object[], pages?: Record<string, string>, down?: () => boolean}} options
 *   `search` returns `{ title, url, content }` hits for a query; `pages` maps a Learn path (no locale) to markdown;
 *   `down` returns true while the server should refuse every request, as when Microsoft Learn cannot be reached
 */
export async function startFakeLearn({ search = () => [], pages = {}, down = () => false } = {}) {
  const calls = { search: [], fetch: [] };
  const server = createServer(async (req, res) => {
    if (down()) {
      res.writeHead(503).end("down");
      return;
    }
    const body = JSON.parse(Buffer.concat(await Array.fromAsync(req)).toString("utf8") || "{}");
    res.setHeader("content-type", "application/json");
    if (body.method === "initialize") {
      res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2025-06-18" } }));
      return;
    }
    if (body.method !== "tools/call") {
      res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: {} }));
      return;
    }
    const { name, arguments: args } = body.params;
    let text = "";
    if (name === "microsoft_docs_search") {
      calls.search.push(args.query);
      text = JSON.stringify({ results: search(args.query) });
    } else if (name === "microsoft_docs_fetch") {
      calls.fetch.push(args.url);
      const pathname = new URL(args.url).pathname.replace(/^\/[a-z]{2}-[a-z]{2}(?=\/)/, "");
      text = pages[pathname] ?? "The provided URL is not a valid Microsoft documentation webpage link.";
    }
    res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { content: [{ type: "text", text }] } }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    endpoint: `http://127.0.0.1:${server.address().port}`,
    calls,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
