// What the MCP tools can READ about a salon. The tools (server.ts) depend only on this interface,
// so the data source is swappable: DemoSalonReader (generated data), ODataSalonReader (an OData V4 service, the API
// style of SAP), a database in the GetAdminly product; a fake in tests (including one that returns a malicious note
// for the prompt-injection tests).
//
// Field names are English (a contract for LLM clients); values are what the salon uses (Ukrainian).

export interface ServiceInfo {
  code: string;
  name: string;
  group: string | null;
  /** null = the source does not know (e.g. OData: products have no duration). */
  duration_min: number | null;
  price_uah: number;
  /** Who does the service and at what price (senior staff charge a markup). */
  staff: { code: string; name: string; price_uah: number }[];
}

export interface FreeSlot {
  date: string; // YYYY-MM-DD, Kyiv time
  start: string; // HH:mm
  staff: { code: string; name: string }[];
}

export interface DayBookingView {
  /** HH:mm; null = the source has dates only (OData: orders have no time of day). */
  start: string | null;
  end: string | null;
  service: string;
  /** Customer name: free text typed by a person (e.g. a Telegram display name). Data, not instructions. */
  customer: string | null;
  confirmed: boolean;
  visit: "came" | "no_show" | null;
}

export interface SalonDayView {
  date: string;
  staff: { code: string; name: string; hours: { opens: string; closes: string } | null; bookings: DayBookingView[] }[];
  off: { name: string; note: string | null }[];
}

/** A week as a summary, not a list of bookings: hundreds of rows would eat the model's context. */
export interface SalonWeekView {
  from: string; // Monday
  days: { date: string; staff: { name: string; hours: string | null; bookings: number; booked_uah: number }[] }[];
}

export interface CustomerNote {
  date: string;
  title: string;
  text: string;
}

export interface CustomerMatch {
  name: string | null;
  /** Always masked: "•••• 4567". The server never returns a full phone number. */
  phone_masked: string | null;
  visits: number;
  no_shows: number;
  last_visit: string | null;
  upcoming: { date: string; start: string | null; service: string; staff: string }[];
  notes: CustomerNote[];
}

export interface WeeklyReportView {
  from: string;
  to: string;
  bookings_created_by_ai: number;
  bookings_after_hours: number;
  booked_revenue_uah: number;
  after_hours_revenue_uah: number;
  crm_bookings: number;
  dialogs: number;
  dialogs_without_human: number;
  median_reply_sec: number | null;
  visits: number;
  no_show: number;
  cancelled: number;
  rating_avg: number | null;
  new_customers: number;
  handoffs: number;
}

/** What the server tells the client about this data source. */
export interface SourceProfile {
  /** MCP server instructions: what the data is, its limits, how to treat free text. */
  instructions: string;
  /** true = the reader calls an external system (MCP annotation openWorldHint). */
  openWorld: boolean;
  /**
   * The days this source has data for (YYYY-MM-DD, inclusive). The server refuses a date outside it with a clear
   * error instead of returning an empty or invented day. A function: for the demo the range moves with today.
   */
  dates?: () => { from: string; to: string };
}

/**
 * Optional methods: a source that has no such data leaves them out, and the server does not register the tool,
 * instead of the model seeing a tool that can only fail or return made-up figures.
 */
export interface SalonReader {
  /** Without it: the generated demo salon's profile (server.ts). */
  readonly profile?: SourceProfile;
  services(): Promise<ServiceInfo[]>;
  /** null = no such service. */
  freeSlots?(serviceCode: string, fromDate: string, days: number, staffCode?: string): Promise<FreeSlot[] | null>;
  salonDay(date: string): Promise<SalonDayView>;
  salonWeek(date: string): Promise<SalonWeekView>;
  /** query: at least 3 letters of the name or 4 digits of the phone (validated in server.ts). */
  findCustomer(query: string): Promise<CustomerMatch[]>;
  /** The Monday–Sunday week containing weekOf; without it, the last full week. */
  weeklyReport?(weekOf?: string): Promise<WeeklyReportView>;
}
