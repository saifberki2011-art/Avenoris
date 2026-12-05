/*
 * Avenoris Agency Center.
 *
 * This page shell is public, but it renders nothing until /api/auth/me returns
 * a platform_owner. Every data route behind it re-checks that role server-side,
 * so a customer who types /agency/ gets a denial screen and zero platform data.
 */

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

const ICONS = {
  inbox: '<path d="M4 4h16v16H4z"/><path d="M4 13h5l2 3h2l2-3h5"/>',
  businesses: '<path d="M3 21h18M5 21V7l7-4 7 4v14"/><path d="M9 10h.01M9 14h.01M15 10h.01M15 14h.01"/>',
  accounts: '<circle cx="9" cy="8" r="4"/><path d="M2 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2"/><path d="M17 4a4 4 0 0 1 0 8"/>',
  agents: '<rect x="5" y="7" width="14" height="12" rx="2"/><path d="M9 3v4M15 3v4M9 19v2M15 19v2M2 11h3M2 15h3M19 11h3M19 15h3"/>',
  tasks: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6h.01M4 12h.01M4 18h.01"/>',
  workflows: '<circle cx="6" cy="6" r="2"/><circle cx="18" cy="18" r="2"/><path d="M6 8v5a5 5 0 0 0 5 5h5M18 16V9a3 3 0 0 0-3-3H9"/>',
  usage: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  activity: '<path d="M3 12h4l2-7 4 14 2-7h6"/>',
  engine: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M12 1v5M12 18v5M1 12h5M18 12h5"/>',
};

const NAV = [
  { id: "requests", label: "Aanvragen", icon: "inbox" },
  { id: "businesses", label: "Bedrijven", icon: "businesses" },
  { id: "accounts", label: "Accounts", icon: "accounts" },
  { id: "agents", label: "Agenten & bots", icon: "agents" },
  { id: "tasks", label: "Taken", icon: "tasks" },
  { id: "workflows", label: "Workflows", icon: "workflows" },
  { id: "usage", label: "Usage & kosten", icon: "usage" },
  { id: "activity", label: "Activiteit & fouten", icon: "activity" },
  { id: "engine", label: "AI-engine", icon: "engine" },
];
const TITLES = Object.fromEntries(NAV.map((item) => [item.id, item.label]));

const state = {
  me: null,
  overview: null,
  requests: null,
  accounts: null,
  agents: null,
  tasks: null,
  workflows: null,
  usage: null,
  activity: null,
  engine: null,
  bootstrap: null,
  route: "requests",
};

let chartView = null;

const esc = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[character]));
const number = (value) => Number(value || 0).toLocaleString("nl-NL");
const date = (value) => {
  if (!value) return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "—";
  return new Intl.DateTimeFormat("nl-NL", {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(parsed);
};
const statusLabel = (value) => {
  const labels = {
    new: "Nieuw", contacted: "In gesprek", qualified: "Gekwalificeerd",
    won: "Gewonnen", lost: "Afgewezen", active: "Actief", inactive: "Inactief",
    completed: "Afgerond", failed: "Mislukt", queued: "In wachtrij",
    running: "Loopt", needs_approval: "Wacht op akkoord", paused: "Gepauzeerd",
    draft: "Concept", disabled: "Uitgeschakeld",
  };
  return labels[value] || String(value || "—");
};
const short = (value, length = 90) => {
  const text = String(value || "");
  return text.length > length ? `${text.slice(0, length - 1)}…` : text;
};
const initials = (value) =>
  String(value || "?").split(/\s+/).filter(Boolean).slice(0, 2)
    .map((part) => part[0].toUpperCase()).join("") || "?";

class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: "include",
    ...options,
    headers: { ...(options.headers || {}) },
  });
  const type = response.headers.get("content-type") || "";
  const payload = type.includes("application/json") ? await response.json().catch(() => null) : null;
  if (!response.ok) {
    if (response.status === 401 && state.me) {
      state.me = null;
      showAuth();
    }
    throw new ApiError(
      payload?.error?.message || `Request failed (${response.status})`,
      response.status,
      payload?.error?.code,
    );
  }
  return payload;
}

async function optional(path) {
  try {
    return await api(path);
  } catch (error) {
    if (error.status === 401) throw error;
    return { __unavailable: true, message: error.message, status: error.status };
  }
}

function mutation(path, body, method = "PATCH") {
  return api(path, {
    method,
    headers: {
      "content-type": "application/json",
      "x-csrf-token": state.me?.csrfToken || "",
    },
    body: JSON.stringify(body),
  });
}

let toastTimer = null;
function toast(message) {
  const element = $("#toast");
  element.textContent = message;
  element.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { element.hidden = true; }, 4200);
}

/* ------------------------------- access ------------------------------- */

function showAuth() {
  $("#boot").hidden = true;
  $("#app").hidden = true;
  $("#denied-view").hidden = true;
  $("#auth-view").hidden = false;
  setTimeout(() => $("#login-email").focus(), 40);
}

