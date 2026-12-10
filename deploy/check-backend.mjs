/*
 * Backend integrity check for the backend-only repository.
 *
 * The old TypeScript frontend was removed, so `bun run typecheck` intentionally
 * validates the JavaScript backend graph instead of pretending to type-check a
 * deleted application. It checks required modules, the preserved database
 * schema, the seven agent profiles and that the Worker graph bundles without
 * syntax or import errors.
 */
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));
const required = [
  "deploy/worker.js",
  "deploy/tenant/auth.js",
  "deploy/tenant/routes.js",
  "deploy/tenant/store.js",
  "deploy/tenant/bot-city.js",
  "deploy/db/migrations/0001_multitenant.sql",
  "deploy/db/migrations/0002_onboarding.sql",
  "deploy/db/migrations/0003_business_memory.sql",
  "deploy/db/migrations/0004_workflow_runs.sql",
  "deploy/db/migrations/0005_legacy_knowledge_permissions.sql",
  "deploy/db/migrations/0006_orchestrator.sql",
  "deploy/db/migrations/0007_platform.sql",
  "deploy/db/migrations/0008_agent_policy.sql",
  "deploy/db/migrations/0009_execution.sql",
  "deploy/db/migrations/0010_agent_center.sql",
  "deploy/db/migrations/0011_agent_daily_usage.sql",
  "deploy/db/migrations/0012_owner_secrets.sql",
  "deploy/db/migrations/0013_assistant_control_mode.sql",
  "deploy/check-schema.mjs",
  "deploy/tenant/providers.js",
  "deploy/tenant/platform-store.js",
  "deploy/tenant/platform-routes.js",
  "deploy/tenant/integrations.js",
  "deploy/tenant/n8n.js",
  "deploy/tenant/tools.js",
  "deploy/tenant/documents.js",
  "deploy/tenant/jobs.js",
  "deploy/tenant/crypto.js",
  "deploy/tenant/monitor.js",
  "deploy/tenant/workflow-runner.js",
  "deploy/tenant/orchestrator.js",
  "deploy/tenant/agent-center.js",
  "deploy/tenant/agent-center-routes.js",
  "deploy/tenant/assistant.js",
  "deploy/tenant/n8n-api.js",
  "deploy/check-orchestrator.mjs",
  "deploy/public/index.html",
  "deploy/os/city3d.js",
  "deploy/os/sw.js",
  "deploy/os/manifest.webmanifest",
  "deploy/os/icons/icon-192.png",
  "deploy/os/icons/icon-512.png",
  "deploy/os/icons/icon-maskable-512.png",
  "deploy/os/icons/apple-touch-icon.png",
  "deploy/check-pwa-city.mjs",
  "deploy/check-ai.mjs",
  "deploy/check-tenant.mjs",
  "deploy/check-onboarding.mjs",
  "deploy/check-dashboard.mjs",
  "deploy/dev-dashboard.html",
  "docs/AVENORIS-BACKEND-API.md",
  "package.json",
  "sites.manifest.json",
];

let failed = false;
function ok(condition, label) {
  console.log(`${condition ? "PASS" : "FAIL"} ${label}`);
  if (!condition) failed = true;
}

for (const file of required) {
  ok(existsSync(join(root, file)), `required file exists: ${file}`);
}

const migration = readFileSync(join(root, "deploy/db/migrations/0001_multitenant.sql"), "utf8");
for (const table of [
  "users",
  "businesses",
  "business_memberships",
  "sessions",
  "agents",
  "tasks",
  "activities",
  "workflows",
  "integrations",
  "ai_usage",
  "audit_log",
]) {
  ok(migration.includes(`CREATE TABLE IF NOT EXISTS ${table}`), `schema preserves ${table}`);
}
const onboardingMigration = readFileSync(
  join(root, "deploy/db/migrations/0002_onboarding.sql"),
  "utf8",
);
for (const table of ["workspace_requests", "invitations"]) {
  ok(
    onboardingMigration.includes(`CREATE TABLE IF NOT EXISTS ${table}`),
    `onboarding schema defines ${table}`,
  );
}
const memoryMigration = readFileSync(
  join(root, "deploy/db/migrations/0003_business_memory.sql"),
  "utf8",
);
ok(
  memoryMigration.includes("CREATE TABLE IF NOT EXISTS business_memory"),
  "memory schema defines business_memory",
);
const workflowMigration = readFileSync(
  join(root, "deploy/db/migrations/0004_workflow_runs.sql"),
  "utf8",
);
const legacyKnowledgeMigration = readFileSync(
  join(root, "deploy/db/migrations/0005_legacy_knowledge_permissions.sql"),
  "utf8",
);
const orchestratorMigration = readFileSync(
  join(root, "deploy/db/migrations/0006_orchestrator.sql"),
  "utf8",
);
const agentPolicyMigration = readFileSync(
  join(root, "deploy/db/migrations/0008_agent_policy.sql"),
  "utf8",
);
ok(
  agentPolicyMigration.includes("agent_platform_pauses"),
  "agent policy migration creates the platform pause table",
);
for (const table of ["orchestrator_runs", "orchestrator_steps", "orchestrator_messages"]) {
  ok(
    orchestratorMigration.includes(`CREATE TABLE IF NOT EXISTS ${table}`),
    `orchestrator schema defines ${table}`,
  );
}
ok(
  legacyKnowledgeMigration.includes("'memory.write'") &&
    legacyKnowledgeMigration.includes("'memory.read'"),
  "legacy membership migration grants only the knowledge permissions",
);
for (const table of ["workflow_runs", "workflow_run_steps"]) {
  ok(
    workflowMigration.includes(`CREATE TABLE IF NOT EXISTS ${table}`),
    `workflow schema defines ${table}`,
  );
}

