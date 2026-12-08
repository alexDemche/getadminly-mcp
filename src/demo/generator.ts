// Deterministic demo data: the same date and staff member always produce the same bookings, so the calendar
// does not "jump" between calls and tests are reproducible. Nothing here is a real person:
// phone numbers use the operator code 00, which does not exist in Ukraine.
import { DateTime } from "luxon";
import { TIMEZONE } from "../time.js";
import { SALON_HOURS, SERVICES, STAFF, staffPrice, type Hours, type Service, type StaffMember } from "./catalog.js";

const FIRST_NAMES = ["Оксана", "Марина", "Катерина", "Юлія", "Анна", "Вікторія", "Ольга", "Дарина", "Софія", "Аліна", "Андрій", "Максим", "Дмитро", "Олег", "Артем", "Богдан"];
const INITIALS = [..."АБВГДКЛМНПРСТШ"];
const NOTES = [
  ["Алергія", "Алергія на гель-лак однієї марки: перед покриттям уточнити, яким працюємо."],
  ["Побажання", "Любить каву без цукру. Не любить довгих розмов під час процедури."],
  ["Дорога", "Добирається з іншого району: краще не записувати впритул до закриття."],
  ["Колір", "Завжди нюдові відтінки, на свята — червоний."],
] as const;

/** mulberry32 seeded with FNV-1a: tiny, fast, deterministic. */
export function rng(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;

export interface GeneratedBooking {
  start: string; // "HH:mm"
  end: string;
  service: Service;
  price_uah: number;
  /** 1000–9999: the customer's identity (name and phone are derived from it). */
  customer: number;
  confirmed: boolean;
  visit: "came" | "no_show" | null;
}

export interface GeneratedDay {
  date: string; // YYYY-MM-DD
  staff: StaffMember;
  hours: Hours | null;
  bookings: GeneratedBooking[];
}

export const customerName = (id: number): string => {
  const r = rng(`name:${id}`);
  return `${pick(r, FIRST_NAMES)} ${pick(r, INITIALS)}.`;
};

/** Full generated phone. Used only to match search digits: tools return maskPhone() of it. */
export const customerPhone = (id: number): string => {
  const mid = String((id * 7919) % 1000).padStart(3, "0");
  const s = String(id);
  return `+380 00 ${mid} ${s.slice(0, 2)} ${s.slice(2)}`;
};

export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 4 ? `•••• ${digits.slice(-4)}` : "••••";
}

/** Staff member's working hours on a day: salon hours ∩ their days and hours. null = day off. */
export function staffHours(staff: StaffMember, day: DateTime): Hours | null {
  const salon = SALON_HOURS[day.weekday];
  if (!salon || !staff.work_days.includes(day.weekday)) return null;
  const opens = staff.hours && staff.hours.opens > salon.opens ? staff.hours.opens : salon.opens;
  const closes = staff.hours && staff.hours.closes < salon.closes ? staff.hours.closes : salon.closes;
  return opens < closes ? { opens, closes } : null;
}

const at = (day: DateTime, hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return day.set({ hour: h, minute: m, second: 0, millisecond: 0 });
};

/** One staff member's generated day. */
export function generateDay(staff: StaffMember, dayIn: DateTime, now: DateTime): GeneratedDay {
  const day = dayIn.setZone(TIMEZONE).startOf("day");
  const date = day.toISODate()!;
  const hours = staffHours(staff, day);
  const services = SERVICES.filter((s) => staff.services.includes(s.code));
  if (!hours || !services.length) return { date, staff, hours, bookings: [] };

  const r = rng(`${date}:${staff.code}`);
  const closes = at(day, hours.closes);
  const bookings: GeneratedBooking[] = [];
  let t = at(day, hours.opens).plus({ minutes: Math.floor(r() * 3) * 30 });
  while (bookings.length < 7) {
    const service = pick(r, services);
    const end = t.plus({ minutes: service.duration_min });
    if (end > closes) break;
    // Every booking draws the same amount of random numbers regardless of "now": otherwise, once a booking
    // moves into the past, every later booking of the day would change.
    const customer = 1000 + Math.floor(r() * 9000);
    const confirmRoll = r();
    const visitRoll = r();
    bookings.push({
      start: t.toFormat("HH:mm"),
      end: end.toFormat("HH:mm"),
      service,
      price_uah: staffPrice(service.price_uah, staff.markup_pct),
      customer,
      confirmed: day <= now.plus({ days: 1 }).startOf("day") && confirmRoll < 0.8,
      visit: end <= now ? (visitRoll < 0.9 ? "came" : "no_show") : null,
    });
    t = end.plus({ minutes: pick(r, [0, 0, 30, 60, 90]) });
  }
  return { date, staff, hours, bookings };
}

export interface CustomerHistory {
  visits: number;
  no_shows: number;
  last_visit: string | null;
}

/** Earlier visits of a customer, generated from their id (older than the visible calendar). */
export function customerHistory(id: number, now: DateTime): CustomerHistory {
  const r = rng(`customer:${id}`);
  const count = 1 + Math.floor(r() * 8);
  let day = now.startOf("day");
  let visits = 0;
  let noShows = 0;
  let last: string | null = null;
  for (let i = 0; i < count; i++) {
    day = day.minus({ days: 14 + Math.floor(r() * 28) });
    // The oldest visit always "came": a customer with one no-show would have 0 visits
    const noShow = r() < 0.08 && i < count - 1;
    if (noShow) noShows++;
    else visits++;
    last ??= day.toISODate();
  }
  return { visits, no_shows: noShows, last_visit: last };
}

export function customerNotes(id: number, now: DateTime): { date: string; title: string; text: string }[] {
  const count = id % 3; // 0, 1 or 2 notes
  return Array.from({ length: count }, (_, i) => {
    const [title, text] = NOTES[(id + i) % NOTES.length]!;
    return { date: now.minus({ days: 20 + ((id * (i + 3)) % 90) }).toISODate()!, title, text };
  }).sort((a, b) => b.date.localeCompare(a.date));
}

export { STAFF };
