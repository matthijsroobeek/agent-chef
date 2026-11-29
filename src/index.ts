import { Client, Events, GatewayIntentBits, type Message, type SendableChannels } from "discord.js";
import { requireEnv } from "./config.ts";
import { ask, describeError, resetSession } from "./agent.ts";
import { advicePrompt, localNow, stamp, takeDueSlots } from "./schedule.ts";
import { readSchedule } from "./store.ts";

const token = requireEnv("DISCORD_TOKEN");
const channelId = requireEnv("DISCORD_CHANNEL_ID");
requireEnv("ANTHROPIC_API_KEY");
const allowedUsers = (process.env.DISCORD_ALLOWED_USER_IDS ?? "")
  .split(",")
  .map((id) => id.trim())
  .filter(Boolean);

const discord = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
});

/** Discord caps messages at 2000 characters; split on paragraph or line breaks. */
function chunks(text: string, limit = 1900): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > limit) {
    let cut = rest.lastIndexOf("\n\n", limit);
    if (cut < limit / 2) cut = rest.lastIndexOf("\n", limit);
    if (cut < limit / 2) cut = limit;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).trimStart();
  }
  if (rest) out.push(rest);
  return out;
}

async function post(channel: SendableChannels, text: string) {
  for (const part of chunks(text)) await channel.send(part);
}

async function homeChannel(): Promise<SendableChannels> {
  const channel = await discord.channels.fetch(channelId);
  if (!channel?.isSendable()) throw new Error(`Channel ${channelId} not found or not writable by the bot.`);
  return channel;
}

/** Runs one agent turn while showing "typing…" in the channel. */
async function respond(channel: SendableChannels, prompt: string) {
  const typing = setInterval(() => channel.sendTyping().catch(() => {}), 8000);
  channel.sendTyping().catch(() => {});
  try {
    await post(channel, await ask(channelId, prompt));
  } catch (error) {
    console.error(error);
    await post(channel, `Something went wrong: ${describeError(error)}`);
  } finally {
    clearInterval(typing);
  }
}

async function sendAdvice(slotId?: string) {
  const channel = await homeChannel();
  const schedule = readSchedule();
  const today = localNow(schedule.timezone).date;
  const due = slotId
    ? schedule.advice.filter((s) => s.id === slotId).map((slot) => ({ slot, date: today }))
    : takeDueSlots();
  for (const { slot, date } of due) {
    console.log(`[schedule] sending "${slot.id}" advice`);
    await respond(channel, advicePrompt(slot, date));
  }
}

discord.on(Events.MessageCreate, async (message: Message) => {
  if (message.author.bot || message.channelId !== channelId) return;
  if (allowedUsers.length && !allowedUsers.includes(message.author.id)) return;
  const text = message.content.trim();
  if (!text) return;
  const channel = message.channel as SendableChannels;

  if (text === "!reset") {
    resetSession(channelId);
    await post(channel, "Fresh start. Your preferences and meal history are kept.");
    return;
  }
  if (text.startsWith("!plan")) {
    const schedule = readSchedule();
    const wanted = text.split(/\s+/)[1] ?? schedule.advice[0]?.id;
    if (!schedule.advice.some((s) => s.id === wanted)) {
      await post(channel, `Usage: \`!plan <${schedule.advice.map((s) => s.id).join("|")}>\``);
      return;
    }
    await sendAdvice(wanted);
    return;
  }

  const name = message.member?.displayName ?? message.author.displayName;
  await respond(channel, `[${stamp()}] ${name}: ${text}`);
});

discord.once(Events.ClientReady, (ready) => {
  console.log(`Logged in to Discord as ${ready.user.tag}; listening in channel ${channelId}`);
  const tick = () => sendAdvice().catch((error) => console.error("[schedule]", error));
  tick();
  setInterval(tick, 60_000);
});

process.on("unhandledRejection", (error) => console.error("[unhandled]", error));

await discord.login(token);
