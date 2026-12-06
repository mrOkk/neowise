import { topicLabels } from "./triage-topics.mjs";

const topics = new Set(Object.keys(topicLabels));

function parseJson(source) {
  try {
    return JSON.parse(source);
  } catch {
    return null;
  }
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

export function parseTriageInput(source) {
  const text = parseJson(source)?.text;
  return isNonEmptyString(text) ? text : null;
}

export function parseModelOutput(source) {
  const { topic, draft } = parseJson(source) ?? {};
  if (!topics.has(topic) || !isNonEmptyString(draft)) {
    return null;
  }

  return { topic, draft };
}
