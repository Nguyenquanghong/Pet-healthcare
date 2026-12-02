// Branch opening hours are free text. Only the daily "HH:MM - HH:MM" form (the one the branch form suggests) is
// understood; anything else gives null so the UI never claims "open" or "closed" it cannot support.
const DAILY_HOURS = /^(\d{1,2}):(\d{2})\s*[-–—]\s*(\d{1,2}):(\d{2})$/;

const toMinutes = (hour: string, minute: string): number | null => {
  const h = Number(hour), m = Number(minute);
  return m < 60 && h <= 24 && (h < 24 || m === 0) ? h * 60 + m : null;
};

export type OpeningStatus = "open" | "closed";

export function openingStatus(openingHours: string | null | undefined, instant = Date.now()): OpeningStatus | null {
  const match = DAILY_HOURS.exec(openingHours?.trim() ?? "");
  if (!match) return null;
  const start = toMinutes(match[1], match[2]), end = toMinutes(match[3], match[4]);
  if (start === null || end === null || start === end) return null;
  // Clinic time is Asia/Ho_Chi_Minh (UTC+7, no daylight saving), whatever the device clock says.
  const clock = new Date(instant + 7 * 3_600_000);
  const now = clock.getUTCHours() * 60 + clock.getUTCMinutes();
  // end < start means the hours run past midnight.
  const open = start < end ? now >= start && now < end : now >= start || now < end;
  return open ? "open" : "closed";
}
