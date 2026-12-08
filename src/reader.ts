// What the MCP tools can READ about a salon. The tools (server.ts) depend only on this interface,
// so the data source is swappable: DemoSalonReader (generated data) here; a database or an HTTP API in a real
// deployment; a fake in tests (including one that returns a malicious note for the prompt-injection tests).
//
// Field names are English (a contract for LLM clients); values are what the salon uses (Ukrainian).

export interface ServiceInfo {
  code: string;
  name: string;
  group: string | null;
  duration_min: number;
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
  start: string;
  end: string;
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
  upcoming: { date: string; start: string; service: string; staff: string }[];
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

export interface SalonReader {
  services(): Promise<ServiceInfo[]>;
  /** null = no such service. */
  freeSlots(serviceCode: string, fromDate: string, days: number, staffCode?: string): Promise<FreeSlot[] | null>;
  salonDay(date: string): Promise<SalonDayView>;
  salonWeek(date: string): Promise<SalonWeekView>;
  /** query: at least 3 letters of the name or 4 digits of the phone (validated in server.ts). */
  findCustomer(query: string): Promise<CustomerMatch[]>;
  /** The Monday–Sunday week containing weekOf; without it, the last full week. */
  weeklyReport(weekOf?: string): Promise<WeeklyReportView>;
}
