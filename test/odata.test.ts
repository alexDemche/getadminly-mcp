// OData: the client (src/odata/client.ts) with hand-made responses, and ODataSalonReader (src/odata-reader.ts) on
// recorded Northwind responses. No network in CI: a request that was not recorded fails the test.
//
// Re-record after changing a query:  npm run record:northwind   (RECORD=1: real HTTPS, rewrites the fixture file)
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ODataClient, ODataError, odataString, type Fetch } from "../src/odata/client.js";
import { NORTHWIND_URL, ODataSalonReader } from "../src/odata-reader.js";
import { createServer } from "../src/server.js";

// ---------- Record / replay ----------

const RECORD = process.env.RECORD === "1";
const FIXTURE = fileURLToPath(new URL("fixtures/northwind.json", import.meta.url));
type Recording = Record<string, { status: number; body: unknown }>;
const recording: Recording = RECORD || !existsSync(FIXTURE) ? {} : JSON.parse(readFileSync(FIXTURE, "utf8"));
/** The URL without the service root, so the fixture file reads like a list of queries. */
const key = (url: string) => decodeURIComponent(url.replace(NORTHWIND_URL, ""));
const requested: string[] = [];

const northwind: Fetch = async (input, init) => {
  const url = String(input);
  requested.push(key(url));
  if (RECORD) {
    const res = await fetch(url, init);
    const body: unknown = await res.json();
    recording[key(url)] = { status: res.status, body };
    return Response.json(body, { status: res.status });
  }
  const hit = recording[key(url)];
  if (!hit) throw new Error(`No recorded response for ${key(url)}. Run: npm run record:northwind`);
  return Response.json(hit.body, { status: hit.status });
};

afterAll(() => {
  if (RECORD) writeFileSync(FIXTURE, `${JSON.stringify(recording, null, 1)}\n`);
});

// Anything that bypasses the injected fetch would reach the network: make it fail instead
beforeEach(() => {
  requested.length = 0;
  if (!RECORD) vi.stubGlobal("fetch", () => Promise.reject(new Error("network is off in tests")));
});
afterEach(() => vi.unstubAllGlobals());

// ---------- The client, with hand-made responses ----------

const BASE = "https://example.test/odata/v4/Shop.svc/";
const Row = z.object({ ID: z.number() });

/** A fake service: URL → response body (status 200), or a function for anything special. */
function fakeService(pages: Record<string, unknown>, calls: { url: string; init?: RequestInit }[] = []): Fetch {
  return async (input, init) => {
    const url = String(input);
    calls.push({ url, init });
    if (!(url in pages)) return Response.json({ error: { message: "not found" } }, { status: 404 });
    return Response.json(pages[url]);
  };
}

