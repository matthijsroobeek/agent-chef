import PicnicClient from "picnic-api";
import { recipeLink } from "./config.ts";
import { readPicnicAuthKey } from "./store.ts";

/**
 * Read-only view of Picnic's recipes. This module deliberately exposes no
 * basket, checkout or saving calls: the agent can look, not touch.
 */

type RecipeSummary = PicnicClient.Types.recipe.RecipeSummary;

let client: PicnicClient | null = null;

function picnic(): PicnicClient {
  if (client) return client;
  const authKey = readPicnicAuthKey();
  if (!authKey) {
    throw new Error("Not logged in to Picnic. Someone must run `npm run picnic-login` on the Mac mini.");
  }
  client = new PicnicClient({ countryCode: "NL", authKey });
  return client;
}

/** Drops the cached client, so a fresh login is picked up without a restart. */
async function call<T>(fn: (c: PicnicClient) => Promise<T>): Promise<T> {
  try {
    return await fn(picnic());
  } catch (error) {
    client = null;
    const message = error instanceof Error ? error.message : String(error);
    if (/401|403|auth/i.test(message)) {
      throw new Error(
        `Picnic rejected the session (${message}). Someone must run \`npm run picnic-login\` on the Mac mini.`,
      );
    }
    throw error;
  }
}

const summary = (r: Pick<RecipeSummary, "id" | "name" | "subtitle" | "tags" | "cookingTimeMinutes">) => ({
  id: r.id,
  name: r.subtitle ? `${r.name} ${r.subtitle}` : r.name,
  tags: r.tags,
  minutes: r.cookingTimeMinutes,
});

export async function searchRecipes(query: string) {
  const results = await call((c) => c.catalog.getSearchResults(query, { context: "MEALS" }));
  return results.recipes.slice(0, 25).map(summary);
}

export async function browseRecipes() {
  const overview = await call((c) => c.recipe.getRecipeOverview());
  return {
    rows: overview.sections.map((s) => ({
      title: s.pill ? `${s.title} (${s.pill})` : s.title,
      recipes: s.recipes.map(summary),
    })),
    categories: overview.categorySections.map((s) => ({
      title: s.title,
      // Only plain categories can be opened with getCategory.
      categories: s.categories.filter((c) => c.type === "category").map((c) => ({ id: c.id, name: c.name })),
    })),
  };
}

export async function getCategory(categoryId: string) {
  const category = await call((c) => c.recipe.getRecipeCategory(categoryId));
  return { title: category.title, recipes: category.recipes.slice(0, 40).map(summary) };
}

export async function getSavedRecipes() {
  return (await call((c) => c.recipe.getSavedRecipes())).map(summary);
}

export async function getRecipe(recipeId: string, portions: number | null) {
  const r = await call((c) =>
    c.recipe.getRecipe(recipeId, { portions: portions ?? undefined, resolveIngredientNames: true }),
  );
  const priceCents = r.ingredients
    .filter((i) => i.checked && i.price !== null)
    .reduce((sum, i) => sum + (i.price as number) * i.quantity, 0);
  return {
    id: r.id,
    name: r.name,
    link: recipeLink(r.id),
    tag: r.tag,
    description: r.description,
    portions: r.portions,
    times: r.times,
    ingredients: r.ingredients.map((i) => ({
      name: i.name,
      needed: i.neededText,
      pack: i.unitQuantity,
      count: i.quantity,
      kind: i.type,
      inBasketByDefault: i.checked,
      available: i.isAvailable,
    })),
    approxPriceEuros: priceCents ? Math.round(priceCents) / 100 : null,
    steps: r.steps,
    stepsWarning: r.stepsWarning,
    nutritionPerPortion: r.nutritionRows,
    allergens: r.allergens.contains,
  };
}