const store = readFileSync(join(root, "deploy/tenant/store.js"), "utf8");
for (const key of ["research", "assistant", "sales", "operations", "developer", "support", "scheduling"]) {
  ok(store.includes(`["${key}",`), `business provisioning includes agent profile: ${key}`);
}

const routes = readFileSync(join(root, "deploy/tenant/routes.js"), "utf8");
ok(
  routes.includes("/api/business/memory"),
  "routes expose tenant-scoped business memory",
);
ok(
  routes.includes("/api/business/workflows"),
  "routes expose tenant-scoped workflows",
);
ok(
  routes.includes("/api/business/orchestrations"),
  "routes expose tenant-scoped multi-agent orchestrations",
);
for (const path of [
  "/api/auth/register",
  "/api/auth/login",
  "/api/auth/logout",
  "/api/auth/me",
  "/api/auth/switch-business",
  "/api/public/workspace-requests",
  "/api/public/invitation",
  "/api/public/invitation/accept",
  "/api/owner/requests",
  "/api/business/onboard",
  "/api/business/overview",
  "/api/business/team",
  "/api/business/settings",
  "/api/business/agents",
  "/api/business/bot-city",
  "/api/business/tasks",
  "/api/business/activity",
  "/api/business/ai/status",
  "/api/business/ai/execute",
  "/api/business/ai-usage",
  "/api/business/orchestrations",
  "/api/owner/overview",
  "/api/owner/audit",
  "ownerBusinessMatch",
  "taskDecisionMatch",
]) {
  ok(routes.includes(path), `route handler is present: ${path}`);
}

const backendSources = [
  "deploy/worker.js",
  "deploy/tenant/auth.js",
  "deploy/tenant/routes.js",
  "deploy/tenant/store.js",
].map((file) => readFileSync(join(root, file), "utf8"));

ok(
  backendSources.every(
    (source) =>
      !/(?:from|import)\s*["'][^"']*\/src\//.test(source) &&
      !/(?:from|import)\s*["'][^"']*vite/.test(source),
  ),
  "backend modules do not import the removed React/Vite frontend",
);

const worker = backendSources[0];
/* The product client is served from the same Worker at /os/ so the session
   cookie stays same-origin. This is a design decision, not a frontend bundling
   dependency: the client is uploaded as static assets, not imported. */
ok(
  worker.includes("env.ASSETS.fetch(request)"),
  "Worker serves the same-origin client from its own asset binding",
);
const dashboard = readFileSync(join(root, "deploy/dev-dashboard.html"), "utf8");
ok(
  dashboard.includes("LOCAL OPERATING SYSTEM") &&
    !/<script[^>]+src=/i.test(dashboard) &&
    !/https?:\/\//i.test(dashboard),
  "local dashboard is self-contained and makes no external asset calls",
);
const agentRegistry = worker.slice(
  worker.indexOf("const AGENTS = Object.freeze({"),
  worker.indexOf("const SENSITIVE_ACTIONS"),
);
ok(
  (agentRegistry.match(/systemPrompt:/g) ?? []).length === 7,
  "Worker defines all seven agent system prompts",
);
const manifest = JSON.parse(readFileSync(join(root, "sites.manifest.json"), "utf8"));
const publicDir = join(root, "deploy/public");
ok(existsSync(join(publicDir, "index.html")), "public website entry exists");
const frontendDir = join(root, "deploy/os");
const requiredFrontendFiles = [
  "index.html",
  "app.css",
  "app.js",
  "favicon.svg",
  "fonts/geist-latin.woff2",
  "fonts/geist-mono-latin.woff2",
];
ok(
  manifest.assetsDirectory === "./build/deploy/public" &&
    requiredFrontendFiles.every((file) => existsSync(join(frontendDir, file))),
  "deployment manifest includes the complete product frontend",
);
const frontendHtml = readFileSync(join(root, "deploy/os/index.html"), "utf8");
const frontendClient = readFileSync(join(root, "deploy/os/app.js"), "utf8");
ok(
  !/https?:\/\//i.test(frontendHtml) &&
    !/api\/ai\/execute/.test(frontendClient),
  "frontend uses same-origin assets and the authenticated business AI route only",
);
ok(
  frontendClient.includes("Avenoris chat") &&
    frontendClient.includes('id="assistant-form"') &&
    frontendClient.toLowerCase().includes("ask what the agents are doing"),
  "the owner chat sits on mission control and posts to the assistant route",
);
ok(
  frontendClient.includes("data-n8n-probe") &&
    frontendClient.includes("/api/business/n8n/reachability") &&
    frontendClient.includes("source === 'server'"),
  "the keys panel can check the n8n host and adopt a server-delivered key",
);
ok(
  frontendClient.includes("data-claude-check") &&
    frontendClient.includes("/api/owner/ai/credential/check"),
  "the keys panel can verify the Claude key without spending tokens",
);
ok(
  readFileSync(join(root, "deploy/tenant/assistant.js"), "utf8").includes(
    "classification?.message",
  ),
  "the chat reports the provider's own failure reason instead of a generic one",
);
ok(
  manifest.modules?.length === 1 &&
    manifest.modules[0].path === "./build/deploy/worker.js" &&
    existsSync(join(root, "deploy/build-deploy.mjs")),
  "deployment manifest uses one bundled Worker with Bot City included",
);

const build = await Bun.build({
  entrypoints: [join(root, "deploy/worker.js")],
  target: "bun",
  format: "esm",
  write: false,
});

ok(build.success && build.outputs.length === 1, "Worker module graph parses and bundles");

if (failed) {
  console.error("\nBackend integrity checks failed.");
  process.exit(1);
}

console.log("\nBackend integrity checks passed. (No TypeScript source remains in this repository.)");
