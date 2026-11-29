import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DATA_DIR = path.join(ROOT, "data");

const envFile = path.join(ROOT, ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

export function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing ${name}. Add it to the .env file as described in the README.`);
  }
  return value;
}

export const MODEL = process.env.CHEF_MODEL?.trim() || "claude-opus-5-5";

const DEFAULT_LINK_TEMPLATE =
  "https://picnic.app/nl/deeplink/?url=" +
  encodeURIComponent("app.picnic://store/page;id=selling-group-details-page,selling_group_id=") +
  "{id}";

export function recipeLink(recipeId: string): string {
  const template = process.env.RECIPE_LINK_TEMPLATE?.trim() || DEFAULT_LINK_TEMPLATE;
  return template.replace("{id}", encodeURIComponent(recipeId));
}
