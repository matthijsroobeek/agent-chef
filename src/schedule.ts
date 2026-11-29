import { DAYS, readSchedule, readState, writeState, type AdviceSlot, type Day } from "./store.ts";

export type LocalNow = { date: string; day: Day; time: string };

/** The wall-clock date, weekday and time in a timezone. */
export function localNow(timezone: string, at = new Date()): LocalNow {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    day: parts.weekday.toLowerCase().slice(0, 3) as Day,
    time: `${parts.hour}:${parts.minute}`,
  };
}

/** A human-readable stamp for prefixing messages, e.g. "Fri 2026-12-04 19:30". */
export function stamp(): string {
  const { timezone } = readSchedule();
  const now = localNow(timezone);
  return `${now.day[0].toUpperCase()}${now.day.slice(1)} ${now.date} ${now.time}`;
}

/** The calendar dates of the dinners a slot covers, counting forward from the send date. */
export function coveredDates(slot: AdviceSlot, sendDate: string): { day: Day; date: string }[] {
  const start = new Date(`${sendDate}T12:00:00Z`);
  // Use the real weekday of the send date, so a manual `!plan` on another day still gets the right dates.
  const sendIndex = (start.getUTCDay() + 6) % 7;
  return slot.covers
    .map((day) => {
      const ahead = (DAYS.indexOf(day) - sendIndex + 7) % 7 || 7;
      const date = new Date(start.getTime() + ahead * 86_400_000).toISOString().slice(0, 10);
      return { day, date };
    })
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function advicePrompt(slot: AdviceSlot, sendDate: string): string {
  const dinners = coveredDates(slot, sendDate)
    .map((d) => `${d.day} ${d.date}`)
    .join(", ");
  return `[${stamp()}] Scheduler: it is time for the "${slot.id}" meal advice. Plan the dinners for: ${dinners}. Post the advice for the family now; they will order the groceries at Picnic after reading it.`;
}

/**
 * Returns the slots that are due: scheduled for today, at or before now, and
 * not yet sent today. Because it compares against "at or before", a Mac that
 * was asleep at the scheduled minute still sends the advice when it wakes up
 * later the same day. Due slots are marked as sent before they are returned.
 */
export function takeDueSlots(): { slot: AdviceSlot; date: string }[] {
  const schedule = readSchedule();
  const now = localNow(schedule.timezone);
  const state = readState();
  const due = schedule.advice.filter(
    (slot) => slot.day === now.day && now.time >= slot.time && state.lastFired[slot.id] !== now.date,
  );
  if (due.length) {
    for (const slot of due) state.lastFired[slot.id] = now.date;
    writeState(state);
  }
  return due.map((slot) => ({ slot, date: now.date }));
}
