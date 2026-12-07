import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { calculateSchedule, validateRecipe } from "../public/shared/recipe-model.js";

function recipeWithSteps(steps) {
  return {
    schemaVersion: 1,
    id: "test-recipe",
    title: "Test recipe",
    steps,
  };
}

test("steps run sequentially in listed order when dependencies are omitted", () => {
  const recipe = recipeWithSteps([
    { id: "first", title: "First", instructions: "Do the first task.", prepMinutes: 5 },
    { id: "second", title: "Second", instructions: "Do the second task.", cookMinutes: 8 },
  ]);

  assert.deepEqual(
    calculateSchedule(recipe).map(({ startMinutes, endMinutes }) => [startMinutes, endMinutes]),
    [[0, 5], [5, 13]],
  );
});

test("explicit dependencies allow independent steps to overlap", () => {
  const recipe = recipeWithSteps([
    { id: "base", title: "Base", instructions: "Start the base.", cookMinutes: 12, dependsOn: [] },
    { id: "side", title: "Side", instructions: "Prepare the side.", prepMinutes: 5, dependsOn: [] },
    { id: "finish", title: "Finish", instructions: "Finish both.", cookMinutes: 3, dependsOn: ["base", "side"] },
  ]);

  assert.deepEqual(
    calculateSchedule(recipe).map(({ startMinutes, endMinutes }) => [startMinutes, endMinutes]),
    [[0, 12], [0, 5], [12, 15]],
  );
});

test("validation rejects unknown dependencies and dependency cycles", () => {
  const unknown = recipeWithSteps([
    { id: "first", title: "First", instructions: "Do it.", dependsOn: ["missing"] },
  ]);
  const cycle = recipeWithSteps([
    { id: "first", title: "First", instructions: "Do it.", dependsOn: ["second"] },
    { id: "second", title: "Second", instructions: "Do it too.", dependsOn: ["first"] },
  ]);

  assert.match(validateRecipe(unknown).join(" "), /unknown step/);
  assert.match(validateRecipe(cycle).join(" "), /cycle/);
});

test("recipe ingredients support free-form amounts such as fractions", () => {
  const recipe = recipeWithSteps([
    { id: "first", title: "First", instructions: "Add the flour." },
  ]);
  recipe.ingredients = [{ name: "flour", amount: "1/2", unit: "cup" }];

  assert.deepEqual(validateRecipe(recipe), []);
});

test("the published sample recipe schedules overlapping prep and roasting", async () => {
  const recipe = JSON.parse(await readFile(new URL("../public/recipes/herb-roasted-salmon.json", import.meta.url), "utf8"));
  const schedule = Object.fromEntries(calculateSchedule(recipe).map((step) => [step.id, step]));

  assert.equal(schedule["roast-vegetables"].startMinutes, 8);
  assert.equal(schedule["prepare-salmon"].startMinutes, 8);
  assert.equal(schedule["add-beans-and-salmon"].startMinutes, 28);
  assert.equal(schedule["finish-roasting"].endMinutes, 42);
});
