/*
 * Static Claude / Kunavo provider configuration check.
 *
 * This script makes NO network request. `fetch` is replaced with a tripwire
 * before the provider module is imported, so any accidental outbound call would
 * fail the check instead of spending credits. It verifies the architecture:
 * provider registration, endpoint construction, model allowlisting, auth header
 * construction, fail-closed behaviour, agent deactivation and secret hygiene.
 *
 * It does not verify that the remote provider accepts the key or the model.
 * That is deliberately left to the owner's explicit activation step.
 */
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, extname } from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));

let networkAttempts = 0;
globalThis.fetch = async () => {
  networkAttempts += 1;
  throw new Error("NETWORK_FORBIDDEN: this check must not contact a provider.");
};

const {
  AI_LIMITS,
  AnthropicProvider,
  PROVIDER_CATALOG,
  PROVIDER_IDS,
  composeSystemPrompt,
  resolveProviderChain: resolveProviderChainWithApproval,
} = await import("./tenant/providers.js");
const { TOOL_CATALOG, AGENT_TOOL_DEFAULTS } = await import("./tenant/tools.js");
/* This file checks the dashboard chat's Claude configuration, not the paid
   gate or agent work. Agent chains are covered by check-provider-separation.mjs. */
const resolveProviderChain = (env) =>
  resolveProviderChainWithApproval(env, { allowPaid: true, purpose: "chat" });

let passed = 0;
function assert(condition, label) {
  if (!condition) throw new Error(`FAIL: ${label}`);
  passed += 1;
  console.log(`ok ${passed} - ${label}`);
}

const AGENT_KEYS = [
  "research",
  "assistant",
  "sales",
  "operations",
  "developer",
  "support",
  "scheduling",
];

/* ------------------------------------------------------------ registration */

assert(PROVIDER_IDS.includes("anthropic"), "the Anthropic-compatible provider is registered");
assert(
  PROVIDER_CATALOG.anthropic.kind === "anthropic",
  "the provider uses the Anthropic Messages wire format",
);
assert(
  PROVIDER_CATALOG.anthropic.credentials.includes("ANTHROPIC_API_KEY"),
  "the provider declares the backend-only API key variable",
);
assert(
  !PROVIDER_CATALOG.anthropic.credentials.includes("ANTHROPIC_AUTH_TOKEN"),
  "the provider does not depend on a Claude Code auth token",
);

const endpoint = PROVIDER_CATALOG.anthropic.endpoint("https://api.kunavo.com");
assert(endpoint === "https://api.kunavo.com/v1/messages", "the Kunavo base URL maps to /v1/messages");
assert(
  PROVIDER_CATALOG.anthropic.endpoint("https://api.kunavo.com/v1") ===
    "https://api.kunavo.com/v1/messages",
  "a base URL that already ends in /v1 is not doubled",
);
assert(
  PROVIDER_CATALOG.anthropic.endpoint("https://api.kunavo.com/") ===
    "https://api.kunavo.com/v1/messages",
  "a trailing slash is normalised",
);

/* ------------------------------------------------------- configuration only */

const aliases = {
  ANTHROPIC_MODEL: "claude-sonnet-5",
  ANTHROPIC_DEFAULT_OPUS_MODEL: "claude-opus-5-5",
  ANTHROPIC_DEFAULT_SONNET_MODEL: "claude-sonnet-5-5",
  ANTHROPIC_DEFAULT_HAIKU_MODEL: "claude-haiku-5-5",
};
const baseEnv = {
  AI_PROVIDER: "anthropic",
  ANTHROPIC_BASE_URL: "https://api.kunavo.com",
  ANTHROPIC_API_KEY: "configured-placeholder-not-a-key",
  ...aliases,
  AI_DISABLED_AGENTS: AGENT_KEYS.join(","),
  AI_FALLBACK_PROVIDERS: "",
  AI_RETRY_PER_PROVIDER: "0",
};
const resolved = resolveProviderChain(baseEnv);
assert(resolved.requested === "anthropic", "AI_PROVIDER selects Claude");
assert(resolved.configured === true, "the provider is ready when a key and allowlist exist");
assert(resolved.primary.id === "anthropic", "Claude is the primary provider");
assert(resolved.primary.model === "claude-sonnet-5", "the configured Sonnet 5 alias is the default model");
assert(
  aliases.ANTHROPIC_DEFAULT_OPUS_MODEL &&
    resolved.primary.models.includes(aliases.ANTHROPIC_DEFAULT_OPUS_MODEL),
  "the Opus alias is on the server allowlist",
);
assert(
  resolved.primary.models.includes(aliases.ANTHROPIC_DEFAULT_SONNET_MODEL),
  "the Sonnet alias is on the server allowlist",
);
assert(
  resolved.primary.models.includes(aliases.ANTHROPIC_DEFAULT_HAIKU_MODEL),
  "the Haiku alias is on the server allowlist",
);
assert(resolved.primary.missing.length === 0, "no credential variable is reported missing");
assert(resolved.primary.credentials.baseUrl === "https://api.kunavo.com", "the base URL is backend configuration");
assert(
  resolved.primary.credentials.authStyle === "both",
  "auth style defaults to x-api-key plus bearer",
);
assert(resolved.disabledAgents.length === 7, "all seven agents are disabled by policy");

