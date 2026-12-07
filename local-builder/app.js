import { calculateSchedule, getStepDependencies, validateRecipe } from "../shared/recipe-model.js";
import { readLocalRecipes, writeLocalRecipes } from "../shared/recipe-storage.js";

const form = document.querySelector("#recipe-form");
const selector = document.querySelector("#recipe-select");
const stepsContainer = document.querySelector("#steps");
const scheduleContainer = document.querySelector("#visual-schedule");
const tableContainer = document.querySelector("#visual-table");
const statusMessage = document.querySelector("#status");
const saveButton = document.querySelector("#save-recipe");
const saveProjectButton = document.querySelector("#save-project-recipe");
const deleteLocalButton = document.querySelector("#delete-local-recipe");
const fields = ["id", "title", "description", "author", "servings", "tags", "notes", "ingredients", "equipment", "metadata"];
let autoSlugId = false;
let selectedSource = "new";
let selectedRecipeId = null;
let hasProjectApi = false;
let projectRecipes = [];
let browserRecipes = [];
let recipeByKey = new Map();

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  })[character]);
}

function setStatus(message, isError = false) {
  statusMessage.textContent = message;
  statusMessage.dataset.error = String(isError);
}

function slugifyStepTitle(value) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);
}

function refreshStepIdOptions() {
  const datalist = document.querySelector("#step-id-options");
  datalist.replaceChildren(...[...stepsContainer.querySelectorAll('[data-field="id"]')]
    .map((input) => input.value).filter(Boolean).map((id) => new Option(id, id)));
}

function uniqueStepId(candidate, currentCard) {
  const taken = new Set([...stepsContainer.querySelectorAll('[data-field="id"]')]
    .filter((input) => input.closest(".step-card") !== currentCard).map((input) => input.value));
  let id = candidate || "step";
  let suffix = 2;
  while (taken.has(id)) id = `${candidate || "step"}-${suffix++}`;
  return id;
}

function renameStepReferences(oldId, newId, currentCard) {
  if (!oldId || !newId || oldId === newId) return;
  [...stepsContainer.querySelectorAll('[data-field="dependsOn"]')].forEach((input) => {
    if (input.closest(".step-card") === currentCard) return;
    input.value = input.value.split(",").map((id) => id.trim() === oldId ? newId : id.trim()).filter(Boolean).join(", ");
  });
  [...tableContainer.querySelectorAll('[data-table-field="dependsOn"]')].forEach((input) => {
    input.value = input.value.split(",").map((id) => id.trim() === oldId ? newId : id.trim()).filter(Boolean).join(", ");
  });
}

function updateStepIdFromTitle(card, title) {
  const idInput = card.querySelector('[data-field="id"]');
  if (idInput.dataset.autoId !== "true") return;
  const oldId = idInput.value;
  idInput.value = uniqueStepId(slugifyStepTitle(title), card);
  renameStepReferences(oldId, idInput.value, card);
  const mirror = tableContainer.querySelector(`[data-table-field="id"][data-step-index="${[...stepsContainer.children].indexOf(card)}"]`);
  if (mirror) mirror.value = idInput.value;
  refreshStepIdOptions();
}

function addStep(step = {}) {
  const card = document.createElement("article");
  card.className = "step-card";
  const independent = Array.isArray(step.dependsOn) && step.dependsOn.length === 0;
  const durationMinutes = step.durationMinutes ?? (step.prepMinutes ?? 0) + (step.cookMinutes ?? 0);
  const titleSlug = slugifyStepTitle(step.title ?? "");
  const autoId = step.autoId ?? (!step.id || !step.title || step.id === titleSlug);
  card.innerHTML = `
    <div class="step-card-heading"><h3>Recipe step</h3><button class="remove-step" type="button" aria-label="Remove step">Remove</button></div>
    <div class="form-grid">
      <label>Step title<input data-field="title" required value="${escapeHtml(step.title ?? "")}" placeholder="What happens in this step?"></label>
      <label>Step id<input data-field="id" data-auto-id="${autoId}" required pattern="[a-z0-9]+(?:-[a-z0-9]+)*" value="${escapeHtml(step.id ?? "")}"><small>Suggested from the title; edit if needed.</small></label>
      <label class="wide">Instructions<textarea data-field="instructions" rows="3" required>${escapeHtml(step.instructions ?? "")}</textarea></label>
      <label>Duration (minutes)<input data-field="durationMinutes" type="number" min="0" step="any" value="${escapeHtml(durationMinutes || "")}"></label>
      <label>Earliest start (min)<input data-field="startAtMinute" type="number" min="0" step="any" value="${escapeHtml(step.startAtMinute ?? "")}" placeholder="0"></label>
      <label>Step ingredients<input data-field="ingredients" value="${escapeHtml((step.ingredients ?? []).join(", "))}" placeholder="flour, olive oil"></label>
      <label>Step equipment<input data-field="equipment" value="${escapeHtml((step.equipment ?? []).join(", "))}" placeholder="mixing bowl, baking tray"></label>
      <label class="wide">Depends on step ids<input data-field="dependsOn" list="step-id-options" autocomplete="off" ${independent ? "disabled" : ""} value="${escapeHtml((step.dependsOn ?? []).join(", "))}" placeholder="Type an available step id"></label>
      <label class="check-label wide"><input data-field="independent" type="checkbox" ${independent ? "checked" : ""}> Start at time zero (no dependencies)</label>
      <label class="wide">Step notes<textarea data-field="notes" rows="2">${escapeHtml(step.notes ?? "")}</textarea></label>
    </div>`;
  stepsContainer.append(card);
  refreshStepIdOptions();
}

