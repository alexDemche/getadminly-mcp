#!/usr/bin/env node
// stdio entry point: an MCP client (Claude Desktop, Claude Code, MCP Inspector) starts this process and talks
// JSON-RPC over stdin/stdout. Nothing but the protocol may be written to stdout: logs go to stderr.
//
// Data source, chosen by an argument (not the environment: the process needs no secrets or configuration):
//   (none) / --source=demo   the generated demo salon: no network, no files
//   --source=northwind       the public Northwind OData V4 service (services.odata.org): read-only HTTPS GETs
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { DemoSalonReader } from "./demo-reader.js";
import { ODataSalonReader } from "./odata-reader.js";
import type { SalonReader } from "./reader.js";
import { createServer } from "./server.js";

const READERS: Record<string, () => SalonReader> = {
  demo: () => new DemoSalonReader(),
  northwind: () => new ODataSalonReader(),
};

const source = process.argv.find((a) => a.startsWith("--source="))?.slice("--source=".length) ?? "demo";
const makeReader = READERS[source];
if (!makeReader) {
  console.error(`[getadminly-mcp] unknown --source=${source}; use one of: ${Object.keys(READERS).join(", ")}`);
  process.exit(2);
}

const server = createServer(makeReader());
await server.connect(new StdioServerTransport());
console.error(`[getadminly-mcp] ready: ${source}, read-only, stdio`);
