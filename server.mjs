import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { classify } from "./mock-ai.mjs";
import { parseModelOutput, parseTriageInput } from "./triage-validation.mjs";

const assets = new Map([
  ["/", {
    content: await readFile(new URL("./index.html", import.meta.url)),
    contentType: "text/html; charset=utf-8",
  }],
  ["/triage-topics.mjs", {
    content: await readFile(new URL("./triage-topics.mjs", import.meta.url)),
    contentType: "text/javascript; charset=utf-8",
  }],
]);

const modelTimeoutMs = Number(process.env.MODEL_TIMEOUT_MS ?? 300);
const maxBodyBytes = Number(process.env.MAX_BODY_BYTES ?? 16 * 1024);
if (!Number.isInteger(modelTimeoutMs) || modelTimeoutMs < 1 || modelTimeoutMs > 2_147_483_647) {
  throw new Error("MODEL_TIMEOUT_MS must be an integer between 1 and 2147483647");
}
if (!Number.isSafeInteger(maxBodyBytes) || maxBodyBytes < 1) {
  throw new Error("MAX_BODY_BYTES must be a positive integer");
}

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

async function handleTriage(request, response) {
  const chunks = [];
  let bodyBytes = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bodyBytes += chunk.length;
    if (bodyBytes > maxBodyBytes) {
      response.setHeader("Connection", "close");
      return json(response, 413, { status: "payload_too_large" });
    }
    chunks.push(chunk);
  }

  const text = parseTriageInput(Buffer.concat(chunks, bodyBytes).toString("utf8"));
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
  const asset = assets.get(request.url);
  if (request.method === "GET" && asset) {
    response.writeHead(200, { "Content-Type": asset.contentType });
    response.end(asset.content);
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