function setFormValue(id, value) {
  document.querySelector(`#${id}`).value = value ?? "";
}

function setRecipe(recipe) {
  autoSlugId = recipe.id === "new-recipe";
  saveButton.textContent = selectedSource === "browser" ? "Save changes to this browser" : "Save to this browser";
  saveProjectButton.hidden = !hasProjectApi;
  saveProjectButton.textContent = selectedSource === "project" ? "Save JSON changes" : "Save JSON to project";
  deleteLocalButton.hidden = selectedSource !== "browser";
  fields.forEach((field) => {
    if (field === "tags") {
      setFormValue(field, (recipe.tags ?? []).join(", "));
    } else if (field === "ingredients") {
      setFormValue(field, (recipe.ingredients ?? []).map((ingredient) => {
        if (typeof ingredient === "string") return ingredient;
        return [ingredient.name, ingredient.amount, ingredient.unit, ingredient.notes].filter((value) => value !== undefined && value !== "").join(" | ");
      }).join("\n"));
    } else if (field === "equipment") {
      setFormValue(field, (recipe.equipment ?? []).join("\n"));
    } else if (field === "metadata") {
      setFormValue(field, JSON.stringify(recipe.metadata ?? {}, null, 2));
    } else if (field === "servings") {
      setFormValue(field, recipe.servings ?? "");
    } else {
      setFormValue(field, recipe[field] ?? "");
    }
  });
  stepsContainer.replaceChildren();
  (recipe.steps ?? []).forEach((step) => addStep({
    ...step,
    autoId: true,
    durationMinutes: step.durationMinutes ?? (step.prepMinutes ?? 0) + (step.cookMinutes ?? 0),
  }));
  renderVisualSchedule();
  renderBuilderTable();
  setStatus("");
}

function blankRecipe() {
  return {
    schemaVersion: 1,
    id: "new-recipe",
    title: "",
    ingredients: [],
    equipment: [],
    steps: [{ id: "step-1", title: "", instructions: "", durationMinutes: 5 }],
    metadata: {},
  };
}

