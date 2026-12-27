import { randomUUID } from "node:crypto";
import { watch } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createOperationsDatabase, OperationError } from "./database/operations.mjs";
import { allowsOperation, endSession, startSession, stateFor, viewerFor } from "./database/demo-accounts.mjs";

const root = fileURLToPath(new URL("./dist/", import.meta.url));
const host = "127.0.0.1";
const port = Number(process.env.HM_PREVIEW_PORT ?? 8769);
const databasePath = process.env.HM_DEMO_DATABASE ?? fileURLToPath(new URL("./data/operations.sqlite", import.meta.url));
const operations = createOperationsDatabase(databasePath);
const runId = randomUUID();
const connections = new Set();
let revision = 0;
let reloadTimer;

const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml"
};

const reloadScript = `(() => {
  const loadedRevision = document.currentScript.dataset.previewRevision;
  const events = new EventSource("/_preview/events");
  events.addEventListener("revision", (event) => {
    if (event.data !== loadedRevision) {
      events.close();
      window.location.reload();
    }
  });
  events.addEventListener("operations", () => window.dispatchEvent(new Event("hm:operations")));
})();`;

function currentRevision() {
  return `${runId}-${revision}`;
}

function sendRevision(response) {
  response.write(`event: revision\ndata: ${currentRevision()}\n\n`);
}

function sendOperations(response, state) {
  response.write(`event: operations\ndata: ${state.revision}\n\n`);
}

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" }).end(JSON.stringify(body));
}

async function readCommand(request) {
  if (request.headers["content-type"]?.split(";")[0].trim() !== "application/json") {
    throw new OperationError("invalid", 415);
  }
  let bytes = 0;
  const chunks = [];
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > 16384) {
      request.resume();
      throw new OperationError("invalid", 413);
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new OperationError("invalid");
  }
}

function isLocalOrigin(request) {
  const allowed = [`${host}:${port}`, `localhost:${port}`];
  return allowed.includes(request.headers.host) &&
    (!request.headers.origin || request.headers.origin === `http://${request.headers.host}`);
}

async function handleSession(request, response) {
  if (!isLocalOrigin(request)) return json(response, 403, { error: "forbidden" });
  try {
    if (request.method === "GET") return json(response, 200, { viewer: viewerFor(request) });
    if (request.method === "DELETE") {
      endSession(request, response);
      return json(response, 200, { viewer: null });
    }
    if (request.method === "POST") {
      const data = await readCommand(request);
      const viewer = startSession(request, response, data?.profile);
      return viewer ? json(response, 200, { viewer }) : json(response, 400, { error: "invalid-account" });
    }
    response.setHeader("Allow", "GET, POST, DELETE");
    return json(response, 405, { error: "invalid" });
  } catch (error) {
    if (error instanceof OperationError) return json(response, error.status, { error: error.message });
    console.error(error);
    return json(response, 500, { error: "unavailable" });
  }
}

async function handleOperations(request, response) {
  if (!isLocalOrigin(request)) return json(response, 403, { error: "forbidden" });
  const viewer = viewerFor(request);
  if (!viewer) return json(response, 401, { error: "signed-out" });
  if (request.method === "GET") return json(response, 200, { viewer, ...stateFor(operations.snapshot(), viewer) });
  if (request.method !== "POST") {
    response.setHeader("Allow", "GET, POST");
    return json(response, 405, { error: "invalid" });
  }
  try {
    const command = await readCommand(request);
    const activeViewer = viewerFor(request);
    if (!activeViewer) return json(response, 401, { error: "signed-out" });
    if (!allowsOperation(activeViewer, command)) return json(response, 403, { error: "forbidden" });
    const { id, changed, state } = operations.execute(command, activeViewer.id);
    json(response, 200, { id, state: stateFor(state, activeViewer) });
    if (changed) for (const connection of connections) sendOperations(connection, state);
  } catch (error) {
    if (error instanceof OperationError) return json(response, error.status, { error: error.message, state: stateFor(operations.snapshot(), viewer) });
    console.error(error);
    json(response, 500, { error: "unavailable" });
  }
}

const watcher = watch(root, { recursive: true }, () => {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => {
    revision += 1;
    for (const connection of connections) sendRevision(connection);
  }, 125);
});

const keepAlive = setInterval(() => {
  for (const connection of connections) connection.write(": heartbeat\n\n");
}, 15000);

const server = createServer(async (request, response) => {
  response.setHeader("Cache-Control", "no-store");

  let pathname;
  try {
    pathname = decodeURIComponent(new URL(request.url, `http://${host}:${port}`).pathname);
  } catch {
    response.writeHead(400).end();
    return;
  }

  if (pathname === "/api/operations") return handleOperations(request, response);
  if (pathname === "/api/demo-session") return handleSession(request, response);

  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { Allow: "GET, HEAD" }).end();
    return;
  }

  if (pathname === "/_preview/events" && request.method === "GET") {
    response.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
    response.write("retry: 1000\n\n");
    connections.add(response);
    response.on("close", () => connections.delete(response));
    sendRevision(response);
    sendOperations(response, operations.snapshot());
    return;
  }
  if (pathname === "/_preview/reload.js") {
    response.writeHead(200, { "Content-Type": types[".js"] }).end(reloadScript);
    return;
  }

  const file = resolve(root, pathname === "/" ? "index.html" : `.${pathname}`);
  const relativeFile = relative(root, file);
  if (!relativeFile || relativeFile === ".." || relativeFile.startsWith(`..${sep}`) || isAbsolute(relativeFile)) {
    response.writeHead(404).end();
    return;
  }

  try {
    const extension = extname(file);
    const content = await readFile(file);
    const body = extension === ".html"
      ? content.toString("utf8").replace("</head>", `  <script src="/_preview/reload.js" data-preview-revision="${currentRevision()}" defer></script>\n</head>`)
      : content;
    response.writeHead(200, { "Content-Type": types[extension] ?? "application/octet-stream" });
    response.end(request.method === "HEAD" ? undefined : body);
  } catch {
    response.writeHead(404).end();
  }
});

server.on("close", () => {
  watcher.close();
  clearTimeout(reloadTimer);
  clearInterval(keepAlive);
  operations.close();
});
server.listen(port, host, () => console.log(`H&M live preview: http://${host}:${port}/?preview=live#access`));
