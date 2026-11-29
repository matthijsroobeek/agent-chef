# agent-chef

A meal-planning agent for the family. Twice a week it posts dinner advice in
a private Discord channel, based on real Picnic recipes, and you can chat
with it in between ("swap Tuesday", "we don't like mushrooms", "send the
advice on Thursday instead").

- **Brain:** Claude (`claude-opus-5-5`) through the Claude API.
- **Recipes:** Picnic, through the unofficial [`picnic-api`](https://github.com/MRVDH/picnic-api)
  package. Access is read-only by design: the code has no basket, checkout or
  saving calls.
- **Chat:** a Discord bot that listens in exactly one channel.
- **Runs on:** the Mac mini, as a launchd background service.

## What you manage

| File | What | How to change |
| --- | --- | --- |
| `data/preferences.md` | Diet, household, weekly rhythm | Edit the file, or tell the bot in Discord |
| `data/schedule.json` | When advice is sent and which dinners it covers | Edit the file, or tell the bot in Discord |
| `data/history.json` | Meals planned so far (used for variety) | Written by the bot |

Default schedule: Friday 19:30 (plans Sat to Tue) and Monday 19:30 (plans Wed
to Fri). If the Mac was asleep at that time, the advice is sent as soon as it
wakes up the same day.

Discord commands: `!plan <friday|monday>` sends an advice right now, `!reset`
starts a fresh conversation (preferences and history are kept). Conversations
are also forgotten after 6 hours of silence; anything lasting belongs in the
preferences, which the bot updates itself when you tell it something.

## Setup (on the Mac mini)

Requires Node 23.6 or newer (`brew install node`).

```sh
git clone <this repo> && cd agent-chef   # or copy the folder
npm install
```

### 1. Discord bot

1. Create a private Discord server for you and your wife, with a channel such as `#dinner`.
2. Go to <https://discord.com/developers/applications>, **New Application**, then the **Bot** tab.
3. Under **Privileged Gateway Intents**, enable **Message Content Intent**.
4. **Reset Token** and copy the token.
5. **OAuth2 > URL Generator**: scope `bot`; permissions `View Channels`, `Send Messages`,
   `Read Message History`. Open the generated URL and add the bot to your server.
6. In Discord: Settings > Advanced > enable **Developer Mode**, then right-click the channel > **Copy Channel ID**.

### 2. Secrets

Create a file named `.env` in this folder:

```sh
# Claude API key, from https://platform.claude.com
ANTHROPIC_API_KEY=
# Discord bot token from step 1.4
DISCORD_TOKEN=
# Channel ID from step 1.6
DISCORD_CHANNEL_ID=
# Optional: comma-separated Discord user IDs allowed to talk to the bot
DISCORD_ALLOWED_USER_IDS=
```

Then `chmod 600 .env`.

### 3. Picnic login

```sh
npm run picnic-login
```

Asks for your Picnic email and password, plus an SMS code if Picnic requests
one. Only the resulting session key is stored (`data/picnic-auth.json`,
readable by you alone); the password is not saved. If the bot later reports
that Picnic rejected the session, run this again.

### 4. Try it

```sh
npm run plan      # prints one advice in the terminal, no Discord needed
npm start         # runs the bot in the foreground
```

### 5. Keep it running

```sh
./scripts/install-launchd.sh
```

Starts the bot at login and restarts it after a crash. Logs are in
`logs/chef.log`. In System Settings > Energy, set the Mac mini to not sleep
automatically and to start up after a power failure.

## Recipe links

Each recipe comes with a link meant to open that recipe in the Picnic app,
where "add to basket" is one tap. Picnic does not document its link format,
so the default is a best guess and **needs checking on your phone** the first
time. If it does not open the recipe, share any recipe from the Picnic app to
see the real format and set it in `.env`, with `{id}` where the recipe id goes:

```sh
RECIPE_LINK_TEMPLATE=https://.../{id}
```

Until then, the recipe name in the advice is the exact name to search for in
the app.

## Good to know

- The Picnic API is unofficial and can break when Picnic changes its app.
  Updating usually fixes it: `npm update picnic-api`.
- Costs: Claude API usage only, typically a few cents per advice.
- Layout: `src/index.ts` (Discord + scheduler), `src/agent.ts` (Claude loop
  and instructions), `src/tools.ts` (what the agent can do), `src/picnic.ts`
  (read-only Picnic access), `src/store.ts` (the data files).