function splitLines(value) {
  return value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

function collectRecipe() {
  let metadata;
  try {
    metadata = JSON.parse(document.querySelector("#metadata").value || "{}");
  } catch (error) {
    throw new Error(`Custom metadata must be valid JSON: ${error.message}`);
  }
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    throw new Error("Custom metadata must be a JSON object.");
  }
  const servingsText = document.querySelector("#servings").value;
  const recipe = {
    schemaVersion: 1,
    id: document.querySelector("#id").value.trim(),
    title: document.querySelector("#title").value.trim(),
    ingredients: splitLines(document.querySelector("#ingredients").value).map((line) => {
      const [name, amountText, unit, notes] = line.split("|").map((part) => part.trim());
      const ingredient = { name };
      if (amountText) {
        const numericAmount = Number(amountText);
        ingredient.amount = Number.isFinite(numericAmount) ? numericAmount : amountText;
      }
      if (unit) ingredient.unit = unit;
      if (notes) ingredient.notes = notes;
      return ingredient;
    }),
    equipment: splitLines(document.querySelector("#equipment").value),
    steps: [...stepsContainer.querySelectorAll(".step-card")].map((card) => {
      const value = (field) => card.querySelector(`[data-field="${field}"]`).value.trim();
      const number = (field) => value(field) === "" ? undefined : Number(value(field));
      const step = {
        id: value("id"),
        title: value("title"),
        instructions: value("instructions"),
        ...(number("durationMinutes") !== undefined ? { durationMinutes: number("durationMinutes") } : {}),
        ...(number("startAtMinute") !== undefined ? { startAtMinute: number("startAtMinute") } : {}),
        ...(value("ingredients") ? { ingredients: value("ingredients").split(",").map((item) => item.trim()).filter(Boolean) } : {}),
        ...(value("equipment") ? { equipment: value("equipment").split(",").map((item) => item.trim()).filter(Boolean) } : {}),
        ...(value("notes") ? { notes: value("notes") } : {}),
      };
      if (card.querySelector('[data-field="independent"]').checked) {
        step.dependsOn = [];
      } else if (value("dependsOn")) {
        step.dependsOn = value("dependsOn").split(",").map((id) => id.trim()).filter(Boolean);
      }
      return step;
    }),
    metadata,
  };
  const description = document.querySelector("#description").value.trim();
  const author = document.querySelector("#author").value.trim();
  const tags = splitLines(document.querySelector("#tags").value.replaceAll(",", "\n"));
  const notes = document.querySelector("#notes").value.trim();
  if (description) recipe.description = description;
  if (author) recipe.author = author;
  if (tags.length > 0) recipe.tags = tags;
  if (notes) recipe.notes = notes;
  if (servingsText) recipe.servings = Number(servingsText);
  return recipe;
}

function renderBuilderTable() {
  try {
    const recipe = collectRecipe();
    const ingredientLines = splitLines(document.querySelector("#ingredients").value);
    const ingredientNames = ingredientLines.map((line) => line.split("|")[0].trim());
    const stepValues = recipe.steps;
    const tokens = (text) => new Set((text.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []));
    const stepHeaders = stepValues.map((step, index) => `<div class="builder-table-step" data-table-step="${index}">
      <label>Step title<input data-table-field="title" data-step-index="${index}" value="${escapeHtml(step.title)}" placeholder="Name this step"></label>
      <label>Duration (min)<input data-table-field="durationMinutes" data-step-index="${index}" type="number" min="0" step="any" value="${escapeHtml(step.durationMinutes ?? "")}"></label>
      <details class="builder-table-more"><summary>Step details</summary><button type="button" class="remove-table-step" data-remove-step="${index}">Remove this step</button>
        <label>Step id<input data-table-field="id" data-step-index="${index}" value="${escapeHtml(step.id)}" list="step-id-options"></label>
        <label>Depends on<input data-table-field="dependsOn" data-step-index="${index}" list="step-id-options" value="${escapeHtml((step.dependsOn ?? []).join(", "))}" placeholder="Type a step id"></label>
        <label class="check-label"><input data-table-field="independent" data-step-index="${index}" type="checkbox" ${getStepDependencies(step, index, stepValues).length === 0 ? "checked" : ""}> Start at time zero</label>
        <label>Earliest start (min)<input data-table-field="startAtMinute" data-step-index="${index}" type="number" min="0" step="any" value="${escapeHtml(step.startAtMinute ?? "")}"></label>
        <label>Instructions<textarea data-table-field="instructions" data-step-index="${index}" rows="3">${escapeHtml(step.instructions)}</textarea></label>
        <label>Equipment<input data-table-field="equipment" data-step-index="${index}" value="${escapeHtml((step.equipment ?? []).join(", "))}"></label>
        <label>Notes<textarea data-table-field="notes" data-step-index="${index}" rows="2">${escapeHtml(step.notes ?? "")}</textarea></label>
      </details>
    </div>`).join("");
    const ingredientRows = ingredientLines.map((line, ingredientIndex) => {
      const name = ingredientNames[ingredientIndex];
      return `<div class="builder-table-row"><div class="builder-table-ingredient"><label><span>Ingredient ${ingredientIndex + 1}</span><input data-table-ingredient="${ingredientIndex}" value="${escapeHtml(line)}" aria-label="Edit ingredient ${ingredientIndex + 1}"></label><button type="button" class="remove-table-ingredient" data-remove-ingredient="${ingredientIndex}" aria-label="Remove ingredient ${ingredientIndex + 1}">×</button></div>
        ${stepValues.map((step, stepIndex) => {
          const used = Array.isArray(step.ingredients)
            ? step.ingredients.some((item) => item.toLocaleLowerCase() === name.toLocaleLowerCase())
            : [...tokens(name)].every((token) => tokens(`${step.title} ${step.instructions} ${step.notes ?? ""}`).has(token));
          return `<div class="builder-table-use"><label><input type="checkbox" data-ingredient-use data-step-index="${stepIndex}" data-ingredient-index="${ingredientIndex}" aria-label="Use ${escapeHtml(name)} in ${escapeHtml(step.title || `step ${stepIndex + 1}`)}" ${used ? "checked" : ""}><span>${used ? "Used" : ""}</span></label></div>`;
        }).join("")}
      </div>`;
    }).join("");
    tableContainer.innerHTML = `<div class="builder-table-toolbar"><div><strong>Ingredient × step table</strong><p>Edit titles, durations and details here. Check a cell to link that ingredient to a step.</p></div><div><button class="button secondary" type="button" data-table-add-ingredient>＋ Ingredient</button><button class="button primary" type="button" data-table-add-step>＋ Step</button></div></div>
      <div class="builder-table-scroll"><div class="builder-table-grid" style="--step-count:${Math.max(1, stepValues.length)}"><div class="builder-table-head"><div class="builder-table-ingredient-label">Ingredients</div>${stepHeaders}</div>${ingredientRows || `<p class="builder-table-empty">Add ingredients above, or use the ingredient editor in the Gather section.</p>`}</div></div>`;
  } catch (error) {
    tableContainer.innerHTML = `<p class="builder-table-empty">Finish the recipe metadata above to edit the table.</p>`;
  }
}

