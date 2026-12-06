import assert from "node:assert/strict";
import { once } from "node:events";
import { after, test } from "node:test";

// Let the OS allocate an available port for this test server.
process.env.PORT = "0";
const { server } = await import("./server.mjs");
after(() => new Promise((resolve, reject) => {
  server.close((error) => error ? reject(error) : resolve());
}));
if (!server.listening) await once(server, "listening");
const url = `http://127.0.0.1:${server.address().port}/api/triage`;

async function requestTriage(body) {
  const reply = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    signal: AbortSignal.timeout(5_000),
  });
  return { status: reply.status, body: await reply.json() };
}

for (const [text, topic] of [
  ["Когда будет доставка?", "delivery"],
  ["Какова стоимость заказа?", "pricing"],
  ["Есть ли гарантия?", "other"],
]) {
  test(`returns a draft for ${topic}`, async () => {
    const result = await requestTriage(JSON.stringify({ text }));
    assert.equal(result.status, 200);
    assert.deepEqual(result.body, {
      status: "ready",
      topic,
      draft: "Спасибо за обращение. Уточним детали заявки.",
    });
  });
}

for (const [name, body] of [
  ["an empty body", ""],
  ["malformed JSON", "{"],
  ["null JSON", "null"],
  ["a missing text field", "{}"],
  ["a non-string text field", '{"text":42}'],
  ["an empty string", '{"text":""}'],
  ["a whitespace-only string", '{"text":"  "}'],
]) {
  test(`rejects ${name}`, async () => {
    assert.deepEqual(await requestTriage(body), {
      status: 400,
      body: { status: "invalid_input" },
    });
  });
}

for (const text of ["[timeout]", "[error]", "[bad-json]", "[bad-topic]", "[empty-draft]"]) {
  test(`returns manual review for ${text}`, async () => {
    const startedAt = performance.now();
    assert.deepEqual(await requestTriage(JSON.stringify({ text })), {
      status: 200,
      body: { status: "manual_review", topic: null, draft: null },
    });
    if (text === "[timeout]") {
      // Allow for HTTP and scheduling overhead while catching a wait for the 1.2 s mock.
      const elapsed = performance.now() - startedAt;
      assert.ok(elapsed < 1_100, `Timeout response took ${Math.round(elapsed)} ms`);
    }
  });
}
