/**
 * Dry run without Discord: prints the advice for one slot to the terminal.
 * Usage: npm run plan -- [slot-id]
 */
import "./config.ts";
import { ask, describeError } from "./agent.ts";
import { advicePrompt, localNow } from "./schedule.ts";
import { readSchedule } from "./store.ts";

const schedule = readSchedule();
const slot = schedule.advice.find((s) => s.id === process.argv[2]) ?? schedule.advice[0];
if (!slot) throw new Error("No advice slots in data/schedule.json.");

try {
  console.log(await ask("cli", advicePrompt(slot, localNow(schedule.timezone).date)));
} catch (error) {
  console.error(describeError(error));
  process.exitCode = 1;
}