function getScheduleDraft() {
  const recipe = collectRecipe();
  const ids = new Set();
  const idMap = new Map();
  const steps = recipe.steps.map((step, index) => {
    let id = step.id;
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || ids.has(id)) id = `step-${index + 1}`;
    while (ids.has(id)) id += "-draft";
    ids.add(id);
    if (step.id && !idMap.has(step.id)) idMap.set(step.id, id);
    return { ...step, id, title: step.title || `Step ${index + 1}`, instructions: step.instructions || step.title || `Draft step ${index + 1}` };
  });
  return {
    ...recipe,
    id: recipe.id || "draft-recipe",
    title: recipe.title || "Draft recipe",
    steps: steps.map((step, index) => {
      const source = recipe.steps[index];
      if (!Array.isArray(source.dependsOn)) return step;
      return { ...step, dependsOn: source.dependsOn.map((id) => idMap.get(id)).filter(Boolean) };
    }),
  };
}

function renderVisualSchedule() {
  try {
    const preview = getScheduleDraft();
    const schedule = calculateSchedule(preview).sort((a, b) => a.startMinutes - b.startMinutes || b.durationMinutes - a.durationMinutes || a.title.localeCompare(b.title));
    const total = Math.max(5, ...schedule.map((step) => step.endMinutes));
    scheduleContainer.innerHTML = `<div class="schedule-heading"><div><strong>Visual cooking timeline</strong><p>Drag a bar to move it. Drag the round end handles to change duration. Click a bar to edit its details below.</p></div><button class="chart-add-step" type="button">＋ Add step</button></div>
      <div class="schedule-ruler"><span>START</span><div class="schedule-axis"><span>0 min</span><span>${Math.round(total / 2)} min</span><span>${Math.ceil(total)} min</span></div></div>
      ${schedule.map((step) => `<div class="schedule-row"><span class="schedule-name">${escapeHtml(step.title)}</span><div class="schedule-track"><button class="schedule-bar" type="button" data-step-id="${escapeHtml(step.id)}" title="${escapeHtml(step.title)} — drag to move; drag either end to resize" aria-label="Select ${escapeHtml(step.title)}; drag to move or resize" style="left:${step.startMinutes / total * 100}%;width:${Math.max(step.durationMinutes / total * 100, 4)}%"><i class="resize-handle start" aria-hidden="true"><b></b></i><span class="bar-time">${Math.round(step.startMinutes)}–${Math.round(step.endMinutes)} min</span><i class="resize-handle end" aria-hidden="true"><b></b></i></button></div></div>`).join("")}`;
    scheduleContainer.querySelector(".chart-add-step").addEventListener("click", () => {
      addStep({ id: "", title: "", instructions: "", durationMinutes: 5 });
      renderVisualSchedule();
      renderBuilderTable();
      const card = stepsContainer.lastElementChild;
      card.scrollIntoView({ behavior: "smooth", block: "center" });
      card.querySelector('[data-field="title"]').focus();
    });
  } catch (error) {
    scheduleContainer.innerHTML = `<div class="schedule-heading"><strong>Working timeline</strong><span>Complete valid step names, ids, and dependencies to preview the schedule.</span></div>`;
  }
}