const noPolicy = resolveProviderChain({
  AI_PROVIDER: "anthropic",
  ANTHROPIC_BASE_URL: "https://api.kunavo.com",
  ANTHROPIC_API_KEY: "configured-placeholder-not-a-key",
  ...aliases,
});
assert(
  noPolicy.disabledAgents.includes("*"),
  "selecting Claude without an explicit agent policy disables every agent",
);
const emptyPolicy = resolveProviderChain({
  ...baseEnv,
  AI_DISABLED_AGENTS: "",
});
assert(
  !emptyPolicy.disabledAgents.includes("*") && emptyPolicy.disabledAgents.length === 0,
  "an explicit empty agent policy is the deliberate activation opt-in",
);
const groqNoPolicy = resolveProviderChain({
  AI_PROVIDER: "groq",
  GROQ_API_KEY: "configured-placeholder-not-a-key",
});
assert(
  groqNoPolicy.disabledAgents.includes("*"),
  "a non-Claude provider without a policy also disables every agent",
);
const geminiNoPolicy = resolveProviderChain({
  AI_PROVIDER: "gemini",
  GEMINI_API_KEY: "configured-placeholder-not-a-key",
});
assert(
  geminiNoPolicy.disabledAgents.includes("*"),
  "Gemini without a policy also disables every agent",
);
const workersNoPolicy = resolveProviderChain({
  AI_PROVIDER: "cloudflare-workers-ai",
  CLOUDFLARE_ACCOUNT_ID: "account-placeholder",
  CLOUDFLARE_AI_TOKEN: "token-placeholder",
});
assert(
  workersNoPolicy.disabledAgents.includes("*"),
  "Workers AI without a policy also disables every agent",
);
const groqExplicit = resolveProviderChain({
  AI_PROVIDER: "groq",
  GROQ_API_KEY: "configured-placeholder-not-a-key",
  AI_DISABLED_AGENTS: "sales",
});
assert(
  groqExplicit.disabledAgents.length === 1 && groqExplicit.disabledAgents[0] === "sales",
  "an explicit policy is preserved for every provider",
);

const explicitModels = resolveProviderChain({
  ...baseEnv,
  ANTHROPIC_MODELS: "claude-sonnet-5,claude-opus-5-5",
});
assert(
  explicitModels.primary.models.length === 2 &&
    explicitModels.primary.models[0] === "claude-sonnet-5",
  "ANTHROPIC_MODELS overrides the alias list exactly",
);

const withAiModel = resolveProviderChain({ ...baseEnv, AI_MODEL: "claude-opus-5-5" });
assert(withAiModel.primary.model === "claude-opus-5-5", "AI_MODEL selects an allowlisted alias");
assert(withAiModel.primary.ready === true, "an allowlisted AI_MODEL keeps the provider ready");

const unlisted = resolveProviderChain({ ...baseEnv, AI_MODEL: "claude-unlisted-9" });
assert(unlisted.primary.ready === false, "a model outside the allowlist fails closed");
assert(unlisted.primary.missing.includes("AI_MODEL"), "the failure names the overridden AI_MODEL");

const unlistedAlias = resolveProviderChain({
  ...baseEnv,
  ANTHROPIC_MODELS: "claude-opus-5-5",
  ANTHROPIC_MODEL: "claude-unlisted-9",
});
assert(unlistedAlias.primary.ready === false, "a default alias outside an explicit allowlist fails closed");
assert(
  unlistedAlias.primary.missing.includes("ANTHROPIC_MODEL"),
  "the failure names the unlisted alias variable",
);

const insecureBase = resolveProviderChain({
  ...baseEnv,
  ANTHROPIC_BASE_URL: "http://api.kunavo.com",
});
assert(insecureBase.primary.ready === false, "a plaintext provider URL is refused");
assert(
  insecureBase.primary.missing.includes("ANTHROPIC_BASE_URL"),
  "the plaintext failure names the base URL variable",
);
const localBase = resolveProviderChain({
  ...baseEnv,
  ANTHROPIC_BASE_URL: "http://127.0.0.1:8787",
});
assert(localBase.primary.ready === true, "loopback HTTP is allowed for local development");

