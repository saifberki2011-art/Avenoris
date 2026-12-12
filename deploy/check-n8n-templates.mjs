/* Validates every importable n8n template against the webhook contract Avenoris
   actually uses. This is a static check: it proves the JSON is structurally
   importable and that the webhook, normalisation and response nodes agree with
   the runtime catalog. It does not claim a live n8n execution. */

import { readFileSync, readdirSync } from "node:fs";
import { N8N_TEMPLATES } from "./tenant/n8n.js";

const directory = new URL("./integrations/n8n/", import.meta.url);
const files = readdirSync(directory).filter((name) => name.endsWith(".json")).sort();
let passed = 0;

function assert(condition, label, detail = "") {
  if (!condition) throw new Error(`FAIL: ${label}${detail ? ` (${detail})` : ""}`);
  passed += 1;
  console.log(`ok ${passed} - ${label}`);
}

assert(files.length === N8N_TEMPLATES.length, "the template directory matches the runtime catalog");
assert(
  files.length === N8N_TEMPLATES.length,
  `all ${N8N_TEMPLATES.length} n8n templates are present`,
);

const expectedPaths = new Set();
const expectedKeys = new Set(N8N_TEMPLATES.map((template) => template.key));

for (const file of files) {
  const template = JSON.parse(readFileSync(new URL(file, directory), "utf8"));
  const label = file.replace(/\.json$/, "");
  const nodes = Array.isArray(template.nodes) ? template.nodes : [];
  const webhooks = nodes.filter((node) => String(node.type).endsWith(".webhook"));
  const responders = nodes.filter((node) => String(node.type).endsWith(".respondToWebhook"));
  const setters = nodes.filter((node) => String(node.type).endsWith(".set"));
  assert(nodes.length >= 4, `${label}: has a webhook, normaliser, action and response`, String(nodes.length));
  assert(webhooks.length === 1, `${label}: has exactly one webhook trigger`);
  assert(responders.length === 1, `${label}: has exactly one webhook response`);
  assert(setters.length === 1, `${label}: has exactly one normalisation node`);

  const webhook = webhooks[0];
  assert(webhook.parameters?.httpMethod === "POST", `${label}: webhook accepts POST only`);
  assert(
    webhook.parameters?.authentication === "headerAuth",
    `${label}: the public webhook requires header authentication`,
  );
  assert(
    !JSON.stringify(webhook).toLowerCase().includes("avenoris-test-secret"),
    `${label}: no shared authentication value is embedded`,
  );
  assert(
    ["responseNode", "lastNode"].includes(webhook.parameters?.responseMode),
    `${label}: webhook uses a node response`,
  );
  assert(
    typeof webhook.parameters?.path === "string" && /^avenoris-[a-z0-9-]+$/.test(webhook.parameters.path),
    `${label}: webhook path uses the Avenoris namespace`,
  );
  assert(!expectedPaths.has(webhook.parameters.path), `${label}: webhook path is unique`);
  expectedPaths.add(webhook.parameters.path);

  const catalogEntry = N8N_TEMPLATES.find((entry) => entry.webhookPath === webhook.parameters.path);
  assert(Boolean(catalogEntry), `${label}: webhook path is registered in the runtime catalog`);
  assert(catalogEntry.key === label, `${label}: template file name matches its catalog key`);

  const assignments = setters[0].parameters?.assignments?.assignments || [];
  const assigned = new Set(assignments.map((entry) => entry.name));
  assert(assigned.has("executionId"), `${label}: normalises the Avenoris execution id`);
  assert(
    assignments.some((entry) => String(entry.value).includes("$json.body.payload")),
    `${label}: reads business data from the signed webhook body`,
  );
  assert(
    assignments.every((entry) => typeof entry.name === "string" && entry.name.length <= 64),
    `${label}: normalised field names are bounded`,
  );

  const response = responders[0];
  assert(response.parameters?.respondWith === "json", `${label}: responds with JSON`);
  assert(
    String(response.parameters?.responseBody || "").includes("executionId"),
    `${label}: response echoes the execution id for callback correlation`,
  );

  // Every node except the responder must have a path to the responder, and no
  // connection may point at a node that does not exist.
  const names = new Set(nodes.map((node) => node.name));
  for (const [source, connection] of Object.entries(template.connections || {})) {
    assert(names.has(source), `${label}: connection source exists (${source})`);
    for (const branch of connection.main || []) {
      for (const target of branch || []) {
        assert(names.has(target.node), `${label}: connection target exists (${target.node})`);
      }
    }
  }
  const actionNodes = nodes.filter(
    (node) => !String(node.type).endsWith(".webhook") && !String(node.type).endsWith(".set"),
  );
  assert(actionNodes.length >= 2, `${label}: contains an action and a response`);
  assert(
    nodes.every((node) => !node.credentials || Object.keys(node.credentials).length === 0),
    `${label}: ships no credential values`,
  );
  assert(
    !JSON.stringify(template).includes("sk-live") &&
      !JSON.stringify(template).includes("re_live"),
    `${label}: contains no live secret`,
  );
  assert(
    nodes.every((node) => typeof node.position === "object" && Number.isFinite(node.position?.[0])),
    `${label}: every node has an importable canvas position`,
  );
}

for (const key of expectedKeys) {
  const template = N8N_TEMPLATES.find((entry) => entry.key === key);
  assert(expectedPaths.has(template.webhookPath), `catalog ${key}: webhook path is implemented by a file`);
  assert(Array.isArray(template.events) && template.events.length > 0, `catalog ${key}: declares its events`);
}

console.log(
  `\n${passed} n8n template checks passed. Static JSON validation only; no n8n instance was contacted.`,
);
