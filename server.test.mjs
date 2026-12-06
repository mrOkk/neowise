import assert from "node:assert/strict";
import { once } from "node:events";
import { after, test } from "node:test";
import { topicLabels } from "./triage-topics.mjs";
import { parseModelOutput } from "./triage-validation.mjs";

// Let the OS allocate an available port for this test server.
process.env.PORT = "0";
// Exercise the application defaults regardless of the shell environment.
delete process.env.MODEL_TIMEOUT_MS;
delete process.env.MAX_BODY_BYTES;
const { server } = await import("./server.mjs");
after(() => new Promise((resolve, reject) => {
  server.close((error) => error ? reject(error) : resolve());
}));
if (!server.listening) await once(server, "listening");
const url = `http://127.0.0.1:${server.address().port}/api/triage`;
const mockDraft = "Спасибо за обращение. Уточним детали заявки.";
const manualReview = { status: "manual_review", topic: null, draft: null };
const maxBodyBytes = 16 * 1024;
const topicCases = [
  ["Когда будет доставка?", "delivery"],
  ["Какова стоимость заказа?", "pricing"],
  ["Есть ли гарантия?", "other"],
];

async function requestTriage(body) {
  const reply = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    duplex: "half",
    signal: AbortSignal.timeout(5_000),
  });
  return { status: reply.status, body: await reply.json() };
}

test("has an HTTP case for every configured topic", () => {
  const configuredTopics = new Set(Object.keys(topicLabels));
  const testedTopics = new Set(topicCases.map(([, topic]) => topic));
  const missing = [...configuredTopics].filter(topic => !testedTopics.has(topic));
  const extra = [...testedTopics].filter(topic => !configuredTopics.has(topic));
  assert.deepEqual(testedTopics, configuredTopics, [
    `Add HTTP cases for missing topics: ${missing.join(", ") || "none"}.`,
    `Update HTTP cases for topics no longer configured: ${extra.join(", ") || "none"}.`,
  ].join(" "));
});

for (const [text, topic] of topicCases) {
  test(`returns a draft for ${topic}`, async () => {
    const result = await requestTriage(JSON.stringify({ text }));
    assert.equal(result.status, 200);
    assert.deepEqual(result.body, {
      status: "ready",
      topic,
      draft: mockDraft,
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

function requestBodyOfSize(bytes) {
  const prefix = '{"text":"я';
  const suffix = '"}';
  return Buffer.from(prefix + "a".repeat(bytes - Buffer.byteLength(prefix + suffix)) + suffix);
}

test("accepts a streamed request at the body size limit", async () => {
  const body = requestBodyOfSize(maxBodyBytes);
  async function* chunks() {
    yield body.subarray(0, 8_192);
    yield body.subarray(8_192);
  }

  assert.deepEqual(await requestTriage(chunks()), {
    status: 200,
    body: { status: "ready", topic: "other", draft: mockDraft },
  });
});

test("returns 413 for a streamed request one byte over the body size limit", async () => {
  const body = requestBodyOfSize(maxBodyBytes + 1);
  async function* chunks() {
    yield body.subarray(0, maxBodyBytes);
    yield body.subarray(maxBodyBytes);
  }

  assert.deepEqual(await requestTriage(chunks()), {
    status: 413,
    body: { status: "payload_too_large" },
  });
});

test("rejects a model topic outside the configured list", () => {
  const output = JSON.stringify({ topic: "unconfigured_topic", draft: mockDraft });
  assert.equal(parseModelOutput(output), null);
});

for (const text of ["[timeout]", "[error]", "[bad-json]", "[bad-topic]", "[empty-draft]"]) {
  test(`returns manual review for ${text}`, async () => {
    const startedAt = performance.now();
    assert.deepEqual(await requestTriage(JSON.stringify({ text })), {
      status: 200,
      body: manualReview,
    });
    if (text === "[timeout]") {
      // Allow for HTTP and scheduling overhead while catching a wait for the 1.2 s mock.
      const elapsed = performance.now() - startedAt;
      assert.ok(elapsed < 1_100, `Timeout response took ${Math.round(elapsed)} ms`);
    }
  });
}