let activeDrag = null;
scheduleContainer.addEventListener("click", (event) => {
  const bar = event.target.closest(".schedule-bar");
  if (!bar || activeDrag?.moved) return;
  const recipe = getScheduleDraft();
  const index = recipe.steps.findIndex((step) => step.id === bar.dataset.stepId);
  const card = stepsContainer.querySelectorAll(".step-card")[index];
  if (!card) return;
  scheduleContainer.querySelectorAll(".schedule-bar").forEach((item) => item.classList.toggle("is-selected", item === bar));
  card.scrollIntoView({ behavior: "smooth", block: "center" });
  card.querySelector('[data-field="title"]').focus({ preventScroll: true });
});
scheduleContainer.addEventListener("pointerdown", (event) => {
  const bar = event.target.closest(".schedule-bar");
  if (!bar) return;
  const track = bar.closest(".schedule-track");
  const recipe = getScheduleDraft();
  const index = recipe.steps.findIndex((step) => step.id === bar.dataset.stepId);
  const step = recipe.steps[index];
  const schedule = calculateSchedule(recipe);
  const current = schedule.find((item) => item.id === step.id);
  const dependencies = getStepDependencies(step, index, recipe.steps);
  const earliest = Math.max(0, ...dependencies.map((id) => schedule.find((item) => item.id === id)?.endMinutes ?? 0));
  const mode = event.target.closest(".resize-handle")?.classList.contains("start") ? "start"
    : event.target.closest(".resize-handle") ? "end" : "move";
  activeDrag = { bar, track, step, stepIndex: index, current, earliest, mode, x: event.clientX, width: track.getBoundingClientRect().width, scale: Math.max(5, ...schedule.map((item) => item.endMinutes)), moved: false };
  bar.setPointerCapture(event.pointerId);
  bar.classList.add("is-dragging");
  event.preventDefault();
});

scheduleContainer.addEventListener("pointermove", (event) => {
  if (!activeDrag) return;
  const { bar, track, step, current, earliest, mode, x, width, scale } = activeDrag;
  const delta = Math.round((event.clientX - x) / width * scale);
  activeDrag.moved ||= delta !== 0;
  let start = current.startMinutes;
  let duration = current.durationMinutes;
  if (mode === "move") start = Math.max(earliest, current.startMinutes + delta);
  if (mode === "end") duration = Math.max(0, current.durationMinutes + delta);
  if (mode === "start") {
    const end = current.endMinutes;
    start = Math.min(end, Math.max(earliest, current.startMinutes + delta));
    duration = end - start;
  }
  bar.style.left = `${start / scale * 100}%`;
  bar.style.width = `${Math.max(duration / scale * 100, 1)}%`;
  bar.querySelector(".bar-time").textContent = `${start}–${start + duration} min`;
  bar.dataset.nextStart = String(start);
  bar.dataset.nextDuration = String(duration);
});

scheduleContainer.addEventListener("pointerup", () => {
  if (!activeDrag) return;
  const { bar, stepIndex, current } = activeDrag;
  const card = stepsContainer.querySelectorAll(".step-card")[stepIndex];
  if (card && bar.dataset.nextStart !== undefined) {
    const start = Number(bar.dataset.nextStart);
    const duration = Number(bar.dataset.nextDuration);
    card.querySelector('[data-field="startAtMinute"]').value = String(start);
    card.querySelector('[data-field="durationMinutes"]').value = String(duration);
  }
  activeDrag.bar.classList.remove("is-dragging");
  activeDrag = null;
  renderVisualSchedule();
  renderBuilderTable();
});

