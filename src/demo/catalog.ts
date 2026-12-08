// The demo salon: a fictional beauty salon in Kyiv. Services, staff and opening hours are static data.
// Bookings and customers are generated from them (generator.ts).

export interface Hours {
  opens: string; // "HH:mm"
  closes: string;
}

export interface Service {
  code: string;
  name: string;
  /** Variants of one service share a group (e.g. manicure with or without gel polish). */
  group: string | null;
  duration_min: number;
  price_uah: number;
}

export interface StaffMember {
  code: string;
  name: string;
  /** ISO weekdays: 1 = Monday … 7 = Sunday. */
  work_days: number[];
  /** Own hours inside the salon's hours; null = the salon's hours. */
  hours: Hours | null;
  /** Senior staff charge more: base price × (1 + markup), rounded to 10 UAH. */
  markup_pct: number | null;
  services: string[];
}

export const SALON_NAME = "GetAdminly Demo Salon";

/** Opening hours by ISO weekday; missing = closed. */
export const SALON_HOURS: Record<number, Hours> = {
  1: { opens: "10:00", closes: "20:00" },
  2: { opens: "10:00", closes: "20:00" },
  3: { opens: "10:00", closes: "20:00" },
  4: { opens: "10:00", closes: "20:00" },
  5: { opens: "10:00", closes: "20:00" },
  6: { opens: "10:00", closes: "17:00" },
};

export const SERVICES: Service[] = [
  { code: "mani", name: "Манікюр без покриття", group: "Манікюр", duration_min: 60, price_uah: 500 },
  { code: "mani-gel", name: "Манікюр з гель-лаком", group: "Манікюр", duration_min: 90, price_uah: 750 },
  { code: "pedi", name: "Педикюр", group: null, duration_min: 90, price_uah: 800 },
  { code: "brows", name: "Корекція брів", group: null, duration_min: 30, price_uah: 350 },
  { code: "haircut-women", name: "Жіноча стрижка", group: null, duration_min: 60, price_uah: 700 },
  { code: "haircut-men", name: "Чоловіча стрижка", group: null, duration_min: 45, price_uah: 450 },
  { code: "coloring", name: "Фарбування", group: null, duration_min: 120, price_uah: 1600 },
];

export const STAFF: StaffMember[] = [
  { code: "olena", name: "Олена", work_days: [1, 2, 3, 4, 5], hours: null, markup_pct: null, services: ["mani", "mani-gel", "pedi"] },
  { code: "iryna", name: "Ірина", work_days: [2, 4, 6], hours: { opens: "12:00", closes: "20:00" }, markup_pct: 20, services: ["mani", "mani-gel", "brows"] },
  { code: "maria", name: "Марія", work_days: [1, 2, 3, 5, 6], hours: null, markup_pct: null, services: ["haircut-women", "coloring", "brows"] },
  { code: "andrii", name: "Андрій", work_days: [3, 4, 5, 6], hours: { opens: "11:00", closes: "20:00" }, markup_pct: null, services: ["haircut-men"] },
];

export function staffPrice(base: number, markupPct: number | null): number {
  return markupPct ? Math.round((base * (100 + markupPct)) / 1000) * 10 : base;
}
