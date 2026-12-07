import { validateRecipe } from "./recipe-model.js";

export const LOCAL_RECIPES_KEY = "personal-cookbook.recipes.v1";

export function readLocalRecipes() {
  try {
    const stored = localStorage.getItem(LOCAL_RECIPES_KEY);
    if (!stored) return [];
    const parsed = JSON.parse(stored);
    return Array.isArray(parsed) ? parsed.filter((recipe) => recipe && typeof recipe.id === "string" && validateRecipe(recipe).length === 0) : [];
  } catch {
    return [];
  }
}

export function writeLocalRecipes(recipes) {
  localStorage.setItem(LOCAL_RECIPES_KEY, JSON.stringify(recipes));
}

export function mergeRecipes(shippedRecipes, localRecipes) {
  const localById = new Map(localRecipes.map((recipe) => [recipe.id, recipe]));
  const merged = shippedRecipes.map((recipe) => localById.get(recipe.id) ?? recipe);
  const shippedIds = new Set(shippedRecipes.map((recipe) => recipe.id));
  localRecipes.forEach((recipe) => {
    if (!shippedIds.has(recipe.id)) merged.push(recipe);
  });
  return merged;
}
