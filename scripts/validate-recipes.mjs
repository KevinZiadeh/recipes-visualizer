import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validateRecipe } from "../public/shared/recipe-model.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const recipesDirectory = resolve(root, "public", "recipes");
const manifest = JSON.parse(await readFile(resolve(recipesDirectory, "manifest.json"), "utf8"));
const listedIds = new Set();
const errors = [];
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

if (!Array.isArray(manifest.recipes)) {
  throw new Error("public/recipes/manifest.json must contain a recipes array.");
}

for (const entry of manifest.recipes) {
  if (!entry || typeof entry.id !== "string" || !slugPattern.test(entry.id) || listedIds.has(entry.id)) {
    errors.push("Manifest entries must have unique recipe ids.");
    continue;
  }
  listedIds.add(entry.id);
  try {
    const recipe = JSON.parse(await readFile(resolve(recipesDirectory, `${entry.id}.json`), "utf8"));
    errors.push(...validateRecipe(recipe).map((error) => `${entry.id}: ${error}`));
    if (recipe.id !== entry.id) {
      errors.push(`${entry.id}: recipe id does not match its manifest entry.`);
    }
  } catch (error) {
    errors.push(`${entry.id}: could not read recipe JSON (${error.message}).`);
  }
}

const files = (await readdir(recipesDirectory)).filter((file) => file.endsWith(".json") && file !== "manifest.json");
for (const file of files) {
  const id = file.slice(0, -".json".length);
  if (!listedIds.has(id)) {
    errors.push(`${file}: recipe file is missing from the manifest.`);
  }
}

if (errors.length > 0) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
} else {
  console.log(`Validated ${listedIds.size} recipe${listedIds.size === 1 ? "" : "s"}.`);
}
