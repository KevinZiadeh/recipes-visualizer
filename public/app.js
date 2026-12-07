import { calculateSchedule, getStepDependencies, validateRecipe } from "./shared/recipe-model.js";
import { mergeRecipes, readLocalRecipes, writeLocalRecipes } from "./shared/recipe-storage.js";

const app = document.querySelector("#app");
const minute = 60;

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  })[character]);
}

function formatMinutes(value) {
  const rounded = Math.round(value);
  if (rounded < minute) {
    return `${rounded} min`;
  }
  const hours = Math.floor(rounded / minute);
  const remaining = rounded % minute;
  return remaining === 0 ? `${hours} hr` : `${hours} hr ${remaining} min`;
}

function formatIngredient(ingredient) {
  if (typeof ingredient === "string") {
    return escapeHtml(ingredient);
  }
  const amount = ingredient.amount === undefined ? "" : `${escapeHtml(ingredient.amount)} `;
  const unit = ingredient.unit ? `${escapeHtml(ingredient.unit)} ` : "";
  const notes = ingredient.notes ? ` <span class="muted">(${escapeHtml(ingredient.notes)})</span>` : "";
  return `${amount}${unit}${escapeHtml(ingredient.name)}${notes}`;
}

function renderIndex() {
  if (recipes.length === 0) {
    app.innerHTML = `<p class="empty-state">No recipes yet. Add one with the local builder.</p>`;
    return;
  }
  app.innerHTML = `
    <section class="recipe-section" aria-label="Recipes">
      <div class="section-heading"><span id="recipe-count">${recipes.length} ${recipes.length === 1 ? "recipe" : "recipes"}</span></div>
      <p id="search-empty" class="empty-state" hidden>No recipes match that search.</p>
      <div class="recipe-grid">${recipes.map((recipe) => `
        <a class="recipe-card" href="#/recipes/${encodeURIComponent(recipe.id)}">
          <span class="card-kicker">${localRecipes.some((item) => item.id === recipe.id) ? "Saved on this device · " : ""}${escapeHtml((recipe.tags ?? []).slice(0, 2).join(" · ") || "Recipe")}</span>
          <h3>${escapeHtml(recipe.title)}</h3>
          <p>${escapeHtml(recipe.description ?? "A recipe from the collection.")}</p>
          <span class="card-link">Open recipe <span aria-hidden="true">→</span></span>
        </a>`).join("")}</div>
    </section>`;

}

function filterRecipes(query) {
  const cards = [...document.querySelectorAll(".recipe-card")];
  if (!cards.length) return;
  const normalized = query.trim().toLocaleLowerCase();
  let visible = 0;
  cards.forEach((card, index) => {
    const recipe = recipes[index];
    const ingredients = (recipe.ingredients ?? []).map((ingredient) => typeof ingredient === "string"
      ? ingredient
      : [ingredient.name, ingredient.amount, ingredient.unit, ingredient.notes].filter(Boolean).join(" "));
    const haystack = [recipe.title, recipe.description, ...(recipe.tags ?? []), ...ingredients]
      .join(" ").toLocaleLowerCase();
    const matches = haystack.includes(normalized);
    card.hidden = !matches;
    if (matches) visible += 1;
  });
  const count = document.querySelector("#recipe-count");
  count.textContent = `${visible} ${visible === 1 ? "recipe" : "recipes"}`;
  document.querySelector("#search-empty").hidden = visible !== 0;
}

function renderStepDetails(step) {
  const details = [
    step.instructions ? `<p>${escapeHtml(step.instructions)}</p>` : "",
    step.notes ? `<p>${escapeHtml(step.notes.replace(/^English(?: \([^)]*\))?:\s*/i, ""))}</p>` : "",
    step.ingredients?.length ? `<p><strong>Ingredients:</strong> ${step.ingredients.map(escapeHtml).join(", ")}</p>` : "",
    step.equipment?.length ? `<p><strong>Equipment:</strong> ${step.equipment.map(escapeHtml).join(", ")}</p>` : "",
  ].filter(Boolean).join("");
  return details || "<p>No extra details.</p>";
}