const noKey = resolveProviderChain({
  AI_PROVIDER: "anthropic",
  ANTHROPIC_BASE_URL: "https://api.kunavo.com",
  ANTHROPIC_MODEL: "claude-sonnet-5",
});
assert(noKey.configured === false, "the provider is not configured without a key");
assert(noKey.primary.ready === false, "the provider fails closed without a key");
assert(noKey.primary.missing.includes("ANTHROPIC_API_KEY"), "the missing key is reported by variable name");
assert(
  !JSON.stringify(noKey).includes("configured-placeholder-not-a-key"),
  "status never contains a key value",
);

const baseOnly = resolveProviderChain({
  AI_PROVIDER: "anthropic",
  ANTHROPIC_API_KEY: "configured-placeholder-not-a-key",
  ANTHROPIC_MODEL: "claude-sonnet-5",
});
assert(baseOnly.primary.ready === false, "a missing base URL fails closed");
assert(
  baseOnly.primary.missing.includes("ANTHROPIC_BASE_URL"),
  "a missing base URL is reported instead of silently using another vendor",
);

/* ---------------------------------------------------------- auth headers */

const headerProbe = new AnthropicProvider({
  endpoint,
  apiKey: "configured-placeholder-not-a-key",
  authStyle: "both",
  fetchImpl: () => {
    throw new Error("must not be called");
  },
});
const bothHeaders = headerProbe.authHeaders();
assert(bothHeaders["x-api-key"] === "configured-placeholder-not-a-key", "x-api-key authentication is available");
assert(
  bothHeaders.authorization === "Bearer configured-placeholder-not-a-key",
  "bearer authentication is available for compatible gateways",
);
const bearerOnly = new AnthropicProvider({ endpoint, apiKey: "k", authStyle: "bearer" }).authHeaders();
assert(
  bearerOnly.authorization === "Bearer k" && bearerOnly["x-api-key"] === undefined,
  "ANTHROPIC_AUTH_STYLE=bearer sends only the bearer header",
);
const xKeyOnly = new AnthropicProvider({ endpoint, apiKey: "k", authStyle: "x-api-key" }).authHeaders();
assert(
  xKeyOnly["x-api-key"] === "k" && xKeyOnly.authorization === undefined,
  "ANTHROPIC_AUTH_STYLE=x-api-key sends only the Anthropic header",
);

/* ------------------------------------------------------------ safety rails */

assert(AI_LIMITS.maxOutputTokens <= 512, "default output stays at the bounded provider budget");
assert(AI_LIMITS.maxOutputTokensCap <= 1024, "the hard output cap is present");
assert(AI_LIMITS.maxPromptChars <= 4000, "prompt length is bounded");
assert(AI_LIMITS.timeoutMs <= 60000, "provider timeout is bounded");
assert(TOOL_CATALOG["email.send"].approval === "always", "external email remains approval-gated");
assert(TOOL_CATALOG["n8n.trigger"].approval === "always", "n8n execution remains approval-gated");
assert(TOOL_CATALOG["webhook.send"].approval === "always", "webhooks remain approval-gated");
assert(
  AGENT_TOOL_DEFAULTS.research.every((tool) => TOOL_CATALOG[tool]?.risk === "read"),
  "the research agent's default tools are read-only",
);
const prompt = composeSystemPrompt(
  { systemPrompt: "You are a test specialist." },
  "Tenant instructions",
);
assert(prompt.includes("Never claim an external action was executed"), "platform safety rules are still appended");
assert(prompt.length <= 6000, "the composed system prompt stays bounded");

/* --------------------------------------------------------- source inspection */

const worker = readFileSync(join(root, "deploy/worker.js"), "utf8");
assert(
  worker.indexOf("resolved.configured") !== -1 &&
    worker.indexOf("AI_NOT_CONFIGURED") !== -1 &&
    worker.indexOf("resolved.configured") < worker.indexOf("runtime.execute"),
  "the Worker refuses to call a provider before it is configured",
);
assert(
  worker.includes("ANTHROPIC") === false,
  "the Worker reads the provider through the registry, not a hardcoded key name",
);
assert(
  worker.includes("input.modelName") && /model:\s*typeof input\.modelName/.test(worker),
  "a per-agent model is passed to the provider runtime",
);
assert(
  worker.includes("preferredProvider === requestedProvider") &&
    worker.includes('profile?.model_provider === "claude"'),
  "a stored model preference is scoped to its provider and normalised",
);
assert(
  worker.includes('resolved.disabledAgents.includes("*")') &&
    worker.includes("resolved.disabledAgents.includes(agentKey)") &&
    !worker.includes("knownAgentKey && resolved.disabledAgents"),
  "the kill list applies to built-in and tenant-created agents, with a wildcard",
);
assert(
  /knownAgentKey/.test(worker) && worker.includes("profile?.model_name"),
  "built-in agents can use an allowlisted model without changing their role",
);

