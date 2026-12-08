// The generated demo salon: deterministic, internally consistent, and never exposing a full phone number.
import { describe, expect, it } from "vitest";
import { DateTime } from "luxon";
import { DemoSalonReader, MAX_MATCHES } from "../src/demo-reader.js";
import { TIMEZONE } from "../src/time.js";

// A fixed Monday 08:00 in Kyiv: tests do not depend on the day they run
const NOW = DateTime.fromISO("2026-12-14T08:00", { zone: TIMEZONE }) as DateTime<true>;
const MONDAY = NOW.toISODate()!;
const reader = new DemoSalonReader(() => NOW);
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

describe("catalogue", () => {
  it("services with each staff member's price (senior markup 20 %, rounded to 10 UAH)", async () => {
    const services = await reader.services();
    const gel = services.find((s) => s.code === "mani-gel")!;
    expect(gel).toMatchObject({ group: "Манікюр", duration_min: 90, price_uah: 750 });
    expect(gel.staff).toEqual([
      { code: "iryna", name: "Ірина", price_uah: 900 },
      { code: "olena", name: "Олена", price_uah: 750 },
    ]);
  });
});

describe("calendar", () => {
  it("is deterministic: the same day twice gives the same bookings", async () => {
    expect(await reader.salonDay(MONDAY)).toEqual(await new DemoSalonReader(() => NOW).salonDay(MONDAY));
  });

  it("bookings stay inside each staff member's hours and never overlap", async () => {
    const day = await reader.salonDay(MONDAY);
    expect(day.staff.length).toBeGreaterThan(0);
    for (const s of day.staff) {
      let lastEnd = 0;
      for (const b of s.bookings) {
        expect(minutes(b.start)).toBeGreaterThanOrEqual(Math.max(lastEnd, minutes(s.hours!.opens)));
        expect(minutes(b.end)).toBeLessThanOrEqual(minutes(s.hours!.closes));
        lastEnd = minutes(b.end);
      }
    }
  });

  it("who is off: Iryna and Andrii do not work on Mondays; Sunday the salon is closed", async () => {
    expect((await reader.salonDay(MONDAY)).off.map((o) => o.name).sort((a, b) => a.localeCompare(b, "uk"))).toEqual(["Андрій", "Ірина"]);
    const week = await reader.salonWeek(MONDAY);
    expect(week.days).toHaveLength(7);
    expect(week.days[6]!.staff).toEqual([]);
  });

  it("the week summary matches the day calendar", async () => {
    const day = await reader.salonDay(MONDAY);
    const week = await reader.salonWeek(MONDAY);
    for (const s of day.staff) expect(week.days[0]!.staff.find((w) => w.name === s.name)!.bookings).toBe(s.bookings.length);
  });

  it("no phone numbers in the calendar at all", async () => {
    expect(JSON.stringify(await reader.salonDay(MONDAY))).not.toMatch(/\+380|\d{2} \d{2}$/);
  });
});

describe("free slots", () => {
  it("never overlap the calendar's bookings for the same staff member", async () => {
    const day = await reader.salonDay(MONDAY);
    const slots = (await reader.freeSlots("mani-gel", MONDAY, 1))!;
    expect(slots.length).toBeGreaterThan(0);
    for (const slot of slots) {
      for (const { code } of slot.staff) {
        const bookings = day.staff.find((s) => s.code === code)!.bookings;
        for (const b of bookings) expect(minutes(slot.start) < minutes(b.end) && minutes(slot.start) + 90 > minutes(b.start)).toBe(false);
      }
    }
  });

  it("not earlier than an hour from now, only for the requested staff member", async () => {
    const at10 = new DemoSalonReader(() => NOW.set({ hour: 10 }) as DateTime<true>);
    const slots = (await at10.freeSlots("mani", MONDAY, 1, "olena"))!;
    expect(slots.every((s) => s.start >= "11:00" && s.staff.length === 1 && s.staff[0]!.code === "olena")).toBe(true);
    expect(await reader.freeSlots("botox", MONDAY, 1)).toBeNull();
  });
});

describe("customers", () => {
  it("search by name: at most 5 matches, phones always masked", async () => {
    const name = (await reader.salonDay(MONDAY)).staff[0]!.bookings[0]!.customer!;
    const found = await reader.findCustomer(name.slice(0, 4));
    expect(found.length).toBeGreaterThan(0);
    expect(found.length).toBeLessThanOrEqual(MAX_MATCHES);
    for (const c of found) expect(c.phone_masked).toMatch(/^•••• \d{4}$/);
    expect(JSON.stringify(found)).not.toMatch(/\+380/);
  });

  it("search by the last 4 digits finds the same customer", async () => {
    const [first] = await reader.findCustomer("Окс");
    const digits = first!.phone_masked!.slice(-4);
    const again = await reader.findCustomer(digits);
    expect(again.map((c) => c.phone_masked)).toContain(first!.phone_masked);
  });

  it("a customer's upcoming bookings are in the future and appear in the calendar", async () => {
    // Today's first booking: its customer is found first (nearest days are searched first)
    const first = (await reader.salonDay(MONDAY)).staff[0]!.bookings[0]!;
    const found = await reader.findCustomer(first.customer!);
    const match = found.find((c) => c.upcoming.some((u) => u.date === MONDAY && u.start === first.start))!;
    expect(match).toBeDefined();
    for (const u of match.upcoming) {
      expect(`${u.date} ${u.start}` > NOW.toFormat("yyyy-MM-dd HH:mm")).toBe(true);
      const day = await reader.salonDay(u.date);
      expect(day.staff.find((s) => s.name === u.staff)!.bookings.some((b) => b.start === u.start && b.customer === match.name)).toBe(true);
    }
  });
});

describe("weekly report", () => {
  it("last full week by default; only aggregates", async () => {
    const r = await reader.weeklyReport();
    expect(r).toMatchObject({ from: "2026-12-07", to: "2026-12-13" });
    expect(r.visits).toBeGreaterThan(0);
    expect(r.bookings_after_hours).toBeLessThanOrEqual(r.bookings_created_by_ai);
    expect(r.dialogs_without_human + r.handoffs).toBe(r.dialogs);
    expect(Object.values(r).every((v) => v === null || typeof v === "number" || /^\d{4}-\d{2}-\d{2}$/.test(String(v)))).toBe(true);
  });

  it("a future week has nothing yet", async () => {
    expect(await reader.weeklyReport("2026-12-28")).toMatchObject({ visits: 0, bookings_created_by_ai: 0, rating_avg: null });
  });
});