function syncTableStepField(input) {
  const index = Number(input.dataset.stepIndex);
  const card = stepsContainer.querySelectorAll(".step-card")[index];
  if (!card) return;
  const field = input.dataset.tableField;
  if (field === "title") {
    card.querySelector('[data-field="title"]').value = input.value;
    updateStepIdFromTitle(card, input.value);
  } else if (field === "id") {
    const idInput = card.querySelector('[data-field="id"]');
    const oldId = idInput.value;
    idInput.value = input.value.trim();
    idInput.dataset.autoId = "false";
    renameStepReferences(oldId, idInput.value, card);
    refreshStepIdOptions();
  } else if (field === "independent") {
    const independent = card.querySelector('[data-field="independent"]');
    const dependencies = card.querySelector('[data-field="dependsOn"]');
    independent.checked = input.checked;
    dependencies.disabled = input.checked;
    if (input.checked) dependencies.value = "";
  } else {
    const control = card.querySelector(`[data-field="${field}"]`);
    if (control) control.value = input.value;
  }
  if (field === "title") {
    const titleMirror = tableContainer.querySelector(`[data-table-field="title"][data-step-index="${index}"]`);
    if (titleMirror && titleMirror !== input) titleMirror.value = input.value;
  }
  renderVisualSchedule();
}

tableContainer.addEventListener("input", (event) => {
  const input = event.target;
  if (input.matches("[data-table-field]")) {
    syncTableStepField(input);
    return;
  }
  if (input.matches("[data-table-ingredient]")) {
    const index = Number(input.dataset.tableIngredient);
    const lines = splitLines(document.querySelector("#ingredients").value);
    const previousName = (lines[index] ?? "").split("|")[0].trim();
    lines[index] = input.value.trim();
    document.querySelector("#ingredients").value = lines.filter(Boolean).join("\n");
    const nextName = input.value.split("|")[0].trim();
    [...stepsContainer.querySelectorAll(".step-card")].forEach((card) => {
      const ingredients = card.querySelector('[data-field="ingredients"]');
      ingredients.value = ingredients.value.split(",").map((name) => name.trim() === previousName ? nextName : name.trim()).filter(Boolean).join(", ");
    });
  }
});

tableContainer.addEventListener("change", (event) => {
  const input = event.target;
  if (input.matches("[data-table-field='independent']")) {
    syncTableStepField(input);
    return;
  }
  if (input.matches("[data-ingredient-use]")) {
    const index = Number(input.dataset.stepIndex);
    const card = stepsContainer.querySelectorAll(".step-card")[index];
    const values = [...tableContainer.querySelectorAll(`[data-ingredient-use][data-step-index="${index}"]`)]
      .filter((checkbox) => checkbox.checked)
      .map((checkbox) => (tableContainer.querySelector(`[data-table-ingredient="${checkbox.dataset.ingredientIndex}"]`)?.value ?? "").split("|")[0].trim())
      .filter(Boolean);
    card.querySelector('[data-field="ingredients"]').value = [...new Set(values)].join(", ");
    input.parentElement.querySelector("span").textContent = input.checked ? "Used" : "";
    renderVisualSchedule();
  }
});

tableContainer.addEventListener("click", (event) => {
  if (event.target.closest("[data-table-add-step]")) {
    addStep({ id: "", title: "", instructions: "", durationMinutes: 0 });
    renderBuilderTable();
    renderVisualSchedule();
    tableContainer.querySelector(`[data-table-field="title"][data-step-index="${stepsContainer.children.length - 1}"]`)?.focus();
    return;
  }
  if (event.target.closest("[data-table-add-ingredient]")) {
    const input = document.querySelector("#ingredients");
    input.value = [...splitLines(input.value), "New ingredient"].join("\n");
    renderBuilderTable();
    tableContainer.querySelector(`[data-table-ingredient="${splitLines(input.value).length - 1}"]`)?.focus();
    return;
  }
  const removeIngredient = event.target.closest("[data-remove-ingredient]");
  if (removeIngredient) {
    const index = Number(removeIngredient.dataset.removeIngredient);
    const input = document.querySelector("#ingredients");
    input.value = splitLines(input.value).filter((_, itemIndex) => itemIndex !== index).join("\n");
    stepsContainer.querySelectorAll(".step-card").forEach((card) => {
      const ingredientField = card.querySelector('[data-field="ingredients"]');
      const removedName = removeIngredient.closest(".builder-table-ingredient").querySelector("input").value.split("|")[0].trim();
      ingredientField.value = ingredientField.value.split(",").map((name) => name.trim()).filter((name) => name && name.toLocaleLowerCase() !== removedName.toLocaleLowerCase()).join(", ");
    });
    renderBuilderTable();
    renderVisualSchedule();
    return;
  }
  const removeStep = event.target.closest("[data-remove-step]");
  if (removeStep) {
    const index = Number(removeStep.dataset.removeStep);
    const card = stepsContainer.querySelectorAll(".step-card")[index];
    const oldId = card.querySelector('[data-field="id"]').value;
    card.remove();
    stepsContainer.querySelectorAll('[data-field="dependsOn"]').forEach((field) => {
      field.value = field.value.split(",").map((id) => id.trim()).filter((id) => id && id !== oldId).join(", ");
    });
    refreshStepIdOptions();
    renderBuilderTable();
    renderVisualSchedule();
  }
});

