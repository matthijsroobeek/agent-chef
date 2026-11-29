import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./config.ts";

const file = (name: string) => path.join(DATA_DIR, name);

function readJson<T>(name: string, fallback: T): T {
  if (!existsSync(file(name))) return fallback;
  return JSON.parse(readFileSync(file(name), "utf8")) as T;
}

/** Writes via a temp file so a crash never leaves a half-written file. */
function writeText(name: string, text: string, mode?: number) {
  mkdirSync(DATA_DIR, { recursive: true });
  const tmp = file(`${name}.tmp`);
  writeFileSync(tmp, text, mode === undefined ? {} : { mode });
  renameSync(tmp, file(name));
}

const writeJson = (name: string, value: unknown, mode?: number) =>
  writeText(name, JSON.stringify(value, null, 2) + "\n", mode);

// --- Preferences (free-form markdown) ---

export const readPreferences = () =>
  existsSync(file("preferences.md")) ? readFileSync(file("preferences.md"), "utf8") : "";

export const writePreferences = (markdown: string) => writeText("preferences.md", markdown);

// --- Advice schedule ---

export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Day = (typeof DAYS)[number];

export type AdviceSlot = {
  /** Stable name, e.g. "friday". */
  id: string;
  /** Day the advice is sent. */
  day: Day;
  /** Local time, "HH:MM" (24h). */
  time: string;
  /** The dinners this advice plans, as days following the send day. */
  covers: Day[];
};

export type Schedule = { timezone: string; advice: AdviceSlot[] };

export function validateSchedule(input: unknown): Schedule {
  const s = input as Schedule;
  if (!s || typeof s.timezone !== "string" || !Array.isArray(s.advice)) {
    throw new Error("Schedule needs a timezone and an advice list.");
  }
  try {
    new Intl.DateTimeFormat("en", { timeZone: s.timezone });
  } catch {
    throw new Error(`Unknown timezone "${s.timezone}".`);
  }
  const ids = new Set<string>();
  const isDay = (d: unknown): d is Day => DAYS.includes(d as Day);
  for (const slot of s.advice) {
    if (!slot.id || ids.has(slot.id)) throw new Error("Each advice slot needs a unique id.");
    ids.add(slot.id);
    if (!isDay(slot.day)) throw new Error(`Slot ${slot.id}: day must be one of ${DAYS.join(", ")}.`);
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(slot.time)) {
      throw new Error(`Slot ${slot.id}: time must be HH:MM in 24h format.`);
    }
    if (!Array.isArray(slot.covers) || !slot.covers.length || !slot.covers.every(isDay)) {
      throw new Error(`Slot ${slot.id}: covers must list at least one day.`);
    }
  }
  return {
    timezone: s.timezone,
    advice: s.advice.map(({ id, day, time, covers }) => ({ id, day, time, covers })),
  };
}

export const readSchedule = (): Schedule =>
  validateSchedule(readJson("schedule.json", { timezone: "Europe/Amsterdam", advice: [] }));

export const writeSchedule = (schedule: Schedule) => writeJson("schedule.json", schedule);

// --- Meal history (for variety) ---

export type PlannedMeal = {
  /** Dinner date, YYYY-MM-DD. */
  date: string;
  name: string;
  /** Picnic recipe id, or null for a non-Picnic meal. */
  recipeId: string | null;
  note: string | null;
};

export const readHistory = (): PlannedMeal[] => readJson<PlannedMeal[]>("history.json", []);

/** Adds meals, replacing any existing plan for the same date. Keeps the last ~6 months. */
export function recordMeals(meals: PlannedMeal[]) {
  const byDate = new Map(readHistory().map((m) => [m.date, m]));
  for (const meal of meals) byDate.set(meal.date, meal);
  const sorted = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  writeJson("history.json", sorted.slice(-180));
}

// --- Runtime state ---

type State = { lastFired: Record<string, string> };

export const readState = (): State => readJson<State>("state.json", { lastFired: {} });
export const writeState = (state: State) => writeJson("state.json", state);

// --- Picnic session ---

export const readPicnicAuthKey = (): string | null =>
  readJson<{ authKey?: string }>("picnic-auth.json", {}).authKey ?? null;

export const writePicnicAuthKey = (authKey: string) =>
  writeJson("picnic-auth.json", { authKey, savedAt: new Date().toISOString() }, 0o600);
