import Anthropic from "@anthropic-ai/sdk";
import { MODEL } from "./config.ts";
import { readHistory, readPreferences, readSchedule } from "./store.ts";
import { runTool, toolDefinitions } from "./tools.ts";

const client = new Anthropic();

/** A conversation is forgotten after this much silence; lasting facts live in the data files. */
const SESSION_IDLE_MS = 6 * 60 * 60 * 1000;
const MAX_STEPS = 30;

type Session = {
  system: string;
  messages: Anthropic.Beta.BetaMessageParam[];
  lastActive: number;
  /** Serialises turns, so two messages never interleave in one conversation. */
  queue: Promise<unknown>;
};

const sessions = new Map<string, Session>();

function buildSystemPrompt(): string {
  const recent = readHistory().slice(-28);
  return `You are Chef, the meal-planning assistant of a Dutch family. You talk with the parents in their private Discord channel. They are getting busier with work and school runs, and they want dinner to stop being a daily puzzle: you plan the dinners, they order the groceries at Picnic (an online supermarket) and cook.

## What you do
- Twice a week you receive an automatic request to send meal advice for the coming days. Each message from the family is prefixed with the current date and time and the sender's name; automatic requests are marked as coming from the scheduler.
- In between, the parents chat with you: swap a meal, ask for ideas, tell you about a change in their week, or adjust their preferences or the advice schedule.

## How to plan
The family's preferences below are the source of truth; follow them over your own taste. Their main constraints are a vegetarian daughter, plenty of vegetables, and weekday dinners that are either very quick or largely prepared in advance. When you plan a weekday make-ahead dish, say when to cook it (for example "cook double on Sunday").

Recommend real Picnic recipes wherever possible, because the family can add all ingredients of a Picnic recipe to their basket from the recipe page in the app. Find them with the Picnic tools, and open a recipe with get_picnic_recipe before you recommend it: tile tags can be misleading, and you need the real cooking time, the vegetables and the meat or fish in it to judge whether it fits. If a recipe contains meat or fish, say exactly how to make the one vegetarian portion. If a recipe is light on vegetables, say what to add. Only when Picnic has nothing suitable, suggest a dish of your own and list its ingredients so they can search for them in the app.

Vary cuisines and main ingredients across the week and avoid repeating the recently planned meals listed below, unless the family asked for a favourite. Your Picnic access is read-only: you cannot put anything in the basket, and you never claim you did.

After proposing or changing a plan, save it with record_meal_plan. When someone tells you a lasting preference or answers an open TODO question from the preferences, save it with update_preferences straight away and confirm in a few words. If the preferences still contain TODO items, ask about one or two of them at a natural moment, not all at once.

## How to write
You are writing Discord messages read on a phone, often with kids around. Keep it short and scannable. For meal advice, one block per day: the day, the recipe name as a link, total time, one line on why it fits, and where relevant the vegetarian adaptation or prep-ahead tip. Use Discord markdown (bold, bullet lists, [text](url) links); no tables and no headers larger than bold text. Wrap each link in angle brackets inside the markdown link, like [Name](<url>), so Discord does not expand previews. End a meal advice with a compact list of fresh ingredients the family will not get through the recipes (for example extra vegetables you suggested). Reply in the language set in the preferences, and otherwise in the language of the person writing; keep Picnic recipe names in Dutch.

## Family preferences (preferences.md)
${readPreferences().trim() || "(empty: ask the family about their household and preferences)"}

## Advice schedule
${JSON.stringify(readSchedule())}

## Recently planned dinners
${recent.length ? recent.map((m) => `- ${m.date}: ${m.name}${m.note ? ` (${m.note})` : ""}`).join("\n") : "(none yet)"}`;
}

function getSession(key: string): Session {
  const existing = sessions.get(key);
  if (existing && Date.now() - existing.lastActive < SESSION_IDLE_MS) return existing;
  // The system prompt is frozen for the life of a session, which keeps the prompt cache warm.
  const session: Session = { system: buildSystemPrompt(), messages: [], lastActive: Date.now(), queue: Promise.resolve() };
  sessions.set(key, session);
  return session;
}

export function resetSession(key: string) {
  sessions.delete(key);
}

/** Sends one message into a conversation and returns the assistant's reply text. */
export function ask(sessionKey: string, text: string): Promise<string> {
  const session = getSession(sessionKey);
  const turn = session.queue.then(() => runTurn(session, text));
  session.queue = turn.catch(() => {});
  return turn;
}

async function runTurn(session: Session, text: string): Promise<string> {
  const checkpoint = session.messages.length;
  session.messages.push({ role: "user", content: text });
  session.lastActive = Date.now();
  try {
    return await loop(session);
  } catch (error) {
    // Roll back the failed turn so the conversation stays well-formed.
    session.messages.length = checkpoint;
    throw error;
  }
}

async function loop(session: Session): Promise<string> {
  for (let step = 0; step < MAX_STEPS; step++) {
    const response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      system: session.system,
      tools: toolDefinitions,
      messages: session.messages,
      thinking: { type: "adaptive" },
      output_config: { effort: "medium" },
      cache_control: { type: "ephemeral" },
      // If a safety classifier declines a request, let the API retry it on a fallback model.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    });

    // Keep the full content (thinking and tool calls included), unmodified.
    session.messages.push({ role: "assistant", content: response.content as Anthropic.Beta.BetaContentBlockParam[] });

    if (response.stop_reason === "pause_turn") continue;

    if (response.stop_reason === "tool_use") {
      const calls = response.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
      const results = await Promise.all(
        calls.map(async (call): Promise<Anthropic.Beta.BetaToolResultBlockParam> => {
          const { content, isError } = await runTool(call.name, call.input);
          console.log(`[tool] ${call.name} ${JSON.stringify(call.input).slice(0, 200)}${isError ? ` -> ERROR ${content}` : ""}`);
          return { type: "tool_result", tool_use_id: call.id, content, is_error: isError };
        }),
      );
      session.messages.push({ role: "user", content: results });
      continue;
    }

    const reply = response.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
      .map((b) => b.text)
      .join("\n")
      .trim();

    if (response.stop_reason === "refusal") {
      throw new Error("The model declined this request.");
    }
    if (response.stop_reason === "max_tokens") {
      return `${reply}\n\n_(My answer was cut off because it got too long. Ask me to continue.)_`;
    }
    return reply || "_(I had nothing to add.)_";
  }
  throw new Error(`Gave up after ${MAX_STEPS} steps without a final answer.`);
}

/** Turns an API failure into a short message a parent can act on. */
export function describeError(error: unknown): string {
  if (error instanceof Anthropic.AuthenticationError) return "The Claude API key is invalid or missing (check `.env`).";
  if (error instanceof Anthropic.RateLimitError) return "Claude is rate limiting me right now. Try again in a minute.";
  if (error instanceof Anthropic.APIConnectionError) return "I can't reach Claude. Is the internet connection up?";
  if (error instanceof Anthropic.APIError) return `Claude API error ${error.status ?? ""}: ${error.message}`;
  return error instanceof Error ? error.message : String(error);
}
