/* Reads the free-tier limits that Groq reports for this account and model.
   One minimal chat request is sent. It prints response headers and usage only;
   the API key is never printed, logged or included in an error. */
import { readFileSync } from "node:fs";

const keyFile = process.argv[2] || "secrets/Groq API key";
const model = process.argv[3] || "openai/gpt-oss-20b";
let raw = readFileSync(keyFile, "utf8").trim();
/* Accept both a bare key and a `GROQ_API_KEY=...` line. */
const assignment = /^(?:export\s+)?GROQ_API_KEY\s*=\s*(.+)$/m.exec(raw);
if (assignment) raw = assignment[1].trim().replace(/^["']|["']$/g, "");
const key = raw;
if (!key) {
  console.error("No Groq key found in the file.");
  process.exit(1);
}

async function call(path, init = {}) {
  const response = await fetch(`https://api.groq.com${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${key}`,
      accept: "application/json",
      ...(init.body ? { "content-type": "application/json" } : {}),
      ...(init.headers || {}),
    },
  });
  const text = await response.text();
  return { status: response.status, headers: response.headers, text };
}

const models = await call("/openai/v1/models");
console.log(`models_status=${models.status}`);
if (models.status === 200) {
  const payload = JSON.parse(models.text);
  const ids = (payload.data || []).map((row) => row.id).filter(Boolean);
  console.log(`models_count=${ids.length}`);
  console.log(`model_listed=${ids.includes(model)}`);
  console.log(`models_sample=${ids.slice(0, 40).join(",")}`);
} else {
  console.log(`models_error=${models.text.slice(0, 300).replace(/\s+/g, " ")}`);
}

const chat = await call("/openai/v1/chat/completions", {
  method: "POST",
  body: JSON.stringify({
    model,
    messages: [
      { role: "system", content: "Answer with one word." },
      { role: "user", content: "Reply OK." },
    ],
    max_tokens: 1,
    temperature: 0,
    stream: false,
  }),
});
const headerNames = [
  "retry-after",
  "x-ratelimit-limit-requests",
  "x-ratelimit-limit-tokens",
  "x-ratelimit-remaining-requests",
  "x-ratelimit-remaining-tokens",
  "x-ratelimit-reset-requests",
  "x-ratelimit-reset-tokens",
];
console.log(`chat_status=${chat.status}`);
for (const name of headerNames) {
  console.log(`${name}=${chat.headers.get(name) || ""}`);
}
try {
  const payload = JSON.parse(chat.text);
  console.log(`usage=${JSON.stringify(payload.usage || null)}`);
  if (payload.error) {
    console.log(`error=${JSON.stringify(payload.error).slice(0, 300)}`);
  }
} catch {
  console.log(`body=${chat.text.slice(0, 300).replace(/\s+/g, " ")}`);
}