describe("ODataClient", () => {
  it("builds the query URL: $filter, $select, $expand, $orderby, $top", () => {
    const url = new ODataClient(BASE).url("Orders", {
      filter: "OrderDate ge 1997-01-15T00:00:00Z and contains(Phone,'4321')",
      select: ["OrderID", "OrderDate"],
      expand: "Employee($select=FirstName;$expand=Manager)",
      orderby: "OrderID desc",
      top: 5,
    });
    expect(url.startsWith(`${BASE}Orders?$filter=`)).toBe(true);
    expect(url).not.toContain(" "); // encoded, not "+"
    expect(decodeURIComponent(url)).toBe(
      `${BASE}Orders?$filter=OrderDate ge 1997-01-15T00:00:00Z and contains(Phone,'4321')&$select=OrderID,OrderDate` +
        "&$expand=Employee($select=FirstName;$expand=Manager)&$orderby=OrderID desc&$top=5",
    );
  });

  it("string literals escape quotes: input cannot rewrite the filter (OData injection)", () => {
    expect(odataString("O'Brien")).toBe("'O''Brien'");
    // Meant to close the literal and add "or true": stays one literal, so the service searches for this exact text
    const attack = "x') or true or contains(Phone,'";
    expect(odataString(attack)).toBe("'x'') or true or contains(Phone,'''");
    expect(odataString(attack).slice(1, -1).replaceAll("''", "")).not.toContain("'");
  });

  it("follows @odata.nextLink (relative, as Northwind sends it) and joins the pages", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const client = new ODataClient(
      BASE,
      fakeService(
        {
          [`${BASE}Items`]: { value: [{ ID: 1 }, { ID: 2 }], "@odata.nextLink": "Items?$skiptoken=2" },
          [`${BASE}Items?$skiptoken=2`]: { value: [{ ID: 3 }] },
        },
        calls,
      ),
    );
    expect(await client.list("Items", {}, Row)).toEqual([{ ID: 1 }, { ID: 2 }, { ID: 3 }]);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.init).toMatchObject({ headers: { Accept: "application/json", "OData-MaxVersion": "4.0" }, redirect: "error" });
    expect(calls[0]!.init!.signal).toBeInstanceOf(AbortSignal); // a timeout on every request
  });

  it.each([
    ["another host", "https://evil.example/collect?$skiptoken=1"],
    ["cloud metadata (SSRF)", "http://169.254.169.254/latest/meta-data/"],
    ["another path on the same host", "/admin/Users"],
  ])("does not follow a nextLink to %s", async (_, nextLink) => {
    const calls: { url: string }[] = [];
    const client = new ODataClient(BASE, fakeService({ [`${BASE}Items`]: { value: [{ ID: 1 }], "@odata.nextLink": nextLink } }, calls));
    await expect(client.list("Items", {}, Row)).rejects.toThrow(/nextLink outside the service/);
    expect(calls).toHaveLength(1);
  });

  it("stops after maxPages: an endless nextLink loop is an error, not an infinite loop", async () => {
    const client = new ODataClient(BASE, fakeService({ [`${BASE}Items`]: { value: [{ ID: 1 }], "@odata.nextLink": "Items" } }), { maxPages: 3 });
    await expect(client.list("Items", {}, Row)).rejects.toThrow(/more than 3 pages/);
  });

  it("an error response → ODataError with the message, without the service's stack trace", async () => {
    const client = new ODataClient(BASE, async () =>
      Response.json(
        { error: { code: "", message: "There is an unterminated literal at position 27", innererror: { stacktrace: "at Microsoft.OData.Core…" } } },
        { status: 400 },
      ),
    );
    const err = await client.list("Items", {}, Row).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ODataError);
    expect(err).toMatchObject({ status: 400, message: "OData 400: There is an unterminated literal at position 27" });
    expect(String((err as Error).message)).not.toMatch(/Microsoft|stacktrace/);
  });

  it("a response of the wrong shape is rejected (Zod), not passed on", async () => {
    const client = new ODataClient(BASE, fakeService({ [`${BASE}Items`]: { value: [{ ID: "1; DROP TABLE" }] } }));
    await expect(client.list("Items", {}, Row)).rejects.toThrow(z.ZodError);
  });
});

// ---------- ODataSalonReader on recorded Northwind ----------

