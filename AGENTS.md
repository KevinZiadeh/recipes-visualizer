# Agent guide

## Project shape

- `public/` is the static cookbook served at the site root.
- `public/recipes/*.json` are the shipped recipes; `public/recipes/manifest.json` is their index.
- `public/shared/recipe-model.js` owns recipe validation and schedule calculation. Keep the public view and builder consistent with this shared model.
- `public/shared/recipe-storage.js` owns the browser-local recipe storage key and merge behavior. Do not silently change the key or discard browser-saved recipes when updating storage behavior.
- `local-builder/` is the recipe editor. It supports both timeline and ingredient-table editing.
- `server.mjs` serves the local app and writes project recipes through its local API. GitHub Pages is static and cannot write project files.
- `.github/workflows/pages.yml` assembles the Pages site and runs tests and recipe validation before deployment.

## Recipe data rules

- Keep `schemaVersion` at `1` unless implementing an explicit migration path.
- Recipe and step ids are lowercase hyphenated slugs. Recipe ids must match the JSON filename and manifest entry.
- Every recipe has a title and at least one valid step; every step has a unique id, title, and instructions.
- Omitted `dependsOn` means "depends on the preceding step"; an empty array means the step can start independently. Preserve this distinction in editors and serializers.
- Use `durationMinutes` for new or edited step durations. The schedule model supports legacy `prepMinutes`/`cookMinutes` values for compatibility.
- Keep manifest entries synchronized with shipped JSON files. Never add browser-local recipes to the shipped manifest.

## UI and deployment constraints

- The local server's Content Security Policy blocks inline JavaScript. Put behavior in external `.js` modules; do not add inline scripts or event-handler attributes.
- The public site is also deployed below a GitHub Pages project path. Keep asset and navigation URLs relative where needed, and retain the `_site/builder` packaging in the Pages workflow.
- Keep timeline/table view controls, recipe dialogs, import/export, and local recipe lifecycle behavior working together. Escape user-provided text before inserting it into HTML and preserve keyboard-accessible labels and controls.
- Avoid adding dependencies unless the project genuinely needs them; currently it uses only Node.js built-ins.

## Before finishing changes

Run the relevant checks from the repository root:

```sh
npm test
npm run validate
```

For JavaScript module changes, also run `node --check` on the changed scripts. If a browser UI is changed and the local server is available, check the affected public and builder flows in the browser, including the browser console.
