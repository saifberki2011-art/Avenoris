/*
 * Local dashboard smoke check. Starts the developer server on an isolated
 * loopback port, verifies the dashboard route and parses its inline script.
 * This does not deploy anything and does not call an AI provider.
 */
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const port = 18000 + Math.floor(Math.random() * 1000);
const origin = `http://127.0.0.1:${port}`;
const child = Bun.spawn(["bun", "deploy/dev-server.mjs"], {
  cwd: root,
  env: { ...process.env, PORT: String(port), APP_ORIGIN: origin },
  stdout: "ignore",
  stderr: "ignore",
});

let passed = 0;
function assert(condition, label) {
  if (!condition) throw new Error(`FAIL: ${label}`);
  passed += 1;
  console.log(`ok ${passed} - ${label}`);
}

try {
  let ready = false;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch(`${origin}/api/health`);
      if (response.ok) {
        ready = true;
        break;
      }
    } catch {
      // Server is still starting.
    }
    await Bun.sleep(150);
  }
  assert(ready, "dev server starts on loopback");

  const dashboard = await fetch(`${origin}/dashboard`);
  const html = await dashboard.text();
  assert(dashboard.status === 200, "dashboard route returns 200");
  assert(dashboard.headers.get("content-type")?.includes("text/html"), "dashboard is HTML");
  assert(html.includes("LOCAL OPERATING SYSTEM"), "dashboard has the local product shell");
  assert(html.includes("Agent floor") && html.includes("Bot City"), "dashboard includes Bot City");
  assert(html.includes('id="onboarding-view"'), "dashboard includes the account-only onboarding path");
  assert(/<section id="activity"/.test(html), "Activity navigation targets the activity panel");
  assert(html.includes('id="owner-data"') && html.includes('id="export-data"'), "dashboard includes owner data export");
  const exportBody = html.slice(html.indexOf("function ownerDataExport"), html.indexOf("function dataRow"));
  assert(exportBody.length > 0 && !/csrfToken|password|api[_-]?key/i.test(exportBody), "owner export excludes session and provider secrets");
  assert(!/https?:\/\//i.test(html), "dashboard has no external asset URLs");
  assert(!/<script[^>]+src=/i.test(html), "dashboard has no external scripts");

  const productScript = await fetch(`${origin}/os/app.js`).then((response) => response.text());
  assert(productScript.includes('id="ai-budget-panel"'), "product client includes the AI budget panel");
  assert(
    productScript.includes("const inputValue") &&
      !productScript.includes('value="${number(settings.dailyTokenLimit)}"'),
    "budget inputs use raw integer values, not localized separators",
  );
  assert(
    productScript.includes('class="runtime-card runtime-feature"'),
    "the provider feature card is not laid out as a sidebar row",
  );
  assert(
    productScript.includes('Google connection') &&
      productScript.includes('google-app-form') &&
      productScript.includes('Connection test passed (mock)') &&
      productScript.includes('Credentials saved (test only)'),
    "the customer-owned Google connection page is in the product client",
  );
  const productCss = await fetch(`${origin}/os/app.css`).then((response) => response.text());
  assert(
    productCss.includes('.google-rail') &&
      productCss.includes('.google-callback') &&
      productCss.includes('.google-connect-row'),
    "the Google connection page styles are served",
  );
  assert(
    !productScript.includes('data-google-secret') &&
      !productScript.includes('clientSecret: \'${'),
    "the Google connection client does not embed a stored client secret",
  );
  assert(
    productScript.includes("Real Google OAuth is implemented") &&
      productScript.includes("implemented · not live-tested"),
    "the Google page states that real OAuth is implemented but not live-tested",
  );
  assert(
    productScript.includes("google_sheets_read") &&
      productScript.includes("google_sheets_write") &&
      productScript.includes("google-connect-row"),
    "the Google page separates Sheets read and write connections",
  );
  assert(
    productScript.includes("google_sheets_read/read") &&
      productScript.includes("google_sheets_write/request") &&
      productScript.includes("google_sheets_write/approve"),
    "the client uses the split Sheets read and approval endpoints",
  );
  assert(
    productScript.includes("location.pathname}${location.search}#google-connection"),
    "the OAuth result returns to the Google connection screen",
  );

  const script = html.match(/<script>([\s\S]*)<\/script>/i)?.[1];
  assert(Boolean(script), "dashboard has an inline script");
  // Parse only; browser interaction is manually verified.
  new Function(script);
  assert(true, "dashboard inline script parses");

  const email = `dashboard-${Date.now()}@local.test`;
  const password = "local-dashboard-passphrase-2026";
  const register = await fetch(`${origin}/__dev/workspace`, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({
      email,
      password,
      name: "Dashboard Test",
      businessName: "Dashboard Test Co",
      industry: "Other",
    }),
  });
  const registered = await register.json();
  assert(register.status === 201 && registered.ok, "dashboard test can create a local workspace");
  const cookie = register.headers.get("set-cookie")?.split(";")[0] || "";
  assert(cookie.startsWith("__Host-avenoris_session="), "registration returns a session cookie");

  const botCity = await fetch(`${origin}/api/business/bot-city`, { headers: { cookie } });
  const botCityPayload = await botCity.json();
  assert(
    botCity.status === 200 && botCityPayload.agents?.length === 7,
    "signed-in Bot City returns seven stored agents",
  );

  const logout = await fetch(`${origin}/api/auth/logout`, {
    method: "POST",
    headers: { origin, cookie, "x-csrf-token": registered.csrfToken },
  });
  assert(logout.status === 200, "dashboard test can sign out");

  const login = await fetch(`${origin}/api/auth/login`, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assert(login.status === 200, "dashboard test can sign back in");

  const accountOnlyEmail = `onboard-${Date.now()}@local.test`;
  const accountOnly = await fetch(`${origin}/api/auth/register`, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ email: accountOnlyEmail, password, name: "Onboard Test" }),
  });
  const accountOnlyPayload = await accountOnly.json();
  assert(accountOnly.status === 201 && accountOnlyPayload.activeBusiness === null, "dashboard test can create an account-only session");
  const accountOnlyCookie = accountOnly.headers.get("set-cookie")?.split(";")[0] || "";
  const onboard = await fetch(`${origin}/api/business/onboard`, {
    method: "POST",
    headers: {
      origin,
      cookie: accountOnlyCookie,
      "content-type": "application/json",
      "x-csrf-token": accountOnlyPayload.csrfToken,
    },
    body: JSON.stringify({ businessName: "Onboard Test Co", industry: "Other" }),
  });
  const onboardPayload = await onboard.json();
  assert(
    onboard.status === 410 && onboardPayload.error?.code === "ONBOARDING_DISABLED",
    "dashboard test cannot bypass gated onboarding",
  );

  const rootResponse = await fetch(`${origin}/`);
  const rootHtml = await rootResponse.text();
  assert(rootResponse.status === 200, "root serves the public website");
  /* The product is owner-only. The public page must not offer a customer
     application form or a customer login, and it must point at the private
     desk instead. */
  assert(
    !rootHtml.includes('id="apply-form"') && !/customer login/i.test(rootHtml),
    "public website exposes no customer application form or customer login",
  );
  assert(
    rootHtml.includes("/os/") || /owner/i.test(rootHtml),
    "public website points at the private owner desk",
  );
} finally {
  child.kill();
  await child.exited;
}

console.log(`\n${passed} dashboard checks passed. No external service was called.`);