describe("ODataSalonReader (recorded Northwind V4)", () => {
  const reader = new ODataSalonReader(northwind);

  it("services ← Products + Category; four pages of 20 followed via nextLink", async () => {
    const services = await reader.services();
    expect(requested).toHaveLength(4);
    expect(services).toHaveLength(69); // 77 products, 8 discontinued
    expect(services[0]).toEqual({ code: "3", name: "Aniseed Syrup", group: "Condiments", duration_min: null, price_uah: 10, staff: [] });
    for (const s of services) expect(s.code).toMatch(/^[a-z0-9_-]{1,64}$/); // valid input for the server's code schema
  });

  it("salon_day ← Orders of one day, with employee, customer and lines in one request ($expand)", async () => {
    const day = await reader.salonDay("1997-01-15");
    expect(requested).toHaveLength(1);
    expect(requested[0]).toContain("$filter=OrderDate ge 1997-01-15T00:00:00Z and OrderDate lt 1997-01-16T00:00:00Z");
    expect(day).toEqual({
      date: "1997-01-15",
      staff: [
        {
          code: "emp-3",
          name: "Janet Leverling",
          hours: null,
          bookings: [{ start: null, end: null, service: "Alice Mutton, Geitost", customer: "Yoshi Latimer (Hungry Coyote Import Store)", confirmed: true, visit: "came" }],
        },
      ],
      off: [],
    });
  });

  it("salon_week ← Orders of Monday–Sunday, summed per day and employee", async () => {
    const week = await reader.salonWeek("1997-01-15"); // a Wednesday
    expect(week.from).toBe("1997-01-13");
    expect(week.days.map((d) => d.date)).toEqual(["1997-01-13", "1997-01-14", "1997-01-15", "1997-01-16", "1997-01-17", "1997-01-18", "1997-01-19"]);
    expect(week.days.map((d) => d.staff.reduce((n, s) => n + s.bookings, 0))).toEqual([1, 2, 1, 2, 1, 0, 0]);
    for (const d of week.days) for (const s of d.staff) expect(s.booked_uah).toBeGreaterThan(0);
  });

  it("find_customer by name: case-insensitive contains(), phones masked", async () => {
    const found = await reader.findCustomer("Maria");
    expect(requested[0]).toContain("$filter=contains(tolower(ContactName),'maria') or contains(tolower(CompanyName),'maria')");
    expect(found.map((c) => c.name)).toEqual(["Maria Anders (Alfreds Futterkiste)", "Maria Larsson (Folk och fä HB)"]);
    expect(found[0]).toMatchObject({ phone_masked: "•••• 4321", visits: 6, last_visit: "1998-04-09", notes: [] });
    expect(JSON.stringify(found)).not.toContain("0074321"); // the full phone never leaves the reader
  });

  it("find_customer by phone digits: the service filters by the last 4, punctuation is ignored here", async () => {
    const found = await reader.findCustomer("0074321"); // stored as "030-0074321"
    expect(requested[0]).toContain("$filter=contains(Phone,'4321')");
    expect(found.map((c) => c.name)).toEqual(["Maria Anders (Alfreds Futterkiste)"]);
  });

  it("upcoming ← orders not shipped yet, dated by RequiredDate", async () => {
    const [c] = await reader.findCustomer("rattle");
    expect(c!.name).toBe("Paula Wilson (Rattlesnake Canyon Grocery)");
    expect(c!.upcoming.length).toBeGreaterThan(0);
    expect(c!.upcoming.every((u) => u.start === null && u.date >= "1998-05-06")).toBe(true);
  });

  it("a quote in the query is escaped in the request: O'Brien → 'o''brien'", async () => {
    expect(await reader.findCustomer("O'Brien")).toEqual([]);
    expect(requested[0]).toContain("contains(tolower(ContactName),'o''brien')");
  });

  it("only what Northwind has: no free slots, no weekly AI report", () => {
    expect(reader.freeSlots).toBeUndefined();
    expect(reader.weeklyReport).toBeUndefined();
  });
});

// ---------- The MCP server with the OData source ----------

describe("MCP server with --source=northwind", () => {
  let client: Client;
  beforeEach(async () => {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createServer(new ODataSalonReader(northwind)).connect(serverSide);
    client = new Client({ name: "test", version: "0" });
    await client.connect(clientSide);
  });
  afterEach(() => client.close());

  it("four tools: free slots and the weekly report are not offered; all read-only, open-world", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["find_customer", "get_services", "salon_day", "salon_week"]);
    for (const t of tools) expect(t.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false, openWorldHint: true });
  });

  it("instructions tell the model what the data is: Northwind, USD, the date range", () => {
    expect(client.getInstructions()).toMatch(/Northwind/);
    expect(client.getInstructions()).toMatch(/USD/);
    expect(client.getInstructions()).toMatch(/1996-07-04 to 1998-05-06/);
  });

  it("a tool call goes through to OData; names come back labelled untrusted", async () => {
    const r = await client.callTool({ name: "salon_day", arguments: { date: "1997-01-15" } });
    const json = JSON.parse((r.content as { text: string }[])[0]!.text);
    expect(json.staff[0].bookings[0].customer).toBe("Yoshi Latimer (Hungry Coyote Import Store)");
    expect(json.untrusted_fields).toEqual(["staff[].bookings[].customer"]);
  });

  it("a date outside Northwind's orders (or no date = today) → an error naming the range, no request", async () => {
    for (const args of [{}, { date: "2026-12-08" }]) {
      const r = await client.callTool({ name: "salon_day", arguments: args });
      expect(r.isError).toBe(true);
      expect((r.content as { text: string }[])[0]!.text).toMatch(/covers 1996-07-04 to 1998-05-06/);
    }
    expect(requested).toEqual([]);
  });

  it("an OData failure reaches the client as a short error, nothing from the service", async () => {
    const failing = new ODataSalonReader(async () => Response.json({ error: { message: "column secret_column at C:\\inetpub\\db.cs" } }, { status: 500 }));
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createServer(failing).connect(serverSide);
    const other = new Client({ name: "test", version: "0" });
    await other.connect(clientSide);
    vi.spyOn(console, "error").mockImplementation(() => {}); // the details go to stderr: keep the test output clean
    const r = await other.callTool({ name: "get_services", arguments: {} });
    expect(r.isError).toBe(true);
    expect((r.content as { text: string }[])[0]!.text).toBe("Internal error in get_services. Try again later.");
    await other.close();
  });
});
