#!/usr/bin/env node
// stdio entry point: an MCP client (Claude Desktop, Claude Code, MCP Inspector) starts this process and talks
// JSON-RPC over stdin/stdout. Nothing but the protocol may be written to stdout: logs go to stderr.
//
// The process needs nothing from its environment: no API keys, no database, no network, no files.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { DemoSalonReader } from "./demo-reader.js";
import { createServer } from "./server.js";

const server = createServer(new DemoSalonReader());
await server.connect(new StdioServerTransport());
console.error("[getadminly-mcp] ready: demo salon, read-only, stdio");
