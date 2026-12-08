// SalonReader over the generated demo salon: no database, no network, no files.
// Free slots are computed from the same generated schedule as the calendar, so salon_day and get_free_slots
// never contradict each other.
import { DateTime } from "luxon";
import { SERVICES, STAFF, staffPrice } from "./demo/catalog.js";
import { customerHistory, customerName, customerNotes, customerPhone, generateDay, maskPhone, rng } from "./demo/generator.js";
import type { CustomerMatch, FreeSlot, SalonDayView, SalonReader, SalonWeekView, ServiceInfo, SourceProfile, WeeklyReportView } from "./reader.js";
import { SERVER_INSTRUCTIONS } from "./server.js";
import { systemClock, TIMEZONE, type Clock } from "./time.js";

const STEP_MIN = 30;
const LEAD_MIN = 60; // never offer a slot less than an hour from now
const SEARCH_DAYS_AROUND = 7;
const UPCOMING_DAYS = 14;
export const MAX_MATCHES = 5;

const byName = [...STAFF].sort((a, b) => a.name.localeCompare(b.name, "uk"));

export class DemoSalonReader implements SalonReader {
  constructor(private readonly now: Clock = systemClock) {}

  /**
   * The generator would happily invent a busy day in 1997 or 2040. Limit it to a year either side of today, so a
   * question about another period gets "no data" instead of a made-up calendar (and is not mixed up with another
   * source, such as Northwind's 1996–1998 orders).
   */
  readonly profile: SourceProfile = {
    instructions: SERVER_INSTRUCTIONS,
    openWorld: false,
    dates: () => {
      const today = this.now().startOf("day");
      return { from: today.minus({ years: 1 }).toISODate()!, to: today.plus({ years: 1 }).toISODate()! };
    },
  };

  private day(date: string): DateTime<true> {
    return DateTime.fromISO(date, { zone: TIMEZONE }).startOf("day") as DateTime<true>; // validated by Zod in server.ts
  }

  async services(): Promise<ServiceInfo[]> {
    return SERVICES.map((s) => ({
      code: s.code,
      name: s.name,
      group: s.group,
      duration_min: s.duration_min,
      price_uah: s.price_uah,
      staff: byName.filter((st) => st.services.includes(s.code)).map((st) => ({ code: st.code, name: st.name, price_uah: staffPrice(s.price_uah, st.markup_pct) })),
    }));
  }

