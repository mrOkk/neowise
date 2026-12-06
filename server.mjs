import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { classify } from "./mock-ai.mjs";
import { parseModelOutput, parseTriageInput } from "./triage-validation.mjs";

const html = await readFile(new URL("./index.html", import.meta.url));
const modelTimeoutMs = 300;

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

async function handleTriage(request, response) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);

  const text = parseTriageInput(Buffer.concat(chunks).toString("utf8"));
  if (text === null) {
    return json(response, 400, { status: "invalid_input" });
  }

  let result;
  try {
    const output = await classify(text, { signal: AbortSignal.timeout(modelTimeoutMs) });
    result = parseModelOutput(output);
  } catch {
    // A timeout or provider error leaves no usable result.
  }

  if (result) {
    return json(response, 200, { status: "ready", ...result });
  }

  return json(response, 200, { status: "manual_review", topic: null, draft: null });
}

export const server = createServer(async (request, response) => {
  if (request.method === "GET" && request.url === "/") {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(html);
    return;
  }
  if (request.method !== "POST" || request.url !== "/api/triage") {
    return json(response, 404, { status: "not_found" });
  }
  try {
    await handleTriage(request, response);
  } catch {
    json(response, 500, { status: "server_error" });
  }
}).listen(Number(process.env.PORT || 3000), "127.0.0.1");
