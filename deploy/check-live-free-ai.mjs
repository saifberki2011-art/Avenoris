/* LIVE free-AI check. This file makes one real call to the keyless free
   provider and prints what came back. It is deliberately not part of
   `bun run check`, because the suite must not depend on the internet.

   Run: bun deploy/check-live-free-ai.mjs
   It sends a harmless prompt, no business data. */
import { createProviderRuntime } from "./tenant/providers.js";

const agent = {
  id: "sales",
  name: "Sales Agent",
  role: "Sales",
  systemPrompt: "Answer in one short sentence. Do not invent facts.",
  config: {},
};

const started = Date.now();
const { resolved, runtime } = createProviderRuntime({ env: {} });
const active = resolved.usable[0] || null;
if (!active) {
  console.error("FAIL no free provider is ready:", resolved.missing);
  process.exit(1);
}

try {
  const result = await runtime.execute({
    agent,
    prompt: "Reply with one friendly sentence that confirms a small barbershop received a new appointment question.",
  });
  console.log(
    JSON.stringify(
      {
        ok: true,
        provider: result.provider,
        model: result.model,
        latencyMs: Date.now() - started,
        usage: result.usage,
        costMicros: result.costMicros,
        output: result.output,
      },
      null,
      2,
    ),
  );
} catch (error) {
  console.error(
    JSON.stringify(
      {
        ok: false,
        code: error.code || "UNKNOWN",
        status: error.status || null,
        retryable: Boolean(error.retryable),
        message: error.message,
        attempts: error.attempts || [],
      },
      null,
      2,
    ),
  );
  process.exit(1);
}