document.querySelectorAll(".builder-view-button").forEach((button) => button.addEventListener("click", () => {
  const selected = button.dataset.builderView;
  document.querySelectorAll(".builder-view-button").forEach((item) => {
    item.classList.toggle("is-active", item === button);
    item.setAttribute("aria-pressed", String(item === button));
  });
  scheduleContainer.hidden = selected !== "timeline";
  tableContainer.hidden = selected !== "table";
  stepsContainer.hidden = selected === "table";
  document.querySelector("#add-step").hidden = selected === "table";
  if (selected === "table") renderBuilderTable();
}));

async function loadRecipes(selectedKey) {
  const manifestUrl = new URL("../recipes/manifest.json", import.meta.url);
  const manifestResponse = await fetch(manifestUrl);
  if (!manifestResponse.ok) throw new Error(`Could not read the shipped recipe list (${manifestResponse.status}).`);
  const manifest = await manifestResponse.json();
  projectRecipes = await Promise.all(manifest.recipes.map(async ({ id }) => {
    const response = await fetch(new URL(`../recipes/${encodeURIComponent(id)}.json`, import.meta.url));
    if (!response.ok) throw new Error(`Could not load recipe "${id}" (${response.status}).`);
    return response.json();
  }));
  try {
    const apiResponse = await fetch("/api/recipes");
    if (apiResponse.ok) {
      projectRecipes = await apiResponse.json();
      hasProjectApi = true;
    } else hasProjectApi = false;
  } catch { hasProjectApi = false; }
  browserRecipes = readLocalRecipes();
  recipeByKey = new Map();
  selector.replaceChildren(new Option("Choose a recipe…", ""));
  const projectGroup = document.createElement("optgroup");
  projectGroup.label = "Shipped recipes";
  projectRecipes.forEach((recipe) => {
    const key = `project:${recipe.id}`;
    recipeByKey.set(key, recipe);
    projectGroup.append(new Option(recipe.title, key));
  });
  selector.append(projectGroup);
  if (browserRecipes.length) {
    const browserGroup = document.createElement("optgroup");
    browserGroup.label = "Saved in this browser";
    browserRecipes.forEach((recipe) => {
      const key = `browser:${recipe.id}`;
      recipeByKey.set(key, recipe);
      browserGroup.append(new Option(recipe.title, key));
    });
    selector.append(browserGroup);
  }
  if (selectedKey && recipeByKey.has(selectedKey)) selector.value = selectedKey;
}

document.querySelector("#title").addEventListener("input", (event) => {
  const idInput = document.querySelector("#id");
  if (autoSlugId) {
    idInput.value = event.target.value.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "new-recipe";
  }
});

document.querySelector("#id").addEventListener("input", () => {
  autoSlugId = false;
});

selector.addEventListener("change", async () => {
  if (!selector.value) return;
  selectedSource = selector.value.startsWith("browser:") ? "browser" : "project";
  const recipe = recipeByKey.get(selector.value);
  selectedRecipeId = recipe.id;
  setRecipe(recipe);
});

document.querySelector("#new-recipe").addEventListener("click", () => {
  selector.value = "";
  selectedSource = "new";
  selectedRecipeId = null;
  setRecipe(blankRecipe());
  setStatus("Create a recipe and save it to this browser, or save JSON to the project when running locally.");
});

document.querySelector("#add-step").addEventListener("click", () => {
  addStep({ id: "", title: "", instructions: "", durationMinutes: 0 });
  renderVisualSchedule();
  renderBuilderTable();
  setStatus("");
  const index = stepsContainer.children.length - 1;
  const tableView = !tableContainer.hidden;
  (tableView
    ? tableContainer.querySelector(`[data-table-field="title"][data-step-index="${index}"]`)
    : stepsContainer.children[index].querySelector('[data-field="title"]'))?.focus();
});

