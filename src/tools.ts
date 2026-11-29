import type Anthropic from "@anthropic-ai/sdk";
import * as picnic from "./picnic.ts";
import {
  DAYS,
  readPreferences,
  readSchedule,
  recordMeals,
  validateSchedule,
  writePreferences,
  writeSchedule,
  type PlannedMeal,
} from "./store.ts";

type Handler = (input: any) => Promise<unknown> | unknown;
type ToolDef = Anthropic.Beta.BetaTool & { run: Handler };

const object = (properties: Record<string, unknown>) => ({
  type: "object" as const,
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

const TOOLS: ToolDef[] = [
  {
    name: "search_picnic_recipes",
    description:
      "Search Picnic's recipe catalog by keyword (Dutch works best, e.g. 'vegetarische curry', 'traybake', 'pasta spinazie'). Returns up to 25 recipes with id, name, tags (cooking time, 'Vega', 'Vegan') and minutes. Read-only.",
    strict: true,
    input_schema: object({ query: { type: "string", description: "Search keywords, preferably Dutch." } }),
    run: ({ query }) => picnic.searchRecipes(query),
  },
  {
    name: "browse_picnic_recipes",
    description:
      "The Picnic cookbook home: this week's featured recipe rows plus the list of recipe categories (with ids for get_picnic_recipe_category). Good starting point for seasonal ideas. Read-only.",
    strict: true,
    input_schema: object({}),
    run: () => picnic.browseRecipes(),
  },
  {
    name: "get_picnic_recipe_category",
    description: "List the recipes in one Picnic recipe category. Read-only.",
    strict: true,
    input_schema: object({ category_id: { type: "string", description: "A category id from browse_picnic_recipes." } }),
    run: ({ category_id }) => picnic.getCategory(category_id),
  },
  {
    name: "get_saved_picnic_recipes",
    description: "The recipes the family saved in the Picnic app (their favourites). Read-only.",
    strict: true,
    input_schema: object({}),
    run: () => picnic.getSavedRecipes(),
  },
  {
    name: "get_picnic_recipe",
    description:
      "Full details of one Picnic recipe: ingredients, preparation steps, times, nutrition, allergens, approximate price and the link that opens it in the Picnic app. Call this before recommending a recipe, to verify the real cooking time, the vegetables in it and whether it is vegetarian or easy to adapt. Read-only.",
    strict: true,
    input_schema: object({
      recipe_id: { type: "string" },
      portions: { type: ["integer", "null"], description: "Number of portions, or null for the recipe's default." },
    }),
    run: ({ recipe_id, portions }) => picnic.getRecipe(recipe_id, portions),
  },
  {
    name: "update_preferences",
    description:
      "Replace the family's preferences file (markdown) with a new version. Use when someone states a lasting preference, constraint or change in weekly rhythm, or answers one of the TODO questions. Send the complete file: keep everything that still holds, change only what was said. The current file is in your instructions.",
    strict: true,
    input_schema: object({ markdown: { type: "string", description: "The complete new preferences file." } }),
    run: ({ markdown }) => {
      if (markdown.trim().length < 20) throw new Error("Refusing to write a near-empty preferences file.");
      writePreferences(markdown);
      return "Preferences saved.";
    },
  },
  {
    name: "update_advice_schedule",
    description:
      "Replace the schedule of proactive meal advice messages. Use when the family wants the advice on other days or times, or covering other dinners. Send the complete schedule. Takes effect immediately.",
    strict: true,
    input_schema: object({
      timezone: { type: "string", description: "IANA timezone, e.g. Europe/Amsterdam." },
      advice: {
        type: "array",
        items: object({
          id: { type: "string", description: "Short unique name, e.g. 'friday'." },
          day: { type: "string", enum: DAYS, description: "Day the advice is sent." },
          time: { type: "string", description: "Local 24h time, HH:MM." },
          covers: { type: "array", items: { type: "string", enum: DAYS }, description: "Dinners this advice plans." },
        }),
      },
    }),
    run: (input) => {
      writeSchedule(validateSchedule(input));
      return { saved: readSchedule() };
    },
  },
  {
    name: "record_meal_plan",
    description:
      "Remember which dinner is planned for which date, so later advice can avoid repeats and refer back to it. Call it whenever you propose a plan, and again if the family changes it (a new entry for a date replaces the old one).",
    strict: true,
    input_schema: object({
      meals: {
        type: "array",
        items: object({
          date: { type: "string", description: "Dinner date, YYYY-MM-DD." },
          name: { type: "string", description: "Recipe or meal name." },
          recipe_id: { type: ["string", "null"], description: "Picnic recipe id, or null." },
          note: { type: ["string", "null"], description: "Short note, e.g. 'cook double on Sunday', or null." },
        }),
      },
    }),
    run: ({ meals }) => {
      const planned: PlannedMeal[] = meals.map((m: any) => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(m.date)) throw new Error(`Bad date "${m.date}", expected YYYY-MM-DD.`);
        return { date: m.date, name: m.name, recipeId: m.recipe_id, note: m.note };
      });
      recordMeals(planned);
      return `Recorded ${planned.length} meal(s).`;
    },
  },
];

/** Tool definitions as sent to the API (stable order, for prompt caching). */
export const toolDefinitions: Anthropic.Beta.BetaTool[] = TOOLS.map(({ run, ...definition }) => definition);

export async function runTool(name: string, input: unknown): Promise<{ content: string; isError: boolean }> {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return { content: `Unknown tool "${name}".`, isError: true };
  try {
    const result = await tool.run(input);
    return { content: typeof result === "string" ? result : JSON.stringify(result), isError: false };
  } catch (error) {
    return { content: error instanceof Error ? error.message : String(error), isError: true };
  }
}