  async freeSlots(serviceCode: string, fromDate: string, days: number, staffCode?: string): Promise<FreeSlot[] | null> {
    const service = SERVICES.find((s) => s.code === serviceCode);
    if (!service) return null;
    const staff = byName.filter((st) => st.services.includes(service.code) && (!staffCode || st.code === staffCode));
    const now = this.now();
    const earliest = now.plus({ minutes: LEAD_MIN });
    let day = this.day(fromDate);
    if (day < now.startOf("day")) day = now.startOf("day");

    const slots = new Map<string, FreeSlot>();
    for (let i = 0; i < days; i++, day = day.plus({ days: 1 })) {
      for (const st of staff) {
        const d = generateDay(st, day, now);
        if (!d.hours) continue;
        const time = (hhmm: string) => DateTime.fromISO(`${d.date}T${hhmm}`, { zone: TIMEZONE });
        const busy = d.bookings.map((b) => [time(b.start), time(b.end)] as const);
        const closes = time(d.hours.closes);
        for (let t = time(d.hours.opens); t.plus({ minutes: service.duration_min }) <= closes; t = t.plus({ minutes: STEP_MIN })) {
          const end = t.plus({ minutes: service.duration_min });
          if (t < earliest || busy.some(([s, e]) => t < e && end > s)) continue;
          const key = `${d.date} ${t.toFormat("HH:mm")}`;
          const slot = slots.get(key) ?? { date: d.date, start: t.toFormat("HH:mm"), staff: [] };
          slot.staff.push({ code: st.code, name: st.name });
          slots.set(key, slot);
        }
      }
    }
    return [...slots.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, s]) => s);
  }

  async salonDay(date: string): Promise<SalonDayView> {
    const day = this.day(date);
    const now = this.now();
    const view: SalonDayView = { date: day.toISODate()!, staff: [], off: [] };
    for (const st of byName) {
      const d = generateDay(st, day, now);
      if (!d.hours) {
        view.off.push({ name: st.name, note: null });
        continue;
      }
      view.staff.push({
        code: st.code,
        name: st.name,
        hours: d.hours,
        bookings: d.bookings.map((b) => ({ start: b.start, end: b.end, service: b.service.name, customer: customerName(b.customer), confirmed: b.confirmed, visit: b.visit })),
      });
    }
    return view;
  }

  async salonWeek(date: string): Promise<SalonWeekView> {
    const monday = this.day(date).startOf("week");
    const now = this.now();
    return {
      from: monday.toISODate()!,
      days: Array.from({ length: 7 }, (_, i) => {
        const day = monday.plus({ days: i });
        return {
          date: day.toISODate()!,
          staff: byName
            .map((st) => generateDay(st, day, now))
            .filter((d) => d.hours)
            .map((d) => ({
              name: d.staff.name,
              hours: `${d.hours!.opens}–${d.hours!.closes}`,
              bookings: d.bookings.length,
              booked_uah: d.bookings.reduce((sum, b) => sum + b.price_uah, 0),
            })),
        };
      }),
    };
  }

  async findCustomer(raw: string): Promise<CustomerMatch[]> {
    const digits = raw.replace(/\D/g, "");
    const byPhone = digits.length >= 4;
    const needle = raw.trim().toLocaleLowerCase("uk");
    const now = this.now();
    const today = now.startOf("day");

    // Nearest days first (today, +1, −1, +2, …): the customers you are most likely asking about
    const offsets = [0, ...Array.from({ length: SEARCH_DAYS_AROUND }, (_, k) => [k + 1, -(k + 1)]).flat()];
    const found: number[] = [];
    for (const i of offsets) {
      if (found.length >= MAX_MATCHES) break;
      for (const st of byName) {
        for (const b of generateDay(st, today.plus({ days: i }), now).bookings) {
          if (found.length >= MAX_MATCHES || found.includes(b.customer)) continue;
          const hit = byPhone ? customerPhone(b.customer).replace(/\D/g, "").includes(digits) : customerName(b.customer).toLocaleLowerCase("uk").includes(needle);
          if (hit) found.push(b.customer);
        }
      }
    }

    return found.map((id) => {
      const history = customerHistory(id, now);
      const upcoming: CustomerMatch["upcoming"] = [];
      const recent: { date: string; visit: "came" | "no_show" | null }[] = [];
      for (let i = -SEARCH_DAYS_AROUND; i <= UPCOMING_DAYS; i++) {
        const day = today.plus({ days: i });
        for (const st of byName) {
          for (const b of generateDay(st, day, now).bookings) {
            if (b.customer !== id) continue;
            const startsAt = DateTime.fromISO(`${day.toISODate()}T${b.start}`, { zone: TIMEZONE });
            if (startsAt > now) upcoming.push({ date: day.toISODate()!, start: b.start, service: b.service.name, staff: st.name });
            else recent.push({ date: day.toISODate()!, visit: b.visit });
          }
        }
      }
      const came = recent.filter((v) => v.visit !== "no_show");
      return {
        name: customerName(id),
        phone_masked: maskPhone(customerPhone(id)),
        visits: history.visits + came.length,
        no_shows: history.no_shows + recent.length - came.length,
        last_visit: came.at(-1)?.date ?? history.last_visit,
        upcoming: upcoming.slice(0, 5),
        notes: customerNotes(id, now),
      };
    });
  }

  async weeklyReport(weekOf?: string): Promise<WeeklyReportView> {
    const now = this.now();
    const monday = weekOf ? this.day(weekOf).startOf("week") : now.startOf("week").minus({ weeks: 1 });
    const r = rng(`report:${monday.toISODate()}`);
    let visits = 0;
    let noShow = 0;
    let all = 0;
    let revenue = 0;
    let byAi = 0;
    let afterHours = 0;
    let byAiRevenue = 0;
    let afterHoursRevenue = 0;
    for (let i = 0; i < 7; i++) {
      for (const st of byName) {
        for (const b of generateDay(st, monday.plus({ days: i }), now).bookings) {
          if (b.visit === null) continue; // only what already happened
          all++;
          revenue += b.price_uah;
          if (b.visit === "came") visits++;
          else noShow++;
          // Which bookings the AI administrator made, and how many of them outside opening hours: generated
          if (r() < 0.55) {
            byAi++;
            byAiRevenue += b.price_uah;
            if (r() < 0.35) {
              afterHours++;
              afterHoursRevenue += b.price_uah;
            }
          }
        }
      }
    }
    const dialogs = all ? Math.round(byAi * 1.6) : 0;
    return {
      from: monday.toISODate()!,
      to: monday.plus({ days: 6 }).toISODate()!,
      bookings_created_by_ai: byAi,
      bookings_after_hours: afterHours,
      booked_revenue_uah: byAiRevenue,
      after_hours_revenue_uah: afterHoursRevenue,
      crm_bookings: all - byAi,
      dialogs,
      dialogs_without_human: Math.round(dialogs * 0.85),
      median_reply_sec: all ? 4 + Math.floor(r() * 5) : null,
      visits,
      no_show: noShow,
      cancelled: Math.floor(all * 0.05),
      rating_avg: visits ? Math.round((4.6 + r() * 0.4) * 10) / 10 : null,
      new_customers: Math.round(all * 0.2),
      handoffs: dialogs - Math.round(dialogs * 0.85),
    };
  }
}