function showDenied(me) {
  $("#boot").hidden = true;
  $("#app").hidden = true;
  $("#auth-view").hidden = true;
  $("#denied-view").hidden = false;
  $("#denied-email").textContent = me?.user?.email || "";
  const panel = $("#claim-panel");
  const bootstrap = state.bootstrap;
  panel.hidden = !(bootstrap?.bootstrapRequired && bootstrap?.bootstrapConfigured);
}

async function loadBootstrapStatus() {
  try {
    state.bootstrap = await api("/api/public/platform-access");
  } catch {
    state.bootstrap = null;
  }
}

async function enter(me) {
  state.me = me;
  $("#boot").hidden = true;
  if (me.user.platformRole !== "platform_owner") {
    await loadBootstrapStatus();
    return showDenied(me);
  }
  await loadAll();
  showApp();
}

function showApp() {
  $("#boot").hidden = true;
  $("#auth-view").hidden = true;
  $("#denied-view").hidden = true;
  $("#app").hidden = false;
  $("#account-name").textContent = state.me.user.name;
  $("#account-avatar").textContent = initials(state.me.user.name);
  renderNav();
  renderPage();
}

async function loadAll() {
  const results = await Promise.all([
    api("/api/owner/overview"),
    optional("/api/owner/agency-requests"),
    optional("/api/owner/accounts"),
    optional("/api/owner/agents"),
    optional("/api/owner/tasks"),
    optional("/api/owner/workflows"),
    optional("/api/owner/activity"),
    optional("/api/owner/ai-usage"),
    optional("/api/owner/ai-engine"),
  ]);
  [
    state.overview,
    state.requests,
    state.accounts,
    state.agents,
    state.tasks,
    state.workflows,
    state.activity,
    state.usage,
    state.engine,
  ] = results;
  $("#banner").hidden = true;
}

/* -------------------------------- shell ------------------------------- */

function renderNav() {
  $("#nav").innerHTML = `
    <div class="nav-label">Platform</div>
    ${NAV.map((item) => {
      const count = item.id === "requests"
        ? state.requests?.counts?.new
        : item.id === "businesses"
          ? state.overview?.totals?.businesses
          : null;
      return `<button class="nav-item${state.route === item.id ? " active" : ""}" type="button" data-route="${item.id}"${state.route === item.id ? ' aria-current="page"' : ""}>
        <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICONS[item.icon]}</svg>
        <span>${esc(item.label)}</span>
        ${count ? `<span class="count">${number(count)}</span>` : ""}
      </button>`;
    }).join("")}`;
}

function navigate(route) {
  if (!TITLES[route]) route = "requests";
  if (location.hash === `#${route}`) renderPage();
  else location.hash = route;
}

function pageHead(kicker, title, subtitle, actions = "") {
  return `<div class="page-head">
    <div><p class="page-kicker">${esc(kicker)}</p><h1 class="page-title">${esc(title)}</h1><p class="page-sub">${esc(subtitle)}</p></div>
    ${actions ? `<div class="head-actions">${actions}</div>` : ""}
  </div>`;
}

function metrics(items) {
  return `<div class="metrics">${items.map((item) => `
    <div class="metric"><div class="metric-label">${esc(item.label)}</div>
    <div class="metric-value">${item.value}</div>
    <div class="metric-note${item.signal ? " signal" : ""}">${esc(item.note || "")}</div></div>`).join("")}</div>`;
}

function panel(title, meta, body, className = "") {
  return `<section class="panel ${className}"><div class="panel-head"><h2>${esc(title)}</h2><span class="meta">${esc(meta)}</span></div>${body}</section>`;
}

function empty(title, text) {
  return `<div class="empty"><strong>${esc(title)}</strong>${esc(text)}</div>`;
}

function unavailable(name, result) {
  return panel(name, "niet beschikbaar",
    `<div class="panel-body"><div class="notice warning">${esc(result?.message || "Deze gegevens konden niet worden geladen.")}</div></div>`);
}

function statusChip(value) {
  return `<span class="status ${esc(value)}"><span class="dot" aria-hidden="true"></span>${esc(statusLabel(value))}</span>`;
}

/* ------------------------------- pages -------------------------------- */

