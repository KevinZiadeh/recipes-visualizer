const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function getStepDependencies(step, index, steps) {
  if (Array.isArray(step.dependsOn)) {
    return step.dependsOn;
  }
  return index > 0 ? [steps[index - 1].id] : [];
}

export function validateRecipe(recipe) {
  const errors = [];
  if (!recipe || typeof recipe !== "object" || Array.isArray(recipe)) {
    return ["Recipe must be a JSON object."];
  }
  if (recipe.schemaVersion !== 1) {
    errors.push("schemaVersion must be 1.");
  }
  if (typeof recipe.id !== "string" || !slugPattern.test(recipe.id)) {
    errors.push("id must be a lowercase slug using letters, numbers, and hyphens.");
  }
  if (typeof recipe.title !== "string" || recipe.title.trim() === "") {
    errors.push("title is required.");
  }
  for (const field of ["description", "author", "notes"]) {
    if (recipe[field] !== undefined && typeof recipe[field] !== "string") {
      errors.push(`${field} must be a string.`);
    }
  }
  if (recipe.servings !== undefined && (!Number.isFinite(recipe.servings) || recipe.servings <= 0)) {
    errors.push("servings must be a positive number.");
  }
  if (recipe.ingredients !== undefined && !Array.isArray(recipe.ingredients)) {
    errors.push("ingredients must be an array.");
  } else {
    for (const [index, ingredient] of (recipe.ingredients ?? []).entries()) {
      if (typeof ingredient === "string" && ingredient.trim() !== "") {
        continue;
      }
      if (!ingredient || typeof ingredient !== "object" || Array.isArray(ingredient) || typeof ingredient.name !== "string" || ingredient.name.trim() === "") {
        errors.push(`ingredients[${index + 1}] must have a name.`);
        continue;
      }
      if (ingredient.amount !== undefined && !(
        (typeof ingredient.amount === "number" && Number.isFinite(ingredient.amount) && ingredient.amount >= 0)
        || (typeof ingredient.amount === "string" && ingredient.amount.trim() !== "")
      )) {
        errors.push(`ingredients[${index + 1}].amount must be a non-negative number or non-empty string.`);
      }
      for (const field of ["unit", "notes"]) {
        if (ingredient[field] !== undefined && typeof ingredient[field] !== "string") {
          errors.push(`ingredients[${index + 1}].${field} must be a string.`);
        }
      }
    }
  }
  if (recipe.equipment !== undefined && (!Array.isArray(recipe.equipment) || recipe.equipment.some((item) => typeof item !== "string"))) {
    errors.push("equipment must be an array of strings.");
  }
  if (recipe.tags !== undefined && (!Array.isArray(recipe.tags) || recipe.tags.some((tag) => typeof tag !== "string"))) {
    errors.push("tags must be an array of strings.");
  }
  if (recipe.metadata !== undefined && (!recipe.metadata || typeof recipe.metadata !== "object" || Array.isArray(recipe.metadata))) {
    errors.push("metadata must be a JSON object.");
  }
  if (!Array.isArray(recipe.steps) || recipe.steps.length === 0) {
    errors.push("steps must contain at least one step.");
    return errors;
  }

  const stepIds = new Set();
  recipe.steps.forEach((step, index) => {
    const label = `steps[${index + 1}]`;
    if (!step || typeof step !== "object" || Array.isArray(step)) {
      errors.push(`${label} must be an object.`);
      return;
    }
    if (typeof step.id !== "string" || !slugPattern.test(step.id)) {
      errors.push(`${label}.id must be a lowercase slug.`);
    } else if (stepIds.has(step.id)) {
      errors.push(`${label}.id "${step.id}" is duplicated.`);
    } else {
      stepIds.add(step.id);
    }
    if (typeof step.title !== "string" || step.title.trim() === "") {
      errors.push(`${label}.title is required.`);
    }
    if (typeof step.instructions !== "string" || step.instructions.trim() === "") {
      errors.push(`${label}.instructions is required.`);
    }
    if (step.notes !== undefined && typeof step.notes !== "string") {
      errors.push(`${label}.notes must be a string.`);
    }
    for (const field of ["prepMinutes", "cookMinutes", "durationMinutes"]) {
      if (step[field] !== undefined && (!Number.isFinite(step[field]) || step[field] < 0)) {
        errors.push(`${label}.${field} must be a non-negative number.`);
      }
    }
    if (step.startAtMinute !== undefined && (!Number.isFinite(step.startAtMinute) || step.startAtMinute < 0)) {
      errors.push(`${label}.startAtMinute must be a non-negative number.`);
    }
    if (step.dependsOn !== undefined && (!Array.isArray(step.dependsOn) || step.dependsOn.some((id) => typeof id !== "string") || new Set(step.dependsOn).size !== step.dependsOn.length)) {
      errors.push(`${label}.dependsOn must be an array of step ids.`);
    }
    for (const field of ["ingredients", "equipment"]) {
      if (step[field] !== undefined && (!Array.isArray(step[field]) || step[field].some((item) => typeof item !== "string"))) {
        errors.push(`${label}.${field} must be an array of strings.`);
      }
    }
  });

  recipe.steps.forEach((step, index) => {
    if (!step || typeof step !== "object" || !Array.isArray(step.dependsOn)) {
      return;
    }
    for (const dependency of step.dependsOn) {
      if (!stepIds.has(dependency)) {
        errors.push(`Step "${step.id}" depends on unknown step "${dependency}".`);
      } else if (dependency === step.id) {
        errors.push(`Step "${step.id}" cannot depend on itself.`);
      }
    }
  });

  if (errors.length === 0) {
    const stepsById = new Map(recipe.steps.map((step) => [step.id, step]));
    const visiting = new Set();
    const visited = new Set();
    function visit(id) {
      if (visiting.has(id)) {
        return false;
      }
      if (visited.has(id)) {
        return true;
      }
      visiting.add(id);
      const step = stepsById.get(id);
      const index = recipe.steps.findIndex((item) => item.id === id);
      const dependencies = getStepDependencies(step, index, recipe.steps);
      for (const dependency of dependencies) {
        if (!visit(dependency)) {
          return false;
        }
      }
      visiting.delete(id);
      visited.add(id);
      return true;
    }
    for (const step of recipe.steps) {
      if (!visit(step.id)) {
        errors.push("Step dependencies contain a cycle.");
        break;
      }
    }
  }

  return errors;
}

export function calculateSchedule(recipe) {
  const errors = validateRecipe(recipe);
  if (errors.length > 0) {
    throw new Error(errors.join(" "));
  }

  const stepsById = new Map(recipe.steps.map((step) => [step.id, step]));
  const indices = new Map(recipe.steps.map((step, index) => [step.id, index]));
  const scheduleById = new Map();

  function schedule(id) {
    if (scheduleById.has(id)) {
      return scheduleById.get(id);
    }
    const step = stepsById.get(id);
    const dependencies = getStepDependencies(step, indices.get(id), recipe.steps);
    const dependencyReadyAt = dependencies.reduce((latest, dependency) => {
      return Math.max(latest, schedule(dependency).endMinutes);
    }, 0);
    const startMinutes = Math.max(step.startAtMinute ?? 0, dependencyReadyAt);
    const durationMinutes = step.durationMinutes ?? (step.prepMinutes ?? 0) + (step.cookMinutes ?? 0);
    const item = {
      id,
      title: step.title,
      startMinutes,
      durationMinutes,
      endMinutes: startMinutes + durationMinutes,
    };
    scheduleById.set(id, item);
    return item;
  }

  return recipe.steps.map((step) => schedule(step.id));
}