function renderStepInfo(step, exportable = false) {
  if (exportable) {
    return `<details class="share-step-details" open><summary>Step details</summary><div class="process-task-details">${renderStepDetails(step)}</div></details>`;
  }
  return `<span class="step-info"><button class="task-details-toggle" type="button" aria-haspopup="dialog" title="Show details"><span class="details-icon" aria-hidden="true">i</span><span class="visually-hidden">Show details for ${escapeHtml(step.title)}</span></button><dialog class="task-details-dialog"><form method="dialog"><button class="dialog-close" aria-label="Close details">&times;</button></form><h2>${escapeHtml(step.title)}</h2><div class="process-task-details">${renderStepDetails(step)}</div></dialog></span>`;
}

function renderGantt(recipe, exportable = false) {
  const schedule = calculateSchedule(recipe);
  const total = Math.max(0, ...schedule.map((step) => step.endMinutes));
  const scale = Math.max(1, total);
  const ticks = Array.from({ length: 5 }, (_, index) => {
    const percentage = index * 25;
    return `<span class="gantt-tick" style="left:${percentage}%">${formatMinutes(total * percentage / 100)}</span>`;
  });
  const rows = [...schedule].sort((a, b) => a.startMinutes - b.startMinutes || b.durationMinutes - a.durationMinutes || a.title.localeCompare(b.title)).map((step) => {
    const left = step.startMinutes / scale * 100;
    const width = Math.max(step.durationMinutes / scale * 100, step.durationMinutes === 0 ? 0.6 : 1);
    return `<div class="gantt-row">
      <div class="gantt-label"><div class="gantt-title"><span>${escapeHtml(step.title)}</span>${renderStepInfo(recipe.steps.find((recipeStep) => recipeStep.id === step.id), exportable)}</div><small>${formatMinutes(step.durationMinutes)}</small></div>
      <div class="gantt-track" role="img" aria-label="${escapeHtml(step.title)} starts at ${formatMinutes(step.startMinutes)} and lasts ${formatMinutes(step.durationMinutes)}">
        <div class="gantt-bar ${step.durationMinutes === 0 ? "milestone" : ""}" style="left:${left}%;width:${width}%">
        </div>
      </div>
    </div>`;
  }).join("");
  return `<section class="gantt-panel">
    <div class="section-heading"><div><p class="eyebrow">COOKING TIMELINE</p><h2>Timeline</h2></div><span>${formatMinutes(total)} total</span></div>
    <div class="gantt-chart">
      <div class="gantt-axis"><span></span><div class="gantt-axis-track">${ticks.join("")}</div></div>
      ${rows}
    </div>
    <div class="gantt-legend"><span><i class="legend-task"></i>Step duration</span><span><i class="legend-milestone"></i>Milestone</span></div>
    <p class="chart-note">Step timings are estimates. Steps marked at the same time can be done in parallel.</p>
  </section>`;
}

