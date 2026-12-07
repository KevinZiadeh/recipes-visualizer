# Personal Cookbook

A small, Git-backed recipe collection with a public cookbook and a browser-based recipe editor. Recipes included with the project are JSON files committed to the repository. Visitors can also create personal recipes that stay in their browser.

## Run locally

Requires Node.js 20 or newer. The project has no third-party runtime dependencies.

```sh
npm start
```

Open the public cookbook at <http://127.0.0.1:4173/> and the builder at <http://127.0.0.1:4173/builder/>. The server binds to loopback only. `PORT` can be set to use a different local port.

In the builder, choose **Save to this browser** for a private recipe or **Save JSON to project** to write a recipe into `public/recipes/` and update its manifest entry. Project saves are available only when using the local server. Review and commit those JSON changes to publish them.

The builder has two editing views: a draggable/resizable timeline and an ingredient-by-step table. Both edit the same recipe steps. The public cookbook presents each recipe as a timeline or ingredient/action table.

## Personal recipes and lifecycle

Recipes saved from the public cookbook or builder are kept in browser `localStorage`; they are not uploaded or synchronized. They remain on that browser until deleted or browser site data is cleared. Export a backup if you want to keep them or move them to another device.

The cookbook navigation supports:

- **Add recipe** to open the builder.
- **Edit recipe** for a recipe saved in this browser or a shipped project recipe.
- **Download JSON** for one recipe.
- **Print / Save PDF** to open a print-ready layout with both schedule views and expanded step details; choose Save as PDF in the browser print dialog.
- **Download shareable views** for a self-contained HTML file with the timeline, ingredient table, and expanded step details. Open it locally to share or print.
- **Export library** to download browser recipes in a versioned cookbook envelope.
- **Import** from a recipe JSON object, an array of recipes, or an exported cookbook envelope. Matching browser-saved recipes require confirmation before they are replaced.
- **Delete** for browser-saved recipes. Shipped project recipes are not deleted from the public site through the browser.

Browser changes to a shipped recipe are local overrides and do not modify the repository copy. Browser storage is device- and browser-specific; it is not a substitute for committing project recipe files.

## Recipe files and format

Shipped recipe files live in `public/recipes/`. Add each recipe to `public/recipes/manifest.json` with its id, title, and optional description/tags. The id must match the JSON filename (without `.json`) and the recipe's own id. The validator reports missing files and unlisted recipe files.

Schema version is `1`. A recipe includes a lowercase hyphenated `id`, a `title`, and at least one step. Optional top-level fields include `description`, `author`, positive `servings`, string `tags`, `notes`, object `metadata`, `ingredients`, and `equipment`. Ingredients can be strings or objects with a `name`, optional `amount`, `unit`, and `notes`; amounts may be numbers or free-form strings such as `"1/2"`.

Each step requires a unique lowercase hyphenated `id`, `title`, and `instructions`. Optional fields include `durationMinutes`, `dependsOn` (step ids), `startAtMinute`, `ingredients`, `equipment`, and `notes`. If `dependsOn` is omitted, the step depends on the previous step; `dependsOn: []` makes it independent. Steps start when their dependencies have finished, but no earlier than `startAtMinute`. Cycles, unknown dependencies, invalid durations, and malformed recipe data fail validation. For new recipes, use `durationMinutes`; legacy `prepMinutes` and `cookMinutes` values can still be read by the schedule model.

Example:

```json
{
  "schemaVersion": 1,
  "id": "simple-soup",
  "title": "Simple Soup",
  "ingredients": [{ "name": "Water", "amount": 1, "unit": "L" }],
  "equipment": ["Pot"],
  "steps": [
    {
      "id": "heat-water",
      "title": "Heat the water",
      "instructions": "Bring the water to a simmer.",
      "durationMinutes": 8,
      "dependsOn": [],
      "ingredients": ["Water"],
      "equipment": ["Pot"]
    }
  ]
}
```

## Validate and test

```sh
npm test
npm run validate
```

`npm test` runs the scheduling and recipe-model tests. `npm run validate` checks every shipped recipe against the manifest and schema. GitHub Actions runs both checks for pull requests targeting `main` or `master` and before deployment.

## Publish with GitHub Pages

1. Push the repository to GitHub.
2. In repository **Settings > Pages**, choose **GitHub Actions** as the deployment source.
3. Push to `main` or `master`, or manually run **Validate and deploy recipe site** from either deployment branch.

The workflow publishes `public/` and copies `local-builder/` to `/builder/`. The public builder can still save personal recipes in browser storage, but project-file saves require the local server and are intentionally unavailable on the static hosted site.