function renderPage() {
  if ($("#app").hidden) return;
  const route = location.hash.replace(/^#\/?/, "") || "requests";
  state.route = TITLES[route] ? route : "requests";
  $("#crumb").textContent = TITLES[state.route];
  $$(".nav-item").forEach((item) => {
    const active = item.dataset.route === state.route;
    item.classList.toggle("active", active);
    if (active) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  });
  const pages = {
    requests: renderRequests,
    businesses: renderBusinesses,
    accounts: renderAccounts,
    agents: renderAgents,
    tasks: renderTasks,
    workflows: renderWorkflows,
    usage: renderUsage,
    activity: renderActivity,
    engine: renderEngine,
  };
  chartView?.destroy();
  chartView = null;
  const view = $("#view");
  view.innerHTML = "";
  view.className = "av-page-enter";
  (pages[state.route] || renderRequests)();
  window.Avenoris?.reveal?.();
}

function renderRequests() {
  if (!state.requests || state.requests.__unavailable) {
    $("#view").innerHTML = pageHead("Platform / Aanvragen", "Aanvragen", "Binnengekomen agency-aanvragen van de openbare website.") +
      unavailable("Aanvragen", state.requests);
    return;
  }
  const { requests, counts, total } = state.requests;
  const rows = requests.map((request) => `
    <tr>
      <td class="primary">${esc(request.company)}<span class="cell-sub">${esc(request.contact_name)} · ${esc(request.email)}</span></td>
      <td>${esc(request.industry || "—")}<span class="cell-sub">${esc(request.team_size || "team onbekend")}${request.phone ? ` · ${esc(request.phone)}` : ""}</span></td>
      <td class="message-cell"><details><summary>Bekijk aanvraag</summary><p>${esc(request.message)}</p>${request.services ? `<p class="cell-sub">${esc(request.services)}</p>` : ""}</details></td>
      <td>${statusChip(request.status)}<span class="cell-sub">${esc(date(request.created_at))}</span></td>
      <td class="actions"><div class="controls">
        <select class="compact" data-request-status="${esc(request.id)}" aria-label="Status van ${esc(request.company)}">
          ${["new", "contacted", "qualified", "won", "lost"].map((status) => `<option value="${status}"${request.status === status ? " selected" : ""}>${esc(statusLabel(status))}</option>`).join("")}
        </select>
      </div></td>
    </tr>`).join("");
  $("#view").innerHTML = `
    ${pageHead("Platform / Aanvragen", "Aanvragen", "Elke aanvraag van de openbare website komt hier binnen. Statuswijzigingen zijn zichtbaar in het platformauditlog.", `<span class="tag">${number(total)} totaal</span>`)}
    ${metrics([
      { label: "Nieuw", value: number(counts?.new || 0), note: "nog niet opgevolgd", signal: (counts?.new || 0) > 0 },
      { label: "In gesprek", value: number(counts?.contacted || 0), note: "eerste contact gelegd" },
      { label: "Gekwalificeerd", value: number(counts?.qualified || 0), note: "klaar voor inrichting" },
      { label: "Gewonnen", value: number(counts?.won || 0), note: `${number(counts?.lost || 0)} afgewezen` },
    ])}
    ${panel("Aanvraagfunnel", "huidige status", `<div class="panel-body"><div id="request-pipeline"></div><p class="section-note" style="margin-top:12px">Verdeling van de nieuwste 200 aanvragen. De backend bewaart geen historische funnel, dus dit is de huidige stand, geen conversietrend.</p></div>`)}
    ${panel("Aanvragen", "nieuwste 200", requests.length
      ? `<div class="table-wrap"><table><thead><tr><th>Bedrijf</th><th>Sector</th><th>Aanvraag</th><th>Status</th><th class="actions">Opvolging</th></tr></thead><tbody>${rows}</tbody></table></div>`
      : empty("Nog geen aanvragen", "Zodra een bezoeker het formulier op de website verstuurt, verschijnt de aanvraag hier."))}
    <p class="page-sub" style="margin-top:12px">Een aanvraag geeft nooit automatisch toegang tot een workspace of tot dit Agency Center.</p>`;
  const pipeline = $("#request-pipeline");
  if (pipeline && window.Avenoris?.barChart) {
    chartView = Avenoris.barChart(pipeline, {
      label: "Aanvraagfunnel",
      height: 192,
      items: [
        { label: "Nieuw", short: "Nieuw", value: Number(counts?.new || 0), accent: true },
        { label: "In gesprek", short: "Gesprek", value: Number(counts?.contacted || 0) },
        { label: "Gekwalificeerd", short: "Gekwal.", value: Number(counts?.qualified || 0) },
        { label: "Gewonnen", short: "Gewonnen", value: Number(counts?.won || 0) },
        { label: "Afgewezen", short: "Afgewezen", value: Number(counts?.lost || 0) },
      ],
    });
  }
}

function renderBusinesses() {
  const overview = state.overview;
  const totals = overview?.totals || {};
  const businesses = overview?.businesses || [];
  const rows = businesses.map((business) => `
    <tr>
      <td class="primary">${esc(business.name)}<span class="cell-sub">${esc(business.slug)}</span></td>
      <td>${esc(business.industry)}</td>
      <td>${statusChip(business.status)}</td>
      <td class="num">${number(business.users)}</td>
      <td class="num">${number(business.agents)}</td>
      <td class="num">${number(business.tasks)}</td>
      <td class="num">${number(business.tokens)}</td>
      <td class="actions"><button class="button small ${business.status === "active" ? "danger" : "secondary"}" type="button"
        data-business="${esc(business.id)}" data-business-status="${business.status === "active" ? "inactive" : "active"}">
        ${business.status === "active" ? "Deactiveren" : "Activeren"}</button></td>
    </tr>`).join("");
  $("#view").innerHTML = `
    ${pageHead("Platform / Bedrijven", "Bedrijven", "Alle geregistreerde klantbedrijven met hun tenantgebruik. Deactiveren blokkeert de workspace van dat bedrijf direct.", `<span class="tag">${number(totals.businesses || 0)} bedrijven</span>`)}
    ${metrics([
      { label: "Bedrijven", value: number(totals.businesses || 0), note: `${number(totals.activeBusinesses || 0)} actief` },
      { label: "Accounts", value: number(totals.users || 0), note: "geregistreerd" },
      { label: "Agenten", value: number(totals.agents || 0), note: "over alle tenants" },
      { label: "Taken", value: number(totals.tasks || 0), note: `${number(totals.requests || 0)} AI-verzoeken` },
    ])}
    ${panel("Geregistreerde bedrijven", `${businesses.length} rijen`, businesses.length
      ? `<div class="table-wrap"><table><thead><tr><th>Bedrijf</th><th>Sector</th><th>Status</th><th class="num">Users</th><th class="num">Agents</th><th class="num">Taken</th><th class="num">Tokens</th><th class="actions">Controle</th></tr></thead><tbody>${rows}</tbody></table></div>`
      : empty("Nog geen bedrijven", "Een bedrijf ontstaat wanneer een klant zich registreert of wordt aangemaakt."))}
    <div class="grid-two">
      ${panel("Gebruik per bedrijf", "tokens", (overview?.usage || []).length
        ? `<div class="table-wrap"><table><thead><tr><th>Bedrijf</th><th>Status</th><th class="num">Verzoeken</th><th class="num">Tokens</th></tr></thead><tbody>${overview.usage.map((row) => `<tr><td class="primary">${esc(row.name)}</td><td>${statusChip(row.status)}</td><td class="num">${number(row.requests)}</td><td class="num">${number(row.tokens)}</td></tr>`).join("")}</tbody></table></div>`
        : empty("Geen gebruik", "Er zijn nog geen AI-verzoeken geregistreerd."))}
      ${panel("Platformaudit", "nieuwste 20", (overview?.audit || []).length
        ? `<div class="list">${overview.audit.slice(0, 20).map((entry) => `<div class="list-row"><div class="list-main"><div class="list-title">${esc(entry.action)}</div><div class="list-sub">${esc(entry.targetType || "platform")} · ${esc(date(entry.createdAt))}</div></div></div>`).join("")}</div>`
        : empty("Geen auditregels", "Platformacties verschijnen hier."))}
    </div>`;
}

function renderAccounts() {
  if (!state.accounts || state.accounts.__unavailable) {
    $("#view").innerHTML = pageHead("Platform / Accounts", "Accounts", "Alle klantaccounts en platformrollen.") +
      unavailable("Accounts", state.accounts);
    return;
  }
  const accounts = state.accounts.accounts || [];
  const owners = accounts.filter((account) => account.platform_role === "platform_owner").length;
  const rows = accounts.map((account) => `
    <tr>
      <td class="primary">${esc(account.display_name)}<span class="cell-sub">${esc(account.email)}</span></td>
      <td>${esc(account.business_names || "geen bedrijf")}<span class="cell-sub">${number(account.businesses)} membership${Number(account.businesses) === 1 ? "" : "s"}</span></td>
      <td><select class="compact" data-account-role="${esc(account.id)}" aria-label="Rol van ${esc(account.email)}"${account.id === state.me.user.id ? " disabled" : ""}>
        <option value="user"${account.platform_role === "user" ? " selected" : ""}>Klant</option>
        <option value="platform_owner"${account.platform_role === "platform_owner" ? " selected" : ""}>Platformbeheerder</option>
      </select></td>
      <td>${statusChip(account.status)}</td>
      <td class="num">${esc(date(account.last_login_at))}<span class="cell-sub">sinds ${esc(date(account.created_at))}</span></td>
      <td class="actions">${account.id === state.me.user.id
        ? '<span class="tag">dit account</span>'
        : `<button class="button small ${account.status === "active" ? "danger" : "secondary"}" type="button"
            data-account="${esc(account.id)}" data-account-status="${account.status === "active" ? "disabled" : "active"}">
            ${account.status === "active" ? "Uitschakelen" : "Heractiveren"}</button>`}</td>
    </tr>`).join("");
  $("#view").innerHTML = `
    ${pageHead("Platform / Accounts", "Accounts", "Elke klant en beheerder. Alleen platformbeheerders kunnen rollen en toegang wijzigen; de laatste actieve platformbeheerder kan niet worden verwijderd.", `<span class="tag">${owners} platformbeheerder${owners === 1 ? "" : "s"}</span>`)}
    ${metrics([
      { label: "Accounts", value: number(accounts.length), note: "totaal geregistreerd" },
      { label: "Actief", value: number(accounts.filter((account) => account.status === "active").length), note: "kan inloggen" },
      { label: "Platformbeheerders", value: number(owners), note: "Agency Center" },
      { label: "Uitgeschakeld", value: number(accounts.filter((account) => account.status === "disabled").length), note: "geen toegang" },
    ])}
    ${panel("Accounts", `${accounts.length} rijen`, accounts.length
      ? `<div class="table-wrap"><table><thead><tr><th>Persoon</th><th>Bedrijven</th><th>Platformrol</th><th>Status</th><th class="num">Laatste login</th><th class="actions">Toegang</th></tr></thead><tbody>${rows}</tbody></table></div>`
      : empty("Nog geen accounts", "Registraties verschijnen hier automatisch."))}`;
}

function renderAgents() {
  if (!state.agents || state.agents.__unavailable) {
    $("#view").innerHTML = pageHead("Platform / Agenten", "Agenten & bots", "Alle agentrijen over alle klantbedrijven.") +
      unavailable("Agenten", state.agents);
    return;
  }
  const agents = state.agents.agents || [];
  const rows = agents.map((agent) => `
    <tr>
      <td class="primary">${esc(agent.name)}<span class="cell-sub">${esc(agent.agentKey)}</span></td>
      <td>${esc(agent.businessName)}<span class="cell-sub">${esc(agent.businessStatus)}</span></td>
      <td>${agent.enabled ? statusChip("active") : statusChip("paused")}</td>
      <td class="num">${esc(date(agent.createdAt))}</td>
    </tr>`).join("");
  $("#view").innerHTML = `
    ${pageHead("Platform / Agenten", "Agenten & bots", "De volledige agentregistratie per tenant. Inschakelen en configureren gebeurt in de klantworkspace; hier is het een read-only platformoverzicht.", `<span class="tag">${number(agents.length)} agenten</span>`)}
    ${metrics([
      { label: "Agenten", value: number(agents.length), note: "alle tenants" },
      { label: "Ingeschakeld", value: number(agents.filter((agent) => agent.enabled).length), note: "stored enabled" },
      { label: "Bedrijven", value: number(new Set(agents.map((agent) => agent.businessId)).size), note: "met agentrijen" },
      { label: "Uitgeschakeld", value: number(agents.filter((agent) => !agent.enabled).length), note: "gepauzeerd" },
    ])}
    ${panel("Agentregistratie", "read-only", agents.length
      ? `<div class="table-wrap"><table><thead><tr><th>Agent</th><th>Bedrijf</th><th>Status</th><th class="num">Aangemaakt</th></tr></thead><tbody>${rows}</tbody></table></div>`
      : empty("Geen agenten", "Elke nieuwe tenant krijgt zeven agentrijen."))}`;
}

function renderTasks() {
  if (!state.tasks || state.tasks.__unavailable) {
    $("#view").innerHTML = pageHead("Platform / Taken", "Taken", "Alle taakrecords over alle tenants.") +
      unavailable("Taken", state.tasks);
    return;
  }
  const tasks = state.tasks.tasks || [];
  const rows = tasks.map((task) => `
    <tr>
      <td class="primary">${esc(task.title)}<span class="cell-sub">${esc(short(task.id, 18))}</span></td>
      <td>${esc(task.business_name)}</td>
      <td>${esc(task.agent_name || "—")}</td>
      <td>${statusChip(task.status)}</td>
      <td class="num">${esc(date(task.created_at))}</td>
    </tr>`).join("");
  $("#view").innerHTML = `
    ${pageHead("Platform / Taken", "Taken", "Taakrecords van alle klantbedrijven. Alleen titel, status en eigenaar worden getoond; promptinhoud en output blijven in de tenant.", `<span class="tag">${number(tasks.length)} records</span>`)}
    ${metrics([
      { label: "Taken", value: number(tasks.length), note: "nieuwste 200" },
      { label: "Wacht op akkoord", value: number(tasks.filter((task) => task.status === "needs_approval").length), note: "menselijke beslissing" },
      { label: "Mislukt", value: number(tasks.filter((task) => task.status === "failed").length), note: "foutpad" },
      { label: "Afgerond", value: number(tasks.filter((task) => task.status === "completed").length), note: "opgeslagen resultaat" },
    ])}
    ${panel("Taken", "alle tenants", tasks.length
      ? `<div class="table-wrap"><table><thead><tr><th>Taak</th><th>Bedrijf</th><th>Agent</th><th>Status</th><th class="num">Aangemaakt</th></tr></thead><tbody>${rows}</tbody></table></div>`
      : empty("Nog geen taken", "Taken ontstaan wanneer een klant een AI-opdracht uitvoert."))}`;
}

function renderWorkflows() {
  if (!state.workflows || state.workflows.__unavailable) {
    $("#view").innerHTML = pageHead("Platform / Workflows", "Workflows", "Workflowrecords over alle tenants.") +
      unavailable("Workflows", state.workflows);
    return;
  }
  const workflows = state.workflows.workflows || [];
  const rows = workflows.map((workflow) => `
    <tr><td class="primary">${esc(workflow.name)}</td><td>${esc(workflow.business_name)}</td>
    <td>${statusChip(workflow.status)}</td><td class="num">${esc(date(workflow.updated_at))}</td></tr>`).join("");
  $("#view").innerHTML = `
    ${pageHead("Platform / Workflows", "Workflows", "Alle workflowrecords. De klant-API heeft nog geen workflowbeheer, dus dit overzicht is read-only.", `<span class="tag">${number(workflows.length)} workflows</span>`)}
    ${metrics([
      { label: "Workflows", value: number(workflows.length), note: "alle tenants" },
      { label: "Actief", value: number(workflows.filter((workflow) => workflow.status === "active").length), note: "status active" },
      { label: "Concept", value: number(workflows.filter((workflow) => workflow.status === "draft").length), note: "niet actief" },
      { label: "Gepauzeerd", value: number(workflows.filter((workflow) => workflow.status === "paused").length), note: "tijdelijk uit" },
    ])}
    ${panel("Workflows", "read-only", workflows.length
      ? `<div class="table-wrap"><table><thead><tr><th>Naam</th><th>Bedrijf</th><th>Status</th><th class="num">Bijgewerkt</th></tr></thead><tbody>${rows}</tbody></table></div>`
      : empty("Nog geen workflows", "Er zijn nog geen workflowrijen in de database."))}`;
}

function renderUsage() {
  const overview = state.overview;
  const totals = overview?.totals || {};
  const usageRows = state.usage?.usage || [];
  const perBusiness = overview?.usage || [];
  $("#view").innerHTML = `
    ${pageHead("Platform / Usage & kosten", "Usage & kosten", "Platformbrede providerverzoeken en tokens. Er is geen kosten- of facturatietabel; er wordt dus geen bedrag verzonnen.", `<span class="tag">${number(totals.requests || 0)} verzoeken</span>`)}
    ${metrics([
      { label: "Verzoeken", value: number(totals.requests || 0), note: "alle tenants" },
      { label: "Tokens", value: number(totals.tokens || 0), note: "provider-gerapporteerd" },
      { label: "Bedrijven met gebruik", value: number(perBusiness.filter((row) => Number(row.requests) > 0).length), note: `${number(perBusiness.length)} totaal` },
      { label: "Kosten", value: "—", note: "geen kostenkolom in de API" },
    ])}
    <div class="grid-two">
      ${panel("Per bedrijf", "tokens", perBusiness.length
        ? `<div class="table-wrap"><table><thead><tr><th>Bedrijf</th><th>Status</th><th class="num">Verzoeken</th><th class="num">Tokens</th></tr></thead><tbody>${perBusiness.map((row) => `<tr><td class="primary">${esc(row.name)}</td><td>${statusChip(row.status)}</td><td class="num">${number(row.requests)}</td><td class="num">${number(row.tokens)}</td></tr>`).join("")}</tbody></table></div>`
        : empty("Geen bedrijven", "Er is nog geen usage per bedrijf."))}
      ${panel("Recente verzoeken", "nieuwste 100", state.usage?.__unavailable
        ? `<div class="panel-body"><div class="notice warning">${esc(state.usage.message)}</div></div>`
        : usageRows.length
          ? `<div class="table-wrap"><table><thead><tr><th>Tijd</th><th>Bedrijf</th><th>Agent</th><th class="num">Tokens</th><th>Status</th></tr></thead><tbody>${usageRows.slice(0, 100).map((row) => `<tr><td>${esc(date(row.created_at))}</td><td class="primary">${esc(row.business_name)}</td><td>${esc(row.agent_name || "—")}</td><td class="num">${number(row.total_tokens)}</td><td>${statusChip(row.status)}</td></tr>`).join("")}</tbody></table></div>`
          : empty("Nog geen verzoeken", "Providergebruik verschijnt na de eerste AI-uitvoering."))}
    </div>`;
}

function renderActivity() {
  if (!state.activity || state.activity.__unavailable) {
    $("#view").innerHTML = pageHead("Platform / Activiteit", "Activiteit & fouten", "Platformbrede activiteiten en fouten.") +
      unavailable("Activiteit", state.activity);
    return;
  }
  const activity = state.activity.activity || [];
  const errors = activity.filter((row) => row.kind === "error");
  $("#view").innerHTML = `
    ${pageHead("Platform / Activiteit", "Activiteit & fouten", "Bedrijfsactiviteiten over alle tenants. Fouten zijn uitvoerfouten die de klant ook in de eigen workspace ziet.", `<span class="tag">${number(errors.length)} fouten</span>`)}
    ${metrics([
      { label: "Gebeurtenissen", value: number(activity.length), note: "nieuwste 200" },
      { label: "Fouten", value: number(errors.length), note: "kind error", signal: errors.length > 0 },
      { label: "Approvals", value: number(activity.filter((row) => row.kind === "approval").length), note: "wacht op beslissing" },
      { label: "Afgerond", value: number(activity.filter((row) => row.kind === "completed").length), note: "uitgevoerde taken" },
    ])}
    <div class="grid-two">
      ${panel("Fouten", `${errors.length} rijen`, errors.length
        ? `<div class="list">${errors.slice(0, 40).map((row) => `<div class="list-row"><div class="list-main"><div class="list-title">${esc(row.detail)}</div><div class="list-sub">${esc(row.business_name)} · ${esc(date(row.created_at))}</div></div></div>`).join("")}</div>`
        : empty("Geen fouten", "Er zijn geen uitvoerfouten geregistreerd."))}
      ${panel("Alle gebeurtenissen", `${activity.length} rijen`, activity.length
        ? `<div class="table-wrap"><table><thead><tr><th>Gebeurtenis</th><th>Bedrijf</th><th>Soort</th><th class="num">Tijd</th></tr></thead><tbody>${activity.slice(0, 100).map((row) => `<tr><td class="primary">${esc(short(row.detail, 90))}</td><td>${esc(row.business_name)}</td><td>${esc(row.kind)}</td><td class="num">${esc(date(row.created_at))}</td></tr>`).join("")}</tbody></table></div>`
        : empty("Geen activiteit", "Er zijn nog geen bedrijfsactiviteiten."))}
    </div>`;
}

function renderEngine() {
  const engine = state.engine;
  if (!engine || engine.__unavailable) {
    $("#view").innerHTML = pageHead("Platform / AI-engine", "AI-engine", "Server-side provider- en uitvoeringsstatus.") +
      unavailable("AI-engine", engine);
    return;
  }
  const ai = engine.ai || {};
  const agents = engine.agents || [];
  $("#view").innerHTML = `
    ${pageHead("Platform / AI-engine", "AI-engine", "Provider, model en agentbeleid van deze deployment. Instellingen staan in de Worker-omgeving; deze pagina kan ze niet lezen of wijzigen.", `<span class="status ${ai.configured ? "active" : "failed"}"><span class="dot"></span>${ai.configured ? "gereed" : "niet geconfigureerd"}</span>`)}
    <div class="grid-two">
      <div class="stack">
        ${panel("Runtime", "server-side", `<div class="panel-body"><div class="fact-list">
          <div class="fact-row"><span>Provider</span><strong>${esc(ai.provider || "—")}</strong></div>
          <div class="fact-row"><span>Model</span><strong>${esc(ai.model || "—")}</strong></div>
          <div class="fact-row"><span>Providergegevens aanwezig</span><strong>${ai.providerConfigured ? "ja" : "nee"}</strong></div>
          <div class="fact-row"><span>Model op allowlist</span><strong>${ai.modelAllowed ? "ja" : "nee"}</strong></div>
          <div class="fact-row"><span>Uitvoeringsmodus</span><strong>${esc(ai.executionMode || "disabled")}</strong></div>
          <div class="fact-row"><span>Secrets in browser</span><strong>geen</strong></div>
        </div><div class="notice" style="margin-top:14px">${esc(ai.reason || "Geen runtime-reden gerapporteerd.")}</div></div>`)}
        ${panel("Beleid", "vast", `<div class="panel-body"><div class="fact-list">
          <div class="fact-row"><span>Externe tools</span><strong>geen</strong></div>
          <div class="fact-row"><span>Goedkeuring</span><strong>verplicht bij externe acties</strong></div>
          <div class="fact-row"><span>Tenantcontext</span><strong>server-side uit sessie</strong></div>
          <div class="fact-row"><span>Providerkey zichtbaar</span><strong>nee</strong></div>
        </div></div>`)}
      </div>
      ${panel("Agentcatalogus", `${agents.length} specialisaties`, agents.length
        ? `<div class="table-wrap"><table><thead><tr><th>Agent</th><th>Rol</th><th>Status</th><th class="num">Capabilities</th></tr></thead><tbody>${agents.map((agent) => `<tr><td class="primary">${esc(agent.name)}<span class="cell-sub">${esc(agent.id)}</span></td><td>${esc(agent.role)}</td><td>${statusChip(agent.enabled ? "active" : "paused")}</td><td class="num">${number(agent.capabilities?.length || 0)}</td></tr>`).join("")}</tbody></table></div>`
        : empty("Geen catalogus", "De engine heeft geen agentcatalogus teruggegeven."))}
    </div>`;
}

/* ------------------------------- actions ------------------------------ */

async function setRequestStatus(id, status, select) {
  select.disabled = true;
  try {
    await mutation(`/api/owner/agency-requests/${encodeURIComponent(id)}`, { status });
    toast(`Aanvraag bijgewerkt naar ${statusLabel(status).toLowerCase()}.`);
    state.requests = await api("/api/owner/agency-requests");
    state.overview = await api("/api/owner/overview");
    renderPage();
  } catch (error) {
    toast(error.message);
    select.disabled = false;
  }
}

async function setBusinessStatus(id, status, button) {
  button.disabled = true;
  try {
    await mutation(`/api/owner/businesses/${encodeURIComponent(id)}`, { status });
    toast(`Bedrijf ${status === "active" ? "geactiveerd" : "gedeactiveerd"}.`);
    state.overview = await api("/api/owner/overview");
    renderPage();
  } catch (error) {
    toast(error.message);
    button.disabled = false;
  }
}

async function setAccountRole(id, platformRole, select) {
  select.disabled = true;
  try {
    await mutation(`/api/owner/accounts/${encodeURIComponent(id)}`, { platformRole });
    toast("Platformrol bijgewerkt.");
    state.accounts = await api("/api/owner/accounts");
    renderPage();
  } catch (error) {
    toast(error.message);
    select.disabled = false;
  }
}

async function setAccountStatus(id, status, button) {
  button.disabled = true;
  try {
    await mutation(`/api/owner/accounts/${encodeURIComponent(id)}`, { status });
    toast(status === "active" ? "Account heractiveerd." : "Account uitgeschakeld.");
    state.accounts = await api("/api/owner/accounts");
    renderPage();
  } catch (error) {
    toast(error.message);
    button.disabled = false;
  }
}

async function signOut() {
  try {
    await api("/api/auth/logout", {
      method: "POST",
      headers: { "x-csrf-token": state.me?.csrfToken || "" },
    });
  } catch { /* the local session may already be gone */ }
  state.me = null;
  showAuth();
}

/* -------------------------------- init -------------------------------- */

async function submitLogin(event) {
  event.preventDefault();
  const error = $("#login-error");
  const button = $("#login-submit");
  error.hidden = true;
  button.disabled = true;
  button.textContent = "Inloggen…";
  try {
    const me = await api("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: $("#login-email").value.trim(),
        password: $("#login-password").value,
      }),
    });
    $("#login-password").value = "";
    await enter(me);
  } catch (problem) {
    error.textContent = problem.message;
    error.hidden = false;
  } finally {
    button.disabled = false;
    button.textContent = "Inloggen";
  }
}

