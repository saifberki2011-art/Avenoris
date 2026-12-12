/* Free, keyless AI provider checks.
   The provider transport is replaced with a fake; this file makes no network
   call. It proves the keyless path, the missing Authorization header, the
   quota mapping and that a paid provider is never selected without approval. */
import {
  createProviderRuntime,
  resolveProviderChain,
  AI_LIMITS,
} from "./tenant/providers.js";

let passed = 0;
function assert(condition, label) {
  if (!condition) throw new Error(`FAIL: ${label}`);
  passed += 1;
  console.log(`ok ${passed} - ${label}`);
}

const agent = {
  id: "sales",
  name: "Sales Agent",
  role: "Sales",
  systemPrompt: "You draft short replies for a small business.",
  config: {},
};

const calls = [];
function fakeFetch(answer = "A friendly draft reply.") {
  return async (url, init = {}) => {
    calls.push({ url: String(url), init });
    return new Response(
      JSON.stringify({
        id: "fake-chat",
        choices: [{ message: { role: "assistant", content: answer } }],
        usage: { prompt_tokens: 31, completion_tokens: 12, total_tokens: 43 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
}

/* ---------------------------------------------------------- default choice */

const defaults = resolveProviderChain({});
assert(defaults.requested === "pollinations", "the default provider is the keyless free one");
assert(defaults.primary.ready === true, "the keyless provider is ready without a key");
assert(defaults.primary.model === "openai-fast", "the free model is allowlisted by default");
assert(defaults.configured === true, "a fresh workspace has one usable provider");
assert(defaults.primary.billing === "free", "the keyless provider is marked free");
assert(
  defaults.chain.every((entry) => entry.billing === "free"),
  "no paid provider is in the default chain",
);

/* ------------------------------------------------------------- real execute */

const runtimeResult = await (async () => {
  const fetchImpl = fakeFetch("Hello, thank you for your inquiry. When can we call?");
  const { runtime } = createProviderRuntime({
    env: {},
    fetchImpl,
  });
  return runtime.execute({
    agent,
    prompt: "Draft a reply to: Do you have time on Friday for a haircut?",
    context: "Business: Avenoris Barbershop. Open Tuesday to Saturday.",
  });
})();
assert(runtimeResult.output.startsWith("Hello"), "the keyless provider returns the model text");
assert(runtimeResult.provider === "pollinations", "the execution names the free provider");
assert(runtimeResult.model === "openai-fast", "the execution reports the allowlisted model");
assert(runtimeResult.usage.totalTokens === 43, "token usage is read from the OpenAI shape");
assert(runtimeResult.costMicros === null, "an unpriced free provider records no invented cost");
assert(calls.length === 1, "one provider call answers one request");
assert(
  calls[0].url === "https://text.pollinations.ai/openai",
  "the keyless call uses the documented endpoint",
);
assert(
  !("authorization" in calls[0].init.headers),
  "the keyless call sends no Authorization header",
);
const sent = JSON.parse(calls[0].init.body);
assert(sent.model === "openai-fast", "the request carries the configured free model");
assert(sent.stream === false, "the request asks for one complete answer");
assert(
  String(calls[0].init.body).length < AI_LIMITS.maxBodyBytes,
  "the request body stays inside the byte limit",
);

/* ------------------------------------------------------------- quota answer */

calls.length = 0;
const quotaError = await (async () => {
  const { runtime } = createProviderRuntime({
    env: {},
    fetchImpl: async (url, init = {}) => {
      calls.push({ url: String(url), init });
      return new Response(
        JSON.stringify({ error: { message: "One request at a time. Retry in 45 seconds." } }),
        { status: 402, headers: { "content-type": "application/json", "retry-after": "45" } },
      );
    },
  });
  try {
    await runtime.execute({ agent, prompt: "Draft a reply." });
    return null;
  } catch (error) {
    return error;
  }
})();
assert(quotaError?.code === "AI_PROVIDER_RATE_LIMITED", "HTTP 402 is reported as a rate limit");
assert(quotaError?.status === 429, "the rate limit is exposed as HTTP 429");
assert(quotaError?.retryable === false, "a quota answer is not retried at once");
assert(calls.length === 1, "a quota answer makes no immediate retry");
assert(
  quotaError?.message.toLowerCase().includes("limit"),
  "the rate-limit message names the limit",
);

/* A 402 from a keyed provider is a payment answer, not a free-tier limit. */
calls.length = 0;
const paymentError = await (async () => {
  const { runtime } = createProviderRuntime({
    env: {
      AI_PROVIDER: "groq",
      GROQ_API_KEY: "test-key",
      AI_RETRY_PER_PROVIDER: "0",
    },
    fetchImpl: async (url, init = {}) => {
      calls.push({ url: String(url), init });
      return new Response(
        JSON.stringify({ error: { message: "Payment required." } }),
        { status: 402, headers: { "content-type": "application/json" } },
      );
    },
  });
  try {
    await runtime.execute({ agent, prompt: "Draft a reply." });
    return null;
  } catch (error) {
    return error;
  }
})();
assert(paymentError?.code === "AI_PROVIDER_PAYMENT_REQUIRED", "a keyed 402 is a payment answer");
assert(paymentError?.status === 402, "the payment answer keeps HTTP 402");
assert(paymentError?.retryable === false, "a payment answer is not retried");
assert(calls.length === 1, "a payment answer makes no retry");
assert(
  !paymentError?.message.toLowerCase().includes("free"),
  "a keyed payment answer is not called a free-tier limit",
);

/* --------------------------------------------------------------- retry path */

calls.length = 0;
const outageError = await (async () => {
  const { runtime } = createProviderRuntime({
    env: { AI_RETRY_PER_PROVIDER: "1" },
    fetchImpl: async (url, init = {}) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify({ error: "capacity" }), { status: 503 });
    },
  });
  try {
    await runtime.execute({ agent, prompt: "Draft a reply." });
    return null;
  } catch (error) {
    return error;
  }
})();
assert(outageError?.code === "AI_PROVIDER_ERROR", "a 503 is reported as a provider error");
assert(outageError?.retryable === true, "a 503 stays retryable");
assert(calls.length === 2, "one retry is made for a retryable failure");
assert(outageError?.attempts?.length === 2, "both attempts are recorded on the error");

/* -------------------------------------------------- opt-in keyless fallback */

const fallback = resolveProviderChain(
  {
    AI_PROVIDER: "anthropic",
    ANTHROPIC_API_KEY: "paid-key-that-must-not-be-used",
    ANTHROPIC_BASE_URL: "https://api.anthropic.test",
    ANTHROPIC_MODEL: "claude-sonnet-5",
    AI_KEYLESS_FALLBACK: "1",
  },
  { purpose: "chat" },
);
assert(
  fallback.chain.some((entry) => entry.id === "pollinations"),
  "the opt-in keyless fallback is added after the configured provider",
);
assert(
  fallback.chain.find((entry) => entry.id === "anthropic")?.paidBlocked === true,
  "the paid provider stays blocked without a per-run approval",
);
assert(
  fallback.usable.length === 1 && fallback.usable[0].id === "pollinations",
  "only the free provider is usable without approval",
);
const fallbackCalls = [];
const fallbackResult = await (async () => {
  const { runtime } = createProviderRuntime({
    purpose: "chat",
    env: {
      AI_PROVIDER: "anthropic",
      ANTHROPIC_API_KEY: "paid-key-that-must-not-be-used",
      ANTHROPIC_BASE_URL: "https://api.anthropic.test",
      ANTHROPIC_MODEL: "claude-sonnet-5",
      AI_KEYLESS_FALLBACK: "1",
    },
    fetchImpl: async (url, init = {}) => {
      fallbackCalls.push({ url: String(url), init });
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "Free fallback answer." } }],
          usage: { prompt_tokens: 4, completion_tokens: 3 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    },
  });
  return runtime.execute({ agent, prompt: "Draft a reply." });
})();
assert(fallbackResult.output === "Free fallback answer.", "the fallback answers the request");
assert(
  fallbackCalls.every((call) => !call.url.includes("anthropic.test")),
  "no request reaches the paid provider",
);
assert(
  fallbackCalls.every((call) => !("authorization" in call.init.headers)),
  "the fallback never sends the paid key",
);

/* ------------------------------------------------------- paid block default */

const paidBlocked = resolveProviderChain(
  {
    AI_PROVIDER: "anthropic",
    ANTHROPIC_API_KEY: "paid-key",
    ANTHROPIC_BASE_URL: "https://api.anthropic.test",
    ANTHROPIC_MODEL: "claude-sonnet-5",
  },
  { purpose: "chat" },
);
assert(paidBlocked.configured === false, "a paid provider alone is not usable");
assert(
  paidBlocked.blockedProviders.includes("anthropic"),
  "the paid provider is reported as blocked",
);
assert(paidBlocked.usable.length === 0, "no paid provider enters the usable chain");

/* --------------------------------------------------------- model allowlist */

const wrongModel = resolveProviderChain({ AI_MODEL: "some-other-model" });
assert(
  wrongModel.primary.modelAllowed === false,
  "an unlisted model is refused instead of substituted",
);
assert(wrongModel.configured === false, "an unlisted model leaves no usable provider");

/* ------------------------------------------------------------- agent policy */

calls.length = 0;
const disabled = await (async () => {
  const { runtime } = createProviderRuntime({
    env: { AI_DISABLED_AGENTS: "*" },
    fetchImpl: fakeFetch(),
  });
  return runtime;
})();
assert(disabled.resolved.disabledAgents.includes("*"), "the agent policy still disables agents");
assert(
  disabled.resolved.usable.length === 1,
  "the keyless provider stays usable before the agent policy is applied",
);

console.log(`\n${passed} free-AI checks passed. No network call was made.`);