function renderRecipeTable(recipe, exportable = false) {
  const timingById = new Map(calculateSchedule(recipe).map((timing) => [timing.id, timing]));
  const ingredients = (recipe.ingredients ?? []).map((ingredient, index) => ({
    id: typeof ingredient === "string" ? ingredient : ingredient.name,
    label: formatIngredient(ingredient),
    index,
  }));
  const ingredientTokens = (ingredient) => (ingredient.id.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  const steps = recipe.steps.map((step, index) => {
    const explicit = Array.isArray(step.ingredients) ? step.ingredients : null;
    const haystack = `${step.title} ${step.instructions} ${step.notes ?? ""}`.toLocaleLowerCase();
    const textTokens = new Set(haystack.match(/[\p{L}\p{N}]+/gu) ?? []);
    const usedIngredients = ingredients.filter((ingredient) => explicit
      ? explicit.some((name) => name.toLocaleLowerCase() === ingredient.id.toLocaleLowerCase())
      : ingredientTokens(ingredient).every((token) => textTokens.has(token)));
    return { step, index, usedIngredients };
  });
  const actionSteps = steps
    .sort((first, second) => timingById.get(first.step.id).startMinutes - timingById.get(second.step.id).startMinutes || timingById.get(second.step.id).durationMinutes - timingById.get(first.step.id).durationMinutes || first.index - second.index);
  const actionGroups = [];
  actionSteps.forEach((action, index) => {
    const global = action.usedIngredients.length === 0;
    const participants = global
      ? []
      : action.usedIngredients.map((ingredient) => ingredient.index).sort((a, b) => a - b);
    const previous = actionSteps[index - 1];
    const previousGroup = actionGroups.at(-1);
    const sameParticipants = previousGroup && participants.join(",") === previousGroup.participants.join(",");
    const directlyContinues = previous && getStepDependencies(action.step, action.index, recipe.steps).includes(previous.step.id);
    if (sameParticipants && directlyContinues && global === previousGroup.global) previousGroup.actions.push(action);
    else actionGroups.push({ actions: [action], participants, global });
  });
  const renderTask = (step) => {
    return `<div class="process-task${exportable ? " share-task" : ""}">${exportable ? "" : `<input type="checkbox" aria-label="Mark ${escapeHtml(step.title)} done">`}<strong>${escapeHtml(step.title)}</strong>${renderStepInfo(step, exportable)}</div>`;
  };
  const matrix = ingredients.map(() => Array(actionGroups.length).fill(null));

  actionGroups.forEach((group, column) => {
    if (group.global) return;
    const participants = new Set(group.participants);
    const tasks = group.actions.map(({ step }) => renderTask(step)).join("");
    for (let row = 0; row < ingredients.length;) {
      if (!participants.has(ingredients[row].index)) {
        row += 1;
        continue;
      }
      let end = row + 1;
      while (end < ingredients.length && participants.has(ingredients[end].index)) end += 1;
      matrix[row][column] = {
        markup: `<td class="process-action" rowspan="${end - row}" colspan="${group.actions.length}">${tasks}</td>`,
        covered: false,
      };
      for (let covered = row + 1; covered < end; covered += 1) matrix[covered][column] = { covered: true };
      row = end;
    }
  });
  const lastUseByIngredient = new Map(ingredients.map(({ index }) => [index, -1]));
  actionGroups.forEach((group, column) => {
    if (!group.global) group.participants.forEach((ingredientIndex) => lastUseByIngredient.set(ingredientIndex, column));
  });
  const renderIngredientCells = (ingredient, row) => {
    const cells = [];
    const lastUse = lastUseByIngredient.get(ingredient.index);
    for (let column = 0; column < actionGroups.length;) {
      const cell = matrix[row][column];
      if (cell?.covered) {
        column += 1;
        continue;
      }
      if (cell?.markup) {
        cells.push(cell.markup);
        column += 1;
        continue;
      }

      const inactive = column > lastUse;
      let end = column;
      let colspan = 0;
      while (end < actionGroups.length) {
        const nextCell = matrix[row][end];
        if (nextCell?.covered || nextCell?.markup || (end > lastUse) !== inactive) break;
        colspan += actionGroups[end].actions.length;
        end += 1;
      }
      cells.push(`<td class="process-empty${inactive ? " is-inactive" : ""}" colspan="${colspan}" aria-hidden="true"></td>`);
      column = end;
    }
    return cells.join("");
  };
  const ingredientRows = ingredients.map((ingredient, row) => `<tr>
    <th scope="row" class="process-ingredient">${ingredient.label}</th>
    ${renderIngredientCells(ingredient, row)}
  </tr>`).join("");
  const globalRows = actionGroups.filter((group) => group.global).map((group) => {
    const cells = [];
    for (let column = 0; column < actionGroups.length;) {
      const columnGroup = actionGroups[column];
      if (columnGroup === group) {
        cells.push(`<td class="process-global-action" colspan="${columnGroup.actions.length}">${columnGroup.actions.map(({ step }) => renderTask(step)).join("")}</td>`);
        column += 1;
        continue;
      }
      let end = column;
      let colspan = 0;
      while (end < actionGroups.length && actionGroups[end] !== group) {
        colspan += actionGroups[end].actions.length;
        end += 1;
      }
      cells.push(`<td class="process-empty" colspan="${colspan}" aria-hidden="true"></td>`);
      column = end;
    }
    return `<tr class="process-global-row"><th scope="row" class="process-global-label">Whole dish</th>${cells.join("")}</tr>`;
  }).join("");
  const columnCount = Math.max(1, actionSteps.length);
  const minWidth = 250 + columnCount * 190;
  return `<section class="recipe-table-panel" aria-label="Recipe table view">
    <div class="section-heading"><div><p class="eyebrow">READ LEFT TO RIGHT</p><h2>Ingredients and actions</h2></div>${exportable ? "" : `<button class="table-maximize" type="button" aria-pressed="false" title="Maximize table"><span class="expand-icon" aria-hidden="true"></span><span class="table-maximize-label">Maximize</span></button>`}</div>
    <p class="process-table-hint">${exportable ? "Each ingredient row follows its actions from left to right. Expandable details include the instructions, notes, ingredients, and equipment for each step." : "Mark actions as you go. Each ingredient row follows its actions from left to right; shared actions span ingredients, and linked actions may share a cell."}</p>
    <div class="recipe-table-scroll"><table class="process-table" style="min-width:${minWidth}px">
      <colgroup><col class="process-ingredient-column">${actionSteps.map(() => "<col>").join("")}</colgroup>
      <thead><tr><th scope="col">Ingredient</th><th scope="col" colspan="${columnCount}">Next actions →</th></tr></thead>
      <tbody>
        <tr class="process-recipe-title"><th colspan="${columnCount + 1}">${escapeHtml(recipe.title)}${recipe.servings ? `<small>${escapeHtml(recipe.servings)} servings</small>` : ""}</th></tr>
        ${ingredientRows}
        ${globalRows}
      </tbody>
    </table></div>
  </section>`;
}

function renderScheduleViews(recipe) {
  return `<div class="schedule-view-switch" role="group" aria-label="Choose recipe schedule view">
    <button type="button" class="view-button is-active" data-view="timeline" aria-pressed="true">Timeline</button>
    <button type="button" class="view-button" data-view="table" aria-pressed="false">Recipe table</button>
  </div>
  <div data-schedule-view="timeline">${renderGantt(recipe)}</div>
  <div data-schedule-view="table" hidden>${renderRecipeTable(recipe)}</div>`;
}

function renderShareableContent(recipe) {
  const ingredients = (recipe.ingredients ?? []).map((ingredient) => `<li>${formatIngredient(ingredient)}</li>`).join("");
  const equipment = (recipe.equipment ?? []).map((item) => `<li>${escapeHtml(item)}</li>`).join("");
  const tags = (recipe.tags ?? []).map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join("");
  const metadata = recipe.metadata && Object.keys(recipe.metadata).length
    ? `<details class="metadata"><summary>Recipe metadata</summary><pre>${escapeHtml(JSON.stringify(recipe.metadata, null, 2))}</pre></details>`
    : "";
  return `<main class="share-document">
    <div class="share-banner"><p>Both schedule views include expanded step details and are ready to print or save as PDF.</p>
      <nav class="share-nav" aria-label="Jump to recipe view"><a href="#timeline">Timeline</a><a href="#ingredient-table">Ingredient table</a></nav>
    </div>
    <article>
      <header class="recipe-hero">
        <p class="eyebrow">${escapeHtml(recipe.author ?? "PERSONAL COOKBOOK")}</p>
        <h1>${escapeHtml(recipe.title)}</h1>
        ${recipe.description ? `<p class="recipe-description">${escapeHtml(recipe.description)}</p>` : ""}
        <div class="recipe-meta">${recipe.servings ? `<span>${escapeHtml(recipe.servings)} servings</span>` : ""}${tags}</div>
      </header>
      ${recipe.notes ? `<aside class="author-note"><span class="note-label">COOK'S NOTE</span><p>${escapeHtml(recipe.notes)}</p></aside>` : ""}
      <div id="timeline">${renderGantt(recipe, true)}</div>
      <div id="ingredient-table">${renderRecipeTable(recipe, true)}</div>
      <div class="recipe-columns">
        <section class="ingredients-panel"><p class="eyebrow">GATHER</p><h2>Ingredients</h2>${ingredients ? `<ul class="ingredient-list">${ingredients}</ul>` : `<p class="muted">No ingredients listed.</p>`}${equipment ? `<h3 class="subheading">Equipment</h3><ul class="equipment-list">${equipment}</ul>` : ""}</section>
      </div>
      ${metadata}
    </article>
  </main>`;
}

function renderShareableHtml(recipe, stylesheet) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(recipe.title)} - Recipe views</title>
  <style>${stylesheet}</style>
</head>
<body class="share-page">${renderShareableContent(recipe)}</body>
</html>`;
}

function printShareableViews(recipe) {
  document.querySelector("#print-share")?.remove();
  const printRoot = document.createElement("div");
  printRoot.id = "print-share";
  printRoot.innerHTML = renderShareableContent(recipe);
  document.body.append(printRoot);
  document.body.classList.add("has-print-share");
  let cleanupTimer;
  const cleanup = () => {
    window.clearTimeout(cleanupTimer);
    printRoot.remove();
    document.body.classList.remove("has-print-share");
    window.removeEventListener("afterprint", cleanup);
  };
  window.addEventListener("afterprint", cleanup);
  cleanupTimer = window.setTimeout(cleanup, 30000);
  window.print();
}

function renderRecipe(recipe) {
  const tags = (recipe.tags ?? []).map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join("");
  const ingredients = (recipe.ingredients ?? []).map((ingredient) => `<li>${formatIngredient(ingredient)}</li>`).join("");
  const equipment = (recipe.equipment ?? []).map((item) => `<li>${escapeHtml(item)}</li>`).join("");
  const timing = new Map(calculateSchedule(recipe).map((item) => [item.id, item]));
  const steps = [...recipe.steps].sort((a, b) => timing.get(a.id).startMinutes - timing.get(b.id).startMinutes || timing.get(b.id).durationMinutes - timing.get(a.id).durationMinutes || a.title.localeCompare(b.title)).map((step, index) => `
    <li class="instruction-step">
      <span class="step-number">${String(index + 1).padStart(2, "0")}</span>
      <div><h3>${escapeHtml(step.title)}</h3><p>${escapeHtml(step.instructions)}</p>
        ${(timing.get(step.id).durationMinutes > 0) ? `<small>Duration ${formatMinutes(timing.get(step.id).durationMinutes)}</small>` : ""}
        ${step.notes ? `<p class="step-note">${escapeHtml(step.notes)}</p>` : ""}
        ${step.ingredients?.length ? `<p class="step-detail"><strong>Ingredients:</strong> ${step.ingredients.map(escapeHtml).join(", ")}</p>` : ""}
        ${step.equipment?.length ? `<p class="step-detail"><strong>Equipment:</strong> ${step.equipment.map(escapeHtml).join(", ")}</p>` : ""}
      </div>
    </li>`).join("");
  const metadata = recipe.metadata && Object.keys(recipe.metadata).length > 0
    ? `<details class="metadata"><summary>More details</summary><pre>${escapeHtml(JSON.stringify(recipe.metadata, null, 2))}</pre></details>`
    : "";
  app.innerHTML = `
    <a class="back-link" href="#/">← All recipes</a>
    <article>
      <header class="recipe-hero">
        <p class="eyebrow">${escapeHtml(recipe.author ?? "FROM THE COOKBOOK")}</p>
        <h1>${escapeHtml(recipe.title)}</h1>
        ${recipe.description ? `<p class="recipe-description">${escapeHtml(recipe.description)}</p>` : ""}
        <div class="recipe-meta">${recipe.servings ? `<span>${escapeHtml(recipe.servings)} servings</span>` : ""}${tags}</div>
        <div class="recipe-lifecycle-actions">
          <a class="recipe-manage-button" href="./builder/?recipe=${encodeURIComponent(recipe.id)}&source=${localRecipes.some((item) => item.id === recipe.id) ? "browser" : "project"}">Edit recipe</a>
          <button class="recipe-manage-button" type="button" data-action="export-one" data-recipe-id="${escapeHtml(recipe.id)}">Download JSON</button>
          <button class="recipe-manage-button" type="button" data-action="print-views" data-recipe-id="${escapeHtml(recipe.id)}" title="Open both views and all step details in print preview">Print / Save PDF</button>
          <button class="recipe-manage-button" type="button" data-action="export-views" data-recipe-id="${escapeHtml(recipe.id)}" aria-label="Download both timeline and ingredient table with step details">Download shareable views</button>
          ${localRecipes.some((item) => item.id === recipe.id) ? `<button class="recipe-manage-button danger" type="button" data-action="delete-local" data-recipe-id="${escapeHtml(recipe.id)}">Delete</button>` : ""}
        </div>
      </header>
      ${recipe.notes ? `<aside class="author-note"><span class="note-label">COOK'S NOTE</span><p>${escapeHtml(recipe.notes)}</p></aside>` : ""}
      ${renderScheduleViews(recipe)}
      <div class="recipe-columns">
        <section class="ingredients-panel"><p class="eyebrow">GATHER</p><h2>Ingredients</h2>
          ${ingredients ? `<ul class="ingredient-list">${ingredients}</ul>` : `<p class="muted">No ingredients listed.</p>`}
          ${equipment ? `<h3 class="subheading">Equipment</h3><ul class="equipment-list">${equipment}</ul>` : ""}
        </section>
        <section class="instructions-panel"><p class="eyebrow">MAKE IT</p><h2>Method</h2><ol class="instruction-list">${steps}</ol></section>
      </div>
      ${metadata}
    </article>`;
  app.querySelectorAll(".process-task input").forEach((checkbox) => checkbox.addEventListener("change", () => {
    checkbox.closest(".process-task").classList.toggle("is-done", checkbox.checked);
  }));
  app.querySelectorAll(".task-details-toggle").forEach((button) => button.addEventListener("click", () => {
    button.closest(".step-info").querySelector(".task-details-dialog").showModal();
  }));
  app.querySelectorAll(".task-details-dialog").forEach((dialog) => dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  }));
  const tablePanel = app.querySelector(".recipe-table-panel");
  const maximizeButton = app.querySelector(".table-maximize");
  const tableWrapper = app.querySelector(".recipe-table-scroll");
  const processTable = app.querySelector(".process-table");
  function fitMaximizedTable() {
    if (!tablePanel.classList.contains("is-maximized")) return;
    const headingHeight = tablePanel.querySelector(".section-heading").getBoundingClientRect().height;
    const hintHeight = tablePanel.querySelector(".process-table-hint").getBoundingClientRect().height;
    const availableWidth = Math.max(100, tablePanel.clientWidth - 48);
    const availableHeight = Math.max(100, tablePanel.clientHeight - headingHeight - hintHeight - 80);
    const naturalWidth = processTable.offsetWidth;
    const naturalHeight = processTable.offsetHeight;
    const scale = Math.min(1, availableWidth / naturalWidth, availableHeight / naturalHeight);
    processTable.style.transformOrigin = "top left";
    processTable.style.transform = `scale(${scale})`;
    tableWrapper.style.width = `${naturalWidth * scale}px`;
    tableWrapper.style.height = `${naturalHeight * scale}px`;
    tableWrapper.style.overflow = "hidden";
  }
  const closeMaximizedTable = () => maximizeButton.click();
  const onEscape = (event) => { if (event.key === "Escape" && tablePanel.classList.contains("is-maximized")) closeMaximizedTable(); };
  maximizeButton.addEventListener("click", () => {
    const maximized = tablePanel.classList.toggle("is-maximized");
    maximizeButton.setAttribute("aria-pressed", String(maximized));
    maximizeButton.title = maximized ? "Restore table size" : "Maximize table";
    maximizeButton.querySelector(".table-maximize-label").textContent = maximized ? "Restore" : "Maximize";
    document.body.classList.toggle("table-maximized", maximized);
    if (maximized) {
      requestAnimationFrame(fitMaximizedTable);
      window.addEventListener("resize", fitMaximizedTable);
      document.addEventListener("keydown", onEscape);
    } else {
      window.removeEventListener("resize", fitMaximizedTable);
      document.removeEventListener("keydown", onEscape);
      processTable.style.transform = "";
      processTable.style.transformOrigin = "";
      tableWrapper.style.width = "";
      tableWrapper.style.height = "";
      tableWrapper.style.overflow = "";
    }
  });
  const viewButtons = [...app.querySelectorAll(".view-button")];
  viewButtons.forEach((button) => button.addEventListener("click", () => {
    const selectedView = button.dataset.view;
    app.querySelector('[data-schedule-view="timeline"]').hidden = selectedView !== "timeline";
    app.querySelector('[data-schedule-view="table"]').hidden = selectedView !== "table";
    app.querySelector(".recipe-columns").hidden = selectedView === "table";
    viewButtons.forEach((item) => {
      const active = item === button;
      item.classList.toggle("is-active", active);
      item.setAttribute("aria-pressed", String(active));
    });
  }));
}

function route() {
  const match = window.location.hash.match(/^#\/recipes\/([^/]+)$/);
  if (!match) {
    renderIndex();
    filterRecipes(document.querySelector("#recipe-search").value);
    return;
  }
  const id = decodeURIComponent(match[1]);
  const recipe = recipes.find((item) => item.id === id);
  if (!recipe) {
    app.innerHTML = `<section class="error-state"><p class="eyebrow">NOT FOUND</p><h1>Recipe not found</h1><a class="back-link" href="#/">Return to all recipes</a></section>`;
    return;
  }
  try {
    renderRecipe(recipe);
  } catch (error) {
    app.innerHTML = `<section class="error-state"><h1>This recipe could not be displayed</h1><p>${escapeHtml(error.message)}</p><a class="back-link" href="#/">Return to all recipes</a></section>`;
  }
}

let shippedRecipes = [];
let localRecipes = readLocalRecipes();
let recipes = [];

function refreshRecipes() {
  localRecipes = readLocalRecipes();
  recipes = mergeRecipes(shippedRecipes, localRecipes);
}

function downloadJson(filename, data) {
  const blob = new Blob([`${JSON.stringify(data, null, 2)}\n`], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.hidden = true;
  document.body.append(link);
  link.click();
  setTimeout(() => link.remove(), 100);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadHtml(filename, html) {
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.hidden = true;
  document.body.append(link);
  link.click();
  setTimeout(() => link.remove(), 100);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function downloadShareableViews(recipe) {
  const response = await fetch("./styles.css");
  if (!response.ok) throw new Error(`Could not prepare the shareable view (${response.status}).`);
  const stylesheet = await response.text();
  downloadHtml(`${recipe.id}-views.html`, renderShareableHtml(recipe, stylesheet));
}

try {
  const response = await fetch("./recipes/manifest.json");
  if (!response.ok) {
    throw new Error(`Could not load the recipe index (${response.status}).`);
  }
  const manifest = await response.json();
  shippedRecipes = await Promise.all(manifest.recipes.map(async ({ id }) => {
    const recipeResponse = await fetch(`./recipes/${encodeURIComponent(id)}.json`);
    if (!recipeResponse.ok) {
      throw new Error(`Could not load recipe "${id}" (${recipeResponse.status}).`);
    }
    return recipeResponse.json();
  }));
  refreshRecipes();
  document.querySelector("#export-recipes").addEventListener("click", () => {
    downloadJson("my-recipes.json", { format: "personal-cookbook", version: 1, recipes });
  });
  document.querySelector("#import-recipes").addEventListener("change", async (event) => {
    const input = event.currentTarget;
    const [file] = input.files ?? [];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const incoming = Array.isArray(parsed) ? parsed : Array.isArray(parsed.recipes) ? parsed.recipes : [parsed.recipe ?? parsed];
      if (!incoming.length) throw new Error("The file contains no recipes.");
      const ids = new Set();
      incoming.forEach((recipe) => {
        const errors = validateRecipe(recipe);
        if (errors.length) throw new Error(errors.join(" "));
        if (ids.has(recipe.id)) throw new Error(`The file contains duplicate recipe id "${recipe.id}".`);
        ids.add(recipe.id);
      });
      const conflicts = incoming.filter((recipe) => localRecipes.some((local) => local.id === recipe.id));
      if (conflicts.length && !confirm(`Replace ${conflicts.length} matching recipe${conflicts.length === 1 ? "" : "s"} saved in this browser?`)) return;
      const next = new Map(localRecipes.map((recipe) => [recipe.id, recipe]));
      incoming.forEach((recipe) => next.set(recipe.id, recipe));
      writeLocalRecipes([...next.values()]);
      refreshRecipes();
      route();
      alert(`Imported ${incoming.length} recipe${incoming.length === 1 ? "" : "s"} to this browser.`);
    } catch (error) {
      alert(`Could not import recipes: ${error.message}`);
    } finally {
      input.value = "";
    }
  });
  app.addEventListener("click", (event) => {
    const button = event.target.closest("[data-action]");
    if (!button) return;
    const recipe = recipes.find((item) => item.id === button.dataset.recipeId);
    if (!recipe) return;
    if (button.dataset.action === "export-one") {
      downloadJson(`${recipe.id}.json`, recipe);
    } else if (button.dataset.action === "print-views") {
      printShareableViews(recipe);
    } else if (button.dataset.action === "export-views") {
      downloadShareableViews(recipe).catch((error) => alert(error.message));
    } else if (button.dataset.action === "delete-local") {
      if (!confirm(`Delete “${recipe.title}” from this browser?`)) return;
      writeLocalRecipes(localRecipes.filter((item) => item.id !== recipe.id));
      refreshRecipes();
      window.location.hash = "#/";
      route();
    }
  });
  document.querySelector("#recipe-search").addEventListener("input", (event) => {
    if (window.location.hash.startsWith("#/recipes/")) {
      window.location.hash = "#/";
      route();
    }
    filterRecipes(event.currentTarget.value);
  });
  window.addEventListener("storage", (event) => {
    if (event.key !== "personal-cookbook.recipes.v1") return;
    refreshRecipes();
    route();
  });
  window.addEventListener("hashchange", route);
  route();
} catch (error) {
  app.innerHTML = `<section class="error-state"><h1>Recipes could not be loaded</h1><p>${escapeHtml(error.message)}</p></section>`;
}