async function submitClaim(event) {
  event.preventDefault();
  const error = $("#claim-error");
  const button = $("#claim-submit");
  error.hidden = true;
  button.disabled = true;
  button.textContent = "Activeren…";
  try {
    const me = await mutation("/api/auth/claim-platform-access", {
      code: $("#claim-code").value.trim(),
    }, "POST");
    $("#claim-code").value = "";
    toast("Platformbeheer geactiveerd.");
    await enter(me);
  } catch (problem) {
    error.textContent = problem.message;
    error.hidden = false;
  } finally {
    button.disabled = false;
    button.textContent = "Platformbeheer activeren";
  }
}

async function refresh() {
  if (!state.me) return;
  const button = $("#refresh");
  button.disabled = true;
  button.textContent = "Vernieuwen…";
  try {
    await loadAll();
    renderNav();
    renderPage();
    toast("Platformgegevens vernieuwd.");
  } catch (error) {
    $("#banner").hidden = false;
    $("#banner-text").textContent = error.message;
  } finally {
    button.disabled = false;
    button.textContent = "Vernieuwen";
  }
}

async function boot() {
  try {
    const me = await api("/api/auth/me");
    await enter(me);
  } catch (error) {
    if (error.status === 401) return showAuth();
    $("#boot").innerHTML = `<span class="boot-mark">A</span><span>Platformtoegang kon niet worden gecontroleerd</span><span class="mono">${esc(error.message)}</span>`;
  }
}

function init() {
  $("#login-form").addEventListener("submit", submitLogin);
  $("#claim-form").addEventListener("submit", submitClaim);
  $("#signout").addEventListener("click", signOut);
  $("#denied-signout").addEventListener("click", signOut);
  $("#refresh").addEventListener("click", refresh);
  $("#retry").addEventListener("click", refresh);
  $("#nav").addEventListener("click", (event) => {
    const item = event.target.closest("[data-route]");
    if (item) navigate(item.dataset.route);
  });
  $("#view").addEventListener("change", (event) => {
    const request = event.target.closest("[data-request-status]");
    if (request) return setRequestStatus(request.dataset.requestStatus, request.value, request);
    const role = event.target.closest("[data-account-role]");
    if (role) return setAccountRole(role.dataset.accountRole, role.value, role);
  });
  $("#view").addEventListener("click", (event) => {
    const business = event.target.closest("[data-business-status]");
    if (business) return setBusinessStatus(business.dataset.business, business.dataset.businessStatus, business);
    const account = event.target.closest("[data-account-status]");
    if (account) return setAccountStatus(account.dataset.account, account.dataset.accountStatus, account);
  });
  window.addEventListener("hashchange", renderPage);
  boot();
}

init();