const providerSource = readFileSync(join(root, "deploy/tenant/providers.js"), "utf8");
assert(
  providerSource.includes("anthropic-version") && providerSource.includes("/v1/messages"),
  "the adapter speaks the documented Anthropic Messages protocol",
);
assert(
  providerSource.indexOf("entry.models.includes(model)") !== -1,
  "model overrides are checked against the server allowlist",
);

/* ------------------------------------------------------------- secret hygiene */

function walk(dir, files = []) {
  if (!existsSync(dir)) return files;
  for (const name of readdirSync(dir)) {
    if (["node_modules", ".git", "build", ".next", ".backups", "vendor", "agency-console"].includes(name)) {
      continue;
    }
    if (name === "check-claude-config.mjs") continue;
    const full = join(dir, name);
    const info = statSync(full);
    if (info.isDirectory()) walk(full, files);
    else if ([".js", ".mjs", ".json", ".md", ".html", ".ts", ".tsx", ".sql"].includes(extname(name))) {
      files.push(full);
    }
  }
  return files;
}

const sourceFiles = walk(join(root, "deploy"), [])
  .concat(walk(join(root, "docs"), []))
  .concat([join(root, "README.md"), join(root, "package.json")].filter(existsSync));

const secretPattern = /(sk-kn-[A-Za-z0-9_-]{8,}|sk-ant-[A-Za-z0-9_-]{16,}|ANTHROPIC_API_KEY\s*=\s*[^\s#][^\n]*)/;
const offenders = sourceFiles.filter((file) => secretPattern.test(readFileSync(file, "utf8")));
assert(
  offenders.length === 0,
  `no API key literal is present in backend or documentation source${
    offenders.length ? ` (found in ${offenders.map((file) => file.replace(root, "")).join(", ")})` : ""
  }`,
);

const osSource = walk(join(root, "deploy/os"), []).concat(walk(join(root, "deploy/public"), []));
/* A provider's display name is normal product copy. A secret, a provider base
   URL or a credential header is not. */
const clientLeak = osSource.filter((file) =>
  /(api\.kunavo\.com|ANTHROPIC_API_KEY|ANTHROPIC_BASE_URL|sk-ant-|sk-kn-)/.test(
    readFileSync(file, "utf8"),
  ),
);
assert(clientLeak.length === 0, "the browser client contains no provider URL, key or secret header");
assert(existsSync(join(root, "deploy/tenant/providers.js")), "provider credentials stay in the Worker module graph");

const gitignore = readFileSync(join(root, ".gitignore"), "utf8");
assert(/^\.env$/m.test(gitignore), ".env is ignored by git");
assert(/^\.env\.\*$/m.test(gitignore), ".env.* is ignored by git, with .env.example allowed");
assert(/^\.dev\.vars$/m.test(gitignore), ".dev.vars is ignored by git");
assert(/!\.env\.example/m.test(gitignore), "the template stays trackable");

const envTemplate = readFileSync(join(root, ".env.example"), "utf8");
for (const name of [
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_MODEL",
  "ANTHROPIC_DEFAULT_OPUS_MODEL",
  "ANTHROPIC_DEFAULT_SONNET_MODEL",
  "ANTHROPIC_DEFAULT_HAIKU_MODEL",
  "ANTHROPIC_MODELS",
  "AI_DISABLED_AGENTS",
]) {
  assert(envTemplate.includes(name), `the template documents ${name}`);
}
assert(
  !/^ANTHROPIC_API_KEY=\S/m.test(envTemplate),
  "the template contains no API key value",
);
assert(
  envTemplate.includes(AGENT_KEYS.join(",")),
  "the template keeps every agent disabled until the owner authorizes activation",
);
assert(
  /^AI_RETRY_PER_PROVIDER=0$/m.test(envTemplate),
  "a fresh local configuration cannot retry a billable request",
);
assert(
  !/^AI_PROVIDER=anthropic$/m.test(envTemplate.replace(/^#.*$/gm, "")),
  "the template does not activate Claude by default",
);

assert(networkAttempts === 0, "no network request was attempted during this check");

console.log(
  `\n${passed} Claude/Kunavo configuration checks passed. The provider was not contacted; no credits were spent.`,
);
