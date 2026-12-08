// A minimal, read-only OData V4 client: just what the readers need.
//
// OData is a REST convention for data APIs (OASIS standard; SAP Gateway, SAP CAP/RAP, Microsoft Dynamics use it).
// Instead of one endpoint per screen, the service exposes entity sets (Products, Orders, …) and the client shapes
// the result with query options in the URL:
//   $filter   rows to return             OrderDate ge 1997-01-15T00:00:00Z and contains(Phone,'4321')
//   $select   columns to return          OrderID,OrderDate
//   $expand   related entities, joined   Employee($select=FirstName),Order_Details($expand=Product)
//   $orderby  sort                       ProductName
//   $top      at most N rows
// The response is JSON: { "value": [rows…], "@odata.nextLink": "<next page>" }. The server decides the page size
// (server-driven paging, e.g. 20 customers), so a client follows nextLink until there is none.
// The schema of every entity set is published at <service>/$metadata (an XML document, EDMX).
import { z } from "zod";

export type Fetch = typeof fetch;

export interface ODataQuery {
  filter?: string;
  select?: string[];
  expand?: string;
  orderby?: string;
  top?: number;
}

export interface ODataClientOptions {
  timeoutMs?: number;
  /** A safety cap: more pages than this is a bug in the query (or a hostile service), not data to read. */
  maxPages?: number;
}

/** A non-2xx response. message is for logs (stderr): the MCP client only ever sees "Internal error in <tool>". */
export class ODataError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(`OData ${status}: ${message}`);
    this.name = "ODataError";
  }
}

/**
 * A string literal for $filter: 'O''Brien'. A quote is escaped by doubling it.
 * Without this, input such as  x') or true or contains(Phone,'  rewrites the filter: OData injection,
 * the same mistake as building SQL by string concatenation.
 */
export function odataString(s: string): string {
  return `'${s.replaceAll("'", "''")}'`;
}

/** A DateTimeOffset literal for $filter (no quotes in V4): 1997-01-15T00:00:00Z. */
export function odataDateTime(isoDate: string): string {
  return `${isoDate}T00:00:00Z`;
}

const errorBody = z.object({ error: z.object({ message: z.string() }) });

export class ODataClient {
  private readonly base: URL;
  private readonly timeoutMs: number;
  private readonly maxPages: number;

  constructor(
    serviceUrl: string,
    private readonly fetchImpl: Fetch = fetch,
    options: ODataClientOptions = {},
  ) {
    // A trailing slash matters: nextLink is relative ("Customers?$skiptoken='ERNSH'") and resolves against it
    this.base = new URL(serviceUrl.endsWith("/") ? serviceUrl : `${serviceUrl}/`);
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.maxPages = options.maxPages ?? 10;
  }

  /** The URL for an entity set and query: what you would paste into a browser to try it. */
  url(entitySet: string, query: ODataQuery = {}): string {
    const params: string[] = [];
    // encodeURIComponent, not URLSearchParams: the latter writes spaces as "+", which not every OData server reads
    const add = (name: string, value: string | undefined) => value !== undefined && params.push(`$${name}=${encodeURIComponent(value)}`);
    add("filter", query.filter);
    add("select", query.select?.join(","));
    add("expand", query.expand);
    add("orderby", query.orderby);
    add("top", query.top?.toString());
    return new URL(`${entitySet}${params.length ? `?${params.join("&")}` : ""}`, this.base).href;
  }

  /** All rows of a query, every page, each row validated with the given Zod schema. */
  async list<Row extends z.ZodType>(entitySet: string, query: ODataQuery, row: Row): Promise<z.output<Row>[]> {
    const page = z.object({ value: z.array(row), "@odata.nextLink": z.string().optional() });
    const rows: z.output<Row>[] = [];
    let next: string | undefined = this.url(entitySet, query);
    for (let n = 0; next; n++) {
      if (n === this.maxPages) throw new ODataError(0, `more than ${this.maxPages} pages for ${entitySet}`);
      // Validated, not trusted: a changed or hostile service fails loudly here instead of feeding garbage to the model
      const body = page.parse(await this.get(next));
      rows.push(...body.value);
      next = body["@odata.nextLink"] && this.sameService(body["@odata.nextLink"]);
    }
    return rows;
  }

  /**
   * nextLink comes from the server's response. Follow it only inside this service: otherwise a compromised service
   * could point the reader at http://169.254.169.254/ or an internal host (SSRF, server-side request forgery).
   */
  private sameService(link: string): string {
    const url = new URL(link, this.base);
    if (url.origin !== this.base.origin || !url.pathname.startsWith(this.base.pathname)) {
      throw new ODataError(0, `nextLink outside the service: ${url.origin}${url.pathname}`);
    }
    return url.href;
  }

  private async get(url: string): Promise<unknown> {
    const res = await this.fetchImpl(url, {
      headers: { Accept: "application/json", "OData-MaxVersion": "4.0" },
      signal: AbortSignal.timeout(this.timeoutMs),
      redirect: "error", // a redirect is another way off the service
    });
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      // Only the top-level message: the service's "innererror" can carry a .NET stack trace
      const message = errorBody.safeParse(body).data?.error.message ?? res.statusText;
      throw new ODataError(res.status, message.slice(0, 300));
    }
    return body;
  }
}
