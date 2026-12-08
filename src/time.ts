import { DateTime } from "luxon";

/** The demo salon is in Kyiv: every date and time in this server is Europe/Kyiv. */
export const TIMEZONE = "Europe/Kyiv";

export type Clock = () => DateTime<true>;

export const systemClock: Clock = () => DateTime.now().setZone(TIMEZONE) as DateTime<true>;