stepsContainer.addEventListener("click", (event) => {
  if (event.target.closest(".remove-step")) {
    event.target.closest(".step-card").remove();
    refreshStepIdOptions();
    renderVisualSchedule();
    renderBuilderTable();
  }
});

stepsContainer.addEventListener("input", (event) => {
  const input = event.target;
  const card = input.closest(".step-card");
  if (input.matches('[data-field="title"]')) updateStepIdFromTitle(card, input.value);
  if (input.matches('[data-field="id"]')) {
    const oldId = input.dataset.previousId ?? "";
    input.dataset.previousId = input.value;
    input.dataset.autoId = "false";
    renameStepReferences(oldId, input.value, card);
    refreshStepIdOptions();
  }
  renderVisualSchedule();
  renderBuilderTable();
});

stepsContainer.addEventListener("focusin", (event) => {
  if (event.target.matches('[data-field="id"]')) event.target.dataset.previousId = event.target.value;
});

stepsContainer.addEventListener("change", (event) => {
  if (event.target.matches('[data-field="independent"]')) {
    const dependencies = event.target.closest(".step-card").querySelector('[data-field="dependsOn"]');
    dependencies.disabled = event.target.checked;
    if (event.target.checked) dependencies.value = "";
    renderVisualSchedule();
    renderBuilderTable();
  }
});

document.querySelector("#ingredients").addEventListener("input", renderBuilderTable);

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const recipe = collectRecipe();
    const errors = validateRecipe(recipe);
    if (errors.length > 0) {
      setStatus(errors.join(" "), true);
      return;
    }
    if (event.submitter?.id === "save-project-recipe") {
      if (!hasProjectApi) throw new Error("Project JSON saving is available only in the local workspace.");
      const response = await fetch(`/api/recipes/${encodeURIComponent(recipe.id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(recipe),
      });
      const result = await response.json();
      if (!response.ok) {
        const detail = result.details?.join(" ") ?? result.error;
        throw new Error(detail || `Save failed (${response.status}).`);
      }
      selectedSource = "project";
      selectedRecipeId = recipe.id;
      await loadRecipes(`project:${recipe.id}`);
      setRecipe(recipe);
      setStatus(`Saved ${recipe.title} to public/recipes/${recipe.id}.json. Commit and push to publish.`);
    } else {
      const localCollision = browserRecipes.some((item) => item.id === recipe.id);
      if (localCollision && !(selectedSource === "browser" && selectedRecipeId === recipe.id)
        && !confirm(`Replace the browser-saved recipe with id "${recipe.id}"?`)) return;
      const next = new Map(browserRecipes.map((item) => [item.id, item]));
      if (selectedSource === "browser" && selectedRecipeId && selectedRecipeId !== recipe.id) next.delete(selectedRecipeId);
      next.set(recipe.id, recipe);
      writeLocalRecipes([...next.values()]);
      selectedSource = "browser";
      selectedRecipeId = recipe.id;
      await loadRecipes(`browser:${recipe.id}`);
      setRecipe(recipe);
      setStatus(`Saved ${recipe.title} in this browser. Export your recipes to back them up or move them to another device.`);
    }
  } catch (error) {
    setStatus(error.message, true);
  }
});

deleteLocalButton.addEventListener("click", () => {
  if (selectedSource !== "browser") return;
  const id = selectedRecipeId;
  const title = document.querySelector("#title").value || id;
  if (!confirm(`Delete “${title}” from this browser?`)) return;
  writeLocalRecipes(browserRecipes.filter((recipe) => recipe.id !== id));
  selector.value = "";
  selectedSource = "new";
  selectedRecipeId = null;
  loadRecipes().then(() => {
    setRecipe(blankRecipe());
    setStatus(`Deleted ${title} from this browser.`);
  }).catch((error) => setStatus(error.message, true));
});

try {
  const params = new URLSearchParams(window.location.search);
  const source = params.get("source") === "browser" ? "browser" : "project";
  const requestedId = params.get("recipe");
  await loadRecipes(requestedId ? `${source}:${requestedId}` : undefined);
  if (selector.value) {
    selectedSource = source;
    const recipe = recipeByKey.get(selector.value);
    selectedRecipeId = recipe.id;
    setRecipe(recipe);
  } else {
    selectedSource = "new";
    selectedRecipeId = null;
    setRecipe(blankRecipe());
  }
  if (params.get("new") === "1") document.querySelector("#title").focus();
} catch (error) {
  setStatus(error.message, true);
}
