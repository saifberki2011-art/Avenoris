/* Strict chat / agent separation checks.
   The dashboard chat is the owner's Claude coordinator. Agent work is
   free-only and must never reach Claude, even when the caller asks for paid
   access or names Anthropic explicitly. The transport is a fake; this file
   makes no network call. */
import {
  FREE_AGENT_PROVIDER_IDS,
  createProviderRuntime,
  resolveProviderChain,
} from "./tenant/providers.js";

let passed = 0;
function assert(condition, label) {
  if (!condition) throw new Error(`FAIL: ${label}`);
  passed += 1;
  console.log(`ok ${passed} - ${label}`);
}

const ANTHROPIC_ENV = {
  ANTHROPIC_API_KEY: "paid-key-that-must-not-be-used",
  ANTHROPIC_BASE_URL: "https://api.anthropic.test",
  ANTHROPIC_MODEL: "claude-sonnet-5",
};

/* ----------------------------------------------------------- chat may use Claude */

const chat = resolveProviderChain({}, { purpose: "chat" });
assert(chat.purpose === "chat" && chat.freeOnly === false, "chat is a separate chain");
assert(chat.requested === "anthropic", "the dashboard chat defaults to Claude");

const chatBlocked = resolveProviderChain(ANTHROPIC_ENV, { purpose: "chat" });
assert(chatBlocked.configured === false, "Claude without a run approval is not usable");
assert(chatBlocked.paidApprovalRequired === true, "the chat reports the approval requirement");
assert(chatBlocked.blockedProviders.includes("anthropic"), "the chat reports Claude as blocked");

const chatApproved = resolveProviderChain(ANTHROPIC_ENV, {
  purpose: "chat",
  allowPaid: true,
});
assert(chatApproved.configured === true, "an explicit approval unlocks Claude for chat");
assert(chatApproved.paidAllowed === true, "chat records the paid approval");
assert(chatApproved.usable[0]?.id === "anthropic", "the approved chat runs on Claude");

/* ------------------------------------------------- agent chains are free-only */

assert(FREE_AGENT_PROVIDER_IDS.includes("pollinations"), "the free allowlist includes Pollinations");
assert(!FREE_AGENT_PROVIDER_IDS.includes("anthropic"), "the free allowlist excludes Claude");

const agent = resolveProviderChain(
  { ...ANTHROPIC_ENV, AI_PROVIDER: "anthropic" },
  { purpose: "agent", allowPaid: true },
);
assert(agent.purpose === "agent" && agent.freeOnly === true, "agent work is marked free-only");
assert(agent.requested === "pollinations", "a paid provider request falls back to a free one");
assert(agent.paidAllowed === false, "a paid approval cannot enter an agent chain");
assert(agent.paidApprovalRequired === false, "agent work never asks for paid approval");
assert(agent.chain.every((entry) => entry.billing === "free"), "every agent entry is free");
assert(!agent.chain.some((entry) => entry.id === "anthropic"), "Claude is absent from the agent chain");
assert(agent.excludedProviders.includes("anthropic"), "the refused paid provider is visible");
assert(agent.configured === true && agent.usable[0]?.id === "pollinations", "the free chain is ready");

const fallback = resolveProviderChain(
  {
    AI_PROVIDER: "pollinations",
    AI_FALLBACK_PROVIDERS: "anthropic,groq,gemini",
    GROQ_API_KEY: "free-groq-key",
    GEMINI_API_KEY: "free-gemini-key",
    ...ANTHROPIC_ENV,
  },
  { purpose: "agent", allowPaid: true },
);
assert(
  fallback.chain.map((entry) => entry.id).join(",") === "pollinations,groq,gemini",
  "agent fallbacks keep the free providers in order",
);
assert(!fallback.chain.some((entry) => entry.id === "anthropic"), "a paid fallback is filtered out");

const missing = resolveProviderChain(
  { AI_PROVIDER: "groq", AI_AGENT_PROVIDER: "groq" },
  { purpose: "agent" },
);
assert(missing.configured === false, "an agent without a free credential is not configured");
assert(missing.requested === "groq", "the unavailable free provider is named");
assert(missing.chain.every((entry) => entry.billing === "free"), "an unavailable chain is still free-only");

const keyless = resolveProviderChain(
  { AI_PROVIDER: "groq", AI_KEYLESS_FALLBACK: "1" },
  { purpose: "agent" },
);
assert(keyless.usable[0]?.id === "pollinations", "the explicit keyless fallback joins agent work");
assert(keyless.chain.every((entry) => entry.billing === "free"), "the keyless fallback stays free");

/* ------------------------------------------------------- runtime enforcement */

const calls = [];
const runtime = createProviderRuntime({
  purpose: "agent",
  allowPaid: true,
  env: { ...ANTHROPIC_ENV, AI_PROVIDER: "anthropic" },
  fetchImpl: async (url) => {
    calls.push(String(url));
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: "Free agent answer." } }],
        usage: { prompt_tokens: 3, completion_tokens: 2 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  },
}).runtime;
const result = await runtime.execute({
  agent: { id: "research", name: "Research", systemPrompt: "Research.", config: {} },
  prompt: "Summarize the account.",
});
assert(result.provider === "pollinations", "the agent runtime executes on the free provider");
assert(calls.length === 1 && calls[0].includes("text.pollinations.ai"), "one free network call is made");
assert(calls.every((url) => !url.includes("anthropic")), "the agent runtime never calls Claude");
assert(runtime.resolved.paidAllowed === false, "the runtime reports no paid access for agents");

/* A caller with no purpose gets the safe, free-only default. */
const implicit = resolveProviderChain(ANTHROPIC_ENV, { allowPaid: true });
assert(implicit.freeOnly === true, "an unlabelled call defaults to free agent work");
assert(!implicit.chain.some((entry) => entry.id === "anthropic"), "the safe default cannot reach Claude");

console.log(`\nProvider separation checks passed: ${passed} assertions. No external network call was made.`);
