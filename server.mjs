import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { validateRecipe } from "./public/shared/recipe-model.js";

const root = fileURLToPath(new URL(".", import.meta.url));
const publicDirectory = resolve(root, "public");
const builderDirectory = resolve(root, "local-builder");
const recipesDirectory = resolve(publicDirectory, "recipes");
const port = Number(process.env.PORT ?? 4173);
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

function sendJson(response, status, value) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(JSON.stringify(value));
}

async function readManifest() {
  const contents = await readFile(resolve(recipesDirectory, "manifest.json"), "utf8");
  const manifest = JSON.parse(contents);
  if (!manifest || !Array.isArray(manifest.recipes)) {
    throw new Error("Recipe manifest must contain a recipes array.");
  }
  for (const recipe of manifest.recipes) {
    if (!recipe || typeof recipe.id !== "string" || !slugPattern.test(recipe.id)) {
      throw new Error("Recipe manifest contains an invalid recipe id.");
    }
  }
  return manifest;
}

async function readRecipe(id) {
  const contents = await readFile(resolve(recipesDirectory, `${id}.json`), "utf8");
  return JSON.parse(contents);
}

async function readRequestBody(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 1024 * 1024) {
      const error = new Error("Recipe data exceeds the 1 MiB request limit.");
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const error = new Error("Request body must be valid JSON.");
    error.statusCode = 400;
    throw error;
  }
}

async function handleApi(request, response, pathname) {
  if (request.method === "GET" && pathname === "/api/recipes") {
    const manifest = await readManifest();
    const recipes = await Promise.all(manifest.recipes.map(({ id }) => readRecipe(id)));
    sendJson(response, 200, recipes);
    return;
  }

  const match = pathname.match(/^\/api\/recipes\/([^/]+)$/);
  if (!match || !slugPattern.test(match[1])) {
    sendJson(response, 404, { error: "Recipe endpoint not found." });
    return;
  }

  const id = match[1];
  if (request.method === "GET") {
    try {
      sendJson(response, 200, await readRecipe(id));
    } catch (error) {
      if (error.code === "ENOENT") {
        sendJson(response, 404, { error: `Recipe "${id}" was not found.` });
        return;
      }
      throw error;
    }
    return;
  }

  if (request.method !== "PUT") {
    response.writeHead(405, { Allow: "GET, PUT" });
    response.end();
    return;
  }

  const recipe = await readRequestBody(request);
  if (!recipe || recipe.id !== id) {
    sendJson(response, 400, { error: "The recipe id must match the request URL." });
    return;
  }

  const errors = validateRecipe(recipe);
  if (errors.length > 0) {
    sendJson(response, 422, { error: "Recipe validation failed.", details: errors });
    return;
  }

  await mkdir(recipesDirectory, { recursive: true });
  await writeFile(resolve(recipesDirectory, `${id}.json`), `${JSON.stringify(recipe, null, 2)}\n`, "utf8");

  const manifest = await readManifest();
  const entry = {
    id: recipe.id,
    title: recipe.title,
    ...(recipe.description ? { description: recipe.description } : {}),
    ...(recipe.tags?.length ? { tags: recipe.tags } : {}),
  };
  const recipes = manifest.recipes.filter((item) => item.id !== id);
  recipes.push(entry);
  recipes.sort((first, second) => first.title.localeCompare(second.title));
  await writeFile(resolve(recipesDirectory, "manifest.json"), `${JSON.stringify({ recipes }, null, 2)}\n`, "utf8");
  sendJson(response, 200, { saved: true, recipe: entry });
}

async function serveStatic(response, pathname, method) {
  let baseDirectory = publicDirectory;
  let relativePath = pathname.replace(/^\/+/, "");

  if (pathname === "/builder" || pathname.startsWith("/builder/")) {
    baseDirectory = builderDirectory;
    relativePath = pathname.replace(/^\/builder\/?/, "");
  }

  let decodedPath;
  try {
    decodedPath = decodeURIComponent(relativePath);
  } catch {
    response.writeHead(400);
    response.end("Invalid URL path.");
    return;
  }

  const requestedPath = decodedPath === "" ? "index.html" : decodedPath;
  const filePath = resolve(baseDirectory, requestedPath);
  if (filePath !== baseDirectory && !filePath.startsWith(`${baseDirectory}${sep}`)) {
    response.writeHead(403);
    response.end("Forbidden.");
    return;
  }

  try {
    const contentType = mimeTypes[extname(filePath).toLowerCase()] ?? "application/octet-stream";
    const contents = await readFile(filePath);
    response.writeHead(200, {
      "Content-Type": contentType,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'",
    });
    response.end(method === "HEAD" ? undefined : contents);
  } catch (error) {
    if (error.code === "ENOENT") {
      response.writeHead(404);
      response.end("Not found.");
      return;
    }
    throw error;
  }
}

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
    if (url.pathname.startsWith("/api/")) {
      await handleApi(request, response, url.pathname);
      return;
    }
    if (url.pathname === "/builder") {
      response.writeHead(308, { Location: "/builder/" });
      response.end();
      return;
    }
    if (url.pathname === "/favicon.ico") {
      response.writeHead(308, { Location: "/favicon.svg" });
      response.end();
      return;
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { Allow: "GET, HEAD" });
      response.end();
      return;
    }
    await serveStatic(response, url.pathname, request.method);
  } catch (error) {
    console.error("Request failed:", error);
    if (!response.headersSent) {
      sendJson(response, error.statusCode ?? 500, {
        error: error.statusCode ? error.message : "The request could not be completed.",
      });
    } else {
      response.destroy(error);
    }
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Recipe site: http://127.0.0.1:${port}/`);
  console.log(`Local builder: http://127.0.0.1:${port}/builder/`);
});

server.on("error", (error) => {
  console.error("Recipe server failed to start:", error);
  process.exitCode = 1;
});
