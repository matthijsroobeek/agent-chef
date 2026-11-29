/**
 * One-time Picnic login. Asks for your email, password and (if Picnic wants
 * it) the SMS code, then stores only the resulting session key in
 * data/picnic-auth.json. Your password is never written to disk.
 */
import { createInterface } from "node:readline/promises";
import PicnicClient from "picnic-api";
import "./config.ts";
import { writePicnicAuthKey } from "./store.ts";

const rl = createInterface({ input: process.stdin, output: process.stdout });

async function askHidden(question: string): Promise<string> {
  process.stdout.write(question);
  // Mute the echo while the password is typed.
  const output = (rl as unknown as { output: NodeJS.WritableStream }).output;
  const write = output.write.bind(output);
  output.write = (() => true) as typeof output.write;
  try {
    return await rl.question("");
  } finally {
    output.write = write;
    process.stdout.write("\n");
  }
}

const client = new PicnicClient({ countryCode: "NL" });
const email = (await rl.question("Picnic email: ")).trim();
const password = await askHidden("Picnic password (hidden): ");

let { authKey, secondFactorAuthenticationRequired } = await client.auth.login(email, password);

if (secondFactorAuthenticationRequired) {
  await client.auth.generate2FACode("SMS");
  const code = (await rl.question("Picnic sent an SMS code to your phone. Code: ")).trim();
  ({ authKey } = await client.auth.verify2FACode(code));
}
rl.close();

writePicnicAuthKey(authKey);

const found = await client.catalog.getSearchResults("pasta", { context: "MEALS" });
console.log(`Logged in. Test search found ${found.recipes.length} pasta recipes.`);
if (found.recipes[0]) console.log(`First hit: ${found.recipes[0].name} (${found.recipes[0].id})`);
