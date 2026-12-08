// End to end: start the real server process and talk to it over stdio, exactly like Claude Desktop does.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = fileURLToPath(new URL("..", import.meta.url));
let client: Client;

beforeAll(async () => {
  client = new Client({ name: "e2e", version: "0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["--import", "tsx", "src/index.ts"],
      cwd: root,
      env: { PATH: process.env.PATH ?? "" }, // nothing else: the server needs no secrets or configuration
      stderr: "ignore",
    }),
  );
}, 30_000);
afterAll(() => client.close());

describe("stdio server", () => {
  it("lists six read-only tools", async () => {
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(6);
    expect(tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
  });

  it("answers a tool call with JSON", async () => {
    const r = await client.callTool({ name: "get_services", arguments: {} });
    const { services } = JSON.parse((r.content as { text: string }[])[0]!.text) as { services: { code: string }[] };
    expect(services.map((s) => s.code)).toContain("mani-gel");
  });
});

describe("stdio server, --source=northwind", () => {
  // tools/list does not call OData, so this needs no network: the tool calls are tested on recordings (odata.test.ts)
  it("starts with the OData source and lists its four tools", async () => {
    const northwind = new Client({ name: "e2e", version: "0" });
    await northwind.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ["--import", "tsx", "src/index.ts", "--source=northwind"],
        cwd: root,
        env: { PATH: process.env.PATH ?? "" },
        stderr: "ignore",
      }),
    );
    const { tools } = await northwind.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["find_customer", "get_services", "salon_day", "salon_week"]);
    expect(northwind.getInstructions()).toMatch(/Northwind/);
    await northwind.close();
  }, 30_000);
});
