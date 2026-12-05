/*
 * Avenoris OS client.
 *
 * Unslop direction: an instrumented operating environment for a small company's
 * AI workforce. Graphite/ink surfaces, one mint signal accent, dense aligned
 * rows, a persistent control rail, and one rich visual moment: the Agent Center
 * network. Every path is driven by stored backend state; nothing is simulated.
 */
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

const ICONS = {
  command: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9h4M7 13h8M7 17h5"/>',
  city: '<circle cx="12" cy="5" r="2"/><circle cx="5" cy="18" r="2"/><circle cx="19" cy="18" r="2"/><path d="M12 7v4M6 16l4-3M18 16l-4-3"/>',
  departments: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  agents: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  tasks: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6h.01M4 12h.01M4 18h.01"/>',
  approvals: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="m7 12 3 3 7-7"/>',
  workflows: '<circle cx="6" cy="6" r="2"/><circle cx="18" cy="18" r="2"/><path d="M6 8v5a5 5 0 0 0 5 5h5M18 16V9a3 3 0 0 0-3-3H9"/>',
  integrations: '<path d="M9 3v6M15 3v6M6 9h12v3a6 6 0 0 1-12 0V9ZM12 18v3"/>',
  memory: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v7c0 1.66 3.58 3 8 3s8-1.34 8-3V5M4 12v7c0 1.66 3.58 3 8 3s8-1.34 8-3v-7"/>',
  analytics: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  activity: '<path d="M3 12h4l2-7 4 14 2-7h6"/>',
  team: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  ai: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3M10 10h4v4h-4z"/>',
  usage: '<path d="M6 2h12v20l-3-2-3 2-3-2-3 2V2Z"/><path d="M9 7h6M9 11h6M9 15h3"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 8.92 4.6H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9c.12.37.4.68.76.85.35.16.74.19 1.1.09H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>',
  businesses: '<path d="M3 21h18M5 21V7l7-4 7 4v14M9 9h.01M9 13h.01M9 17h.01M15 9h.01M15 13h.01M15 17h.01"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  refresh: '<path d="M20 11a8 8 0 1 0 2 5M20 4v7h-7"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  alert: '<path d="M10.3 3.6 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.6a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 17h.01"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  external: '<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>'
};
function icon(name) {
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ICONS.command}</svg>`;
}

const WORKSPACE_NAV = [
  { id: 'command', label: 'Command center', icon: 'command' },
  { id: 'bot-city', label: 'Agent Center', icon: 'city' },
  { id: 'departments', label: 'Departments', icon: 'departments' },
  { id: 'agents', label: 'AI agents', icon: 'agents' },
  { id: 'tasks', label: 'Tasks', icon: 'tasks' },
  { id: 'approvals', label: 'Approvals', icon: 'approvals' },
  { id: 'workflows', label: 'Workflows', icon: 'workflows' },
  { id: 'integrations', label: 'Integrations', icon: 'integrations' },
  { id: 'memory', label: 'Shared memory', icon: 'memory' },
  { id: 'analytics', label: 'Analytics', icon: 'analytics' },
  { id: 'activity', label: 'Activity log', icon: 'activity' }
];
const MANAGEMENT_NAV = [
  { id: 'team', label: 'Team', icon: 'team' },
  { id: 'ai-engine', label: 'AI engine', icon: 'ai' },
  { id: 'usage', label: 'Usage & costs', icon: 'usage' },
  { id: 'settings', label: 'Settings', icon: 'settings' }
];
const ROUTE_TITLES = Object.fromEntries([...WORKSPACE_NAV, ...MANAGEMENT_NAV].map((item) => [item.id, item.label]));

const DEPARTMENTS = [
  { id: 'intelligence', name: 'Intelligence & research', keys: ['research'], remit: 'Market, account and source-backed research' },
  { id: 'growth', name: 'Sales & growth', keys: ['sales'], remit: 'Prospecting, qualification and outreach drafts' },
  { id: 'operations', name: 'Operations', keys: ['operations', 'scheduling'], remit: 'Coordination, handoffs, calendar and intake' },
  { id: 'customer', name: 'Customer success', keys: ['support'], remit: 'Customer questions, triage and escalation drafts' },
  { id: 'technology', name: 'Technology & development', keys: ['developer'], remit: 'Reproduction, patches and test plans' },
  { id: 'marketing', name: 'Marketing & content', keys: [], remit: 'No agent is provisioned for this department' },
  { id: 'finance', name: 'Finance & administration', keys: [], remit: 'No agent is provisioned for this department' }
];

const state = {
  me: null,
  data: null,
  route: 'command',
  authMode: 'login',
  selectedAgent: null,
  selectedTask: null,
  selectedDepartment: DEPARTMENTS[0].id,
  busy: false,
  agentQuery: '',
  agentStatus: 'all',
  taskQuery: '',
  taskStatus: 'all',
  activityKind: 'all',
  platformBusiness: null
};
let lastFocus = null;
let networkView = null;
let chartView = null;
let barView = null;
let stopLive = null;

function teardownVisuals() {
  stopLive?.();
  stopLive = null;
  networkView?.destroy();
  networkView = null;
  chartView?.destroy();
  chartView = null;
  barView?.destroy();
  barView = null;
}

class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: 'include',
    ...options,
    headers: { ...(options.headers || {}) }
  });
  const type = response.headers.get('content-type') || '';
  const payload = type.includes('application/json') ? await response.json().catch(() => null) : null;
  if (!response.ok) {
    if (response.status === 401 && state.me) {
      state.me = null;
      state.data = null;
      showAuth('login');
    }
    throw new ApiError(payload?.error?.message || `Request failed (${response.status})`, response.status, payload?.error?.code);
  }
  return payload;
}

async function optional(path) {
  try {
    return await api(path);
  } catch (error) {
    if (error.status === 401) throw error;
    return { __unavailable: true, status: error.status, code: error.code, message: error.message };
  }
}

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
const initials = (value) => String(value || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join('') || '?';
const number = (value) => Number(value || 0).toLocaleString();
const date = (value) => {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '—';
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(parsed);
};
const short = (value, length = 80) => {
  const text = String(value || '');
  return text.length > length ? `${text.slice(0, length - 1)}…` : text;
};
const statusLabel = (value) => { const label = String(value || 'idle').replaceAll('_', ' '); return label.charAt(0).toUpperCase() + label.slice(1); };
const toast = (message) => {
  const element = $('#toast');
  element.textContent = message;
  element.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { element.hidden = true; }, 4200);
};

function statusClass(value) {
  if (value === 'needs_approval') return 'attention';
  return ['working', 'attention', 'paused', 'completed', 'failed', 'running', 'queued'].includes(value) ? value : 'idle';
}
function agentById(id) {
  return state.data?.botCity?.agents?.find((agent) => agent.id === id) || null;
}
function memberPermissions() {
  return state.me?.activeBusiness?.permissions || [];
}
function canManageSettings() {
  return memberPermissions().includes('settings.manage');
}
function canManageTeam() {
  return memberPermissions().includes('team.manage');
}
function isOwner() {
  return state.me?.activeBusiness?.role === 'owner';
}
function agentDepartment(key) {
  if (key === 'assistant') return { id: 'command', name: 'Command layer', remit: 'Operator support and intake' };
  return DEPARTMENTS.find((department) => department.keys.includes(key)) || { id: 'unassigned', name: 'Unassigned', remit: 'No department mapping' };
}
function departmentAgents(department) {
  return (state.data?.botCity?.agents || []).filter((agent) => department.keys.includes(agent.key));
}
function taskAgentName(task) {
  return agentById(task.agent_id)?.name || 'Unassigned';
}

function showAuth(mode = 'login') {
  closeInspector();
  $('#app').inert = false;
  $('.app-body').inert = false;
  $('#boot').hidden = true;
  $('#app').hidden = true;
  $('#onboarding-view').hidden = true;
  $('#auth-view').hidden = false;
  setAuthMode(mode);
  setTimeout(() => $('#auth-password').focus(), 60);
}
function setAuthMode(mode) {
  state.authMode = mode;
  const register = mode === 'register';
  $('#auth-password').value = '';
  $$('.auth-tab').forEach((tab) => { tab.classList.toggle('active', tab.dataset.authMode === mode); tab.setAttribute('aria-selected', String(tab.dataset.authMode === mode)); });
  $('#auth-title').textContent = register ? 'Create your customer workspace' : 'Sign in to your workspace';
  $('#auth-sub').textContent = register ? 'One account. Seven agents. A tenant isolated from every other business.' : 'Your session is authenticated by the Avenoris runtime.';
  $('#name-field').hidden = !register;
  $('#business-field').hidden = !register;
  $('#industry-field').hidden = !register;
  $('#auth-name').required = register;
  $('#auth-business').required = register;
  $('#auth-submit').textContent = register ? 'Create workspace' : 'Sign in';
  $('#auth-error').hidden = true;
}
function showOnboarding() {
  closeInspector();
  $('#app').inert = false;
  $('.app-body').inert = false;
  $('#boot').hidden = true;
  $('#app').hidden = true;
  $('#auth-view').hidden = true;
  $('#onboarding-view').hidden = false;
  setTimeout(() => $('#onboard-business').focus(), 60);
}

async function bootstrap() {
  try {
    const me = await api('/api/auth/me');
    state.me = me;
    if (!me.activeBusiness) {
      if (me.user.platformRole === 'platform_owner') return redirectToAgency();
      return showOnboarding();
    }
    await loadWorkspace();
  } catch (error) {
    if (error.status === 401) showAuth('login');
    else {
      $('#boot').innerHTML = `<span class="boot-mark">A</span><span>Could not reach the Avenoris runtime</span><span class="mono">${esc(error.message)}</span><button class="button primary" id="boot-retry" type="button">Retry</button>`;
      $('#boot-retry').addEventListener('click', () => $('#boot').innerHTML = '<span class="boot-line"></span><span class="boot-mark">A</span><span>Connecting to the Avenoris runtime</span>', { once: true });
      $('#boot-retry').addEventListener('click', bootstrap, { once: true });
    }
  }
}

function redirectToAgency() {
  // Platform administration lives on its own surface, not inside a customer
  // workspace. Customers can never reach that page's data: its APIs enforce
  // the platform_owner role server-side.
  window.location.replace('/agency/');
}

async function loadWorkspace() {
  if (!state.me?.activeBusiness) {
    if (state.me?.user.platformRole === 'platform_owner') return redirectToAgency();
    return showOnboarding();
  }
  try {
    const [overview, botCity, agentsRaw, tasks, activity, ai] = await Promise.all([
      api('/api/business/overview'),
      api('/api/business/bot-city'),
      api('/api/business/agents'),
      api('/api/business/tasks'),
      api('/api/business/activity'),
      api('/api/business/ai/status')
    ]);
    const [usage, team, owner, ownerAudit] = await Promise.all([
      optional('/api/business/ai-usage'),
      optional('/api/business/team'),
      state.me.user.platformRole === 'platform_owner' ? optional('/api/owner/overview') : Promise.resolve(null),
      state.me.user.platformRole === 'platform_owner' ? optional('/api/owner/audit') : Promise.resolve(null)
    ]);
    if (owner && ownerAudit && !ownerAudit.__unavailable) owner.audit = ownerAudit.audit || [];
    state.data = { overview, botCity, agentsRaw, tasks, activity, ai, usage, team, owner };
    $('#error-banner').hidden = true;
    showApp();
    renderNav();
    renderPage();
  } catch (error) {
    if (error.status === 401) return showAuth('login');
    showApp();
    renderNav();
    $('#error-banner').hidden = false;
    $('#error-text').textContent = error.message;
    $('#view').innerHTML = `${pageHead('Workspace / Connection', 'Workspace unavailable', 'The runtime did not return the required business records. Nothing has been inferred from a partial response.')}<section class="panel"><div class="panel-body"><p class="detail-copy">${esc(error.message)}</p><div class="form-actions"><button class="button primary" id="workspace-retry" type="button">Retry workspace</button></div></div></section>`;
    $('#workspace-retry').addEventListener('click', loadWorkspace);
  }
}

function showApp() {
  $('#boot').hidden = true;
  $('#auth-view').hidden = true;
  $('#onboarding-view').hidden = true;
  $('#app').hidden = false;
  $('#account-name').textContent = state.me.user.name;
  $('#account-avatar').textContent = initials(state.me.user.name);
  $('#account-role').textContent = state.me.activeBusiness?.role || (state.me.user.platformRole === 'platform_owner' ? 'Platform owner' : 'member');
  $('#tenant-state').innerHTML = `<span class="status-dot ${state.me.activeBusiness?.status === 'active' ? 'active' : 'paused'}"></span><span>${esc(state.me.activeBusiness?.status || 'platform')}</span>`;
}

async function loadPlatformWorkspace() {
  state.route = 'platform';
  state.data = { overview: null, botCity: null, agentsRaw: null, tasks: null, activity: null, ai: null, usage: null, team: null, owner: null };
  showApp();
  renderNav();
  $('#page-crumb').textContent = ROUTE_TITLES.platform;
  $('#view').innerHTML = `${pageHead('Platform / Businesses', 'Platform administration', 'Platform-wide aggregates from the authenticated owner API.')}<div class="notice warning">${icon('alert')} No active tenant is attached to this account. Loading the platform projection.</div>`;
  try {
    const owner = await optional('/api/owner/overview');
    state.data.owner = owner;
    const audit = await optional('/api/owner/audit');
    if (owner && audit && !audit.__unavailable) owner.audit = audit.audit || [];
    renderPlatformPage();
  } catch (error) {
    $('#view').innerHTML = `${pageHead('Platform / Businesses', 'Platform administration', 'Platform-wide aggregates from the authenticated owner API.')}<div class="notice warning">${icon('alert')} ${esc(error.message)}</div>`;
  }
}

function renderNav() {
  const counts = state.data?.overview?.counts || {};
  $('#workspace-nav').hidden = !state.me?.activeBusiness;
  $('#management-nav').hidden = !state.me?.activeBusiness;
  const makeGroup = (title, items, routeList) => `
    <div class="nav-group">
      <div class="nav-label">${title}</div>
      ${items.map((item) => {
        const count = item.id === 'tasks' ? counts.tasks : item.id === 'approvals' ? counts.tasksApproval : null;
        return `<button class="nav-item${state.route === item.id ? ' active' : ''}" type="button" data-route="${item.id}"${state.route === item.id ? ' aria-current="page"' : ''}>
          ${icon(item.icon)}<span>${esc(item.label)}</span>${count ? `<span class="nav-count">${number(count)}</span>` : ''}
        </button>`;
      }).join('')}
    </div>`;
  $('#workspace-nav').innerHTML = makeGroup('Workspace', WORKSPACE_NAV);
  $('#management-nav').innerHTML = makeGroup('Management', MANAGEMENT_NAV);
  // The Agency Center is a separate, private surface at /agency/. It is not
  // part of the customer navigation, even for a platform owner.
}

function navigate(route) {
  if (!ROUTE_TITLES[route]) route = 'command';
  if (location.hash === `#${route}`) renderPage();
  else location.hash = route;
  closeNav();
}
function closeNav() {
  const app = $('#app');
  const wasOpen = app.classList.contains('nav-open');
  app.classList.remove('nav-open');
  const body = $('.app-body');
  if (body) body.inert = false;
  if (wasOpen && window.matchMedia('(max-width: 900px)').matches) $('#open-nav').focus();
}
function openNav() {
  $('#app').classList.add('nav-open');
  const body = $('.app-body');
  if (body) body.inert = true;
  setTimeout(() => { if ($('#app').classList.contains('nav-open')) $('#close-nav').focus(); }, 240);
}

function renderPage() {
  if (!state.data || $('#app').hidden) return;
  teardownVisuals();
  const route = location.hash.replace(/^#\/?/, '') || 'command';
  state.route = ROUTE_TITLES[route] ? route : 'command';
  $('#page-crumb').textContent = ROUTE_TITLES[state.route];
  $$('.nav-item').forEach((item) => {
    const active = item.dataset.route === state.route;
    item.classList.toggle('active', active);
    if (active) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  });
  const pages = {
    command: renderCommand,
    'bot-city': renderCityPage,
    departments: renderDepartmentsPage,
    agents: renderAgentsPage,
    tasks: renderTasksPage,
    approvals: renderApprovalsPage,
    workflows: () => renderUnavailable('workflows'),
    integrations: () => renderUnavailable('integrations'),
    memory: () => renderUnavailable('memory'),
    analytics: renderAnalyticsPage,
    activity: renderActivityPage,
    team: renderTeamPage,
    'ai-engine': renderAiEnginePage,
    usage: renderUsagePage,
    settings: renderSettingsPage
  };
  const view = $('#view');
  const paint = () => {
    view.innerHTML = '';
    view.className = 'av-page-enter';
    (pages[state.route] || (() => renderUnavailable('unknown')))();
    window.scrollTo({ top: 0, behavior: 'instant' });
    window.Avenoris?.reveal?.();
  };
  // A quiet crossfade between routes; the fallback is the CSS entrance.
  if (window.Avenoris?.transition) Avenoris.transition(paint);
  else paint();
}

function pageHead(kicker, title, subtitle, actions = '') {
  return `<div class="page-head">
    <div><p class="page-kicker">${esc(kicker)}</p><h1 class="page-title">${esc(title)}</h1><p class="page-sub">${esc(subtitle)}</p></div>
    ${actions ? `<div class="head-actions">${actions}</div>` : ''}
  </div>`;
}
function metrics(items) {
  return `<div class="metrics">${items.map((item) => `<div class="metric"><div class="metric-label">${esc(item.label)}</div><div class="metric-value">${item.value}</div><div class="metric-note${item.signal ? ' signal' : ''}">${item.note || ''}</div></div>`).join('')}</div>`;
}
function panel(title, meta, body, className = '') {
  return `<section class="panel ${className}"><div class="panel-head"><h2>${esc(title)}</h2><span class="meta">${esc(meta)}</span></div>${body}</section>`;
}
function empty(title, text, action = '') {
  return `<div class="empty-state"><strong>${esc(title)}</strong>${esc(text)}${action}</div>`;
}
function agentRow(agent, selected = false) {
  const status = statusClass(agent.status);
  return `<button class="agent-row${selected ? ' selected' : ''}" type="button" data-agent="${esc(agent.id)}">
    <span class="agent-identity"><span class="agent-glyph">${esc(agent.key.slice(0, 2).toUpperCase())}</span><span class="agent-copy"><span class="agent-name">${esc(agent.name)}</span><span class="agent-role">${esc(agent.role)}</span></span></span>
    <span class="agent-state ${status}"><span class="status-dot ${status}"></span>${esc(statusLabel(agent.status))}</span>
    <span class="agent-work${agent.currentTask ? '' : ' empty'}">${esc(agent.currentTask?.title || 'No active task')}</span>
    <span class="agent-meta">${Number(agent.taskCountInWindow || 0)} tasks</span>
    <span class="chevron">${icon('chevron')}</span>
  </button>`;
}
function agentCard(agent) {
  const status = statusClass(agent.status);
  const department = agentDepartment(agent.key);
  return `<button class="agent-card${state.selectedAgent === agent.id ? ' selected' : ''}" type="button" data-agent="${esc(agent.id)}" data-name="${esc(`${agent.name} ${agent.key} ${department.name}`.toLowerCase())}" data-status="${esc(status)}" data-department="${esc(department.id)}">
    <span class="agent-card-head"><span class="agent-identity"><span class="agent-glyph">${esc(agent.key.slice(0, 2).toUpperCase())}</span><span class="agent-copy"><span class="agent-name">${esc(agent.name)}</span><span class="agent-role">${esc(agent.role)}</span></span></span><span class="status-line ${status}"><span class="status-dot ${status}"></span>${esc(statusLabel(agent.status))}</span></span>
    <span class="agent-card-work${agent.currentTask ? '' : ' empty'}">${agent.currentTask ? esc(agent.currentTask.title) : 'No active task'}</span>
    <span class="agent-card-meta">${esc(department.name)} · ${number(agent.taskCountInWindow)} tasks · ${number(agent.recentFailedExecutions)} failures · ${esc(agent.lastActivityAt ? date(agent.lastActivityAt) : 'no activity')}</span>
  </button>`;
}
function activityRow(event) {
  const kind = ['approval', 'completed', 'error'].includes(event.kind) ? event.kind : '';
  return `<div class="list-row"><span class="kind-dot ${kind}"></span><div class="list-main"><div class="list-title">${esc(event.detail)}</div><div class="list-sub"><span>${esc(event.kind || 'system')}</span><span class="sep">·</span><span>${esc(date(event.created_at))}</span></div></div></div>`;
}
function tasksList(tasks) {
  if (!tasks.length) return empty('No tasks recorded', 'The local runtime will show real executions here when the AI engine is connected.');
  return tasks.slice(0, 6).map((task) => `<button class="list-row" type="button" data-task="${esc(task.id)}"><span class="kind-dot ${statusClass(task.status) === 'failed' ? 'error' : statusClass(task.status) === 'completed' ? 'completed' : task.status === 'needs_approval' ? 'approval' : ''}"></span><span class="list-main"><span class="list-title">${esc(task.title || 'Untitled task')}</span><span class="list-sub"><span>${esc(statusLabel(task.status))}</span><span class="sep">·</span><span>${esc(taskAgentName(task))}</span><span class="sep">·</span><span>${esc(date(task.updated_at || task.created_at))}</span></span></span></button>`).join('');
}

function renderCommand() {
  const { overview, botCity, tasks, activity, ai: aiEnvelope, usage } = state.data;
  const ai = aiEnvelope.ai || {};
  const business = overview.business;
  const counts = overview.counts;
  const agents = botCity.agents || [];
  const canExecute = memberPermissions().includes('ai.execute');
  const ready = Boolean(ai.configured) && canExecute;
  const runtimeNote = !canExecute ? 'Your role can inspect the workspace but not queue work.' : ready ? 'Sensitive external actions are held for human approval. The runtime has no external tools.' : ai.reason || 'The AI provider is not configured in this local runtime. No task can be created here.';
  const approvals = (tasks.tasks || []).filter((task) => task.status === 'needs_approval');
  const failedTasks = (tasks.tasks || []).filter((task) => task.status === 'failed');
  const open = (tasks.tasks || []).filter((task) => ['queued', 'running'].includes(task.status));
  const totalTokens = Number(overview.usage.totalTokens || 0);
  const command = `<section class="panel command-panel">
    <div class="panel-body">
      <div class="command-intro"><div><h2>Issue a directive</h2><p>Send work to one agent. Automatic routing is not exposed by the backend, so the operator selects the specialist.</p></div><span class="command-runtime"><span class="status-dot ${ready ? 'working' : 'paused'}"></span>${ready ? 'Engine ready' : 'Engine unavailable'}</span></div>
      <form id="command-form" class="command-form">
        <div class="field"><label for="command-prompt">Directive</label><textarea id="command-prompt" name="prompt" maxlength="4000" placeholder="Describe the work, the context and the expected draft" ${ready ? '' : 'disabled'}></textarea></div>
        <div class="command-controls"><div class="field"><label for="command-agent">Agent</label><select id="command-agent" name="agentId" ${ready ? '' : 'disabled'}>${agents.map((agent) => `<option value="${esc(agent.key)}">${esc(agent.name)} · ${esc(agent.role)}</option>`).join('')}</select></div><button class="button primary" type="submit" ${ready ? '' : 'disabled'}>Queue directive</button></div>
      </form>
      <p class="command-note ${ready ? '' : 'disabled'}"><span class="status-dot ${ready ? 'working' : 'paused'}"></span>${esc(runtimeNote)}</p>
    </div>
  </section>`;
  const list = agents.length ? agents.map((agent) => agentRow(agent, state.selectedAgent === agent.id)).join('') : empty('No agent registry', 'The tenant has no agent rows.');
  const approvalBody = approvals.length ? approvals.slice(0, 3).map((task) => `<button class="list-row" type="button" data-task="${esc(task.id)}"><span class="kind-dot approval"></span><span class="list-main"><span class="list-title">${esc(task.title)}</span><span class="list-sub"><span>needs approval</span><span class="sep">·</span><span>${esc(taskAgentName(task))}</span><span class="sep">·</span><span>${esc(date(task.updated_at || task.created_at))}</span></span></span></button>`).join('') : empty('No approvals waiting', 'No human decision is queued.');
  const activityBody = (activity.activity || []).length ? activity.activity.slice(0, 5).map(activityRow).join('') : empty('No activity recorded', 'Events appear here after real backend activity.');
  $('#view').innerHTML = `
    ${pageHead(`Workspace / ${business.name}`, 'Command center', `${business.industry} · ${overview.membership?.role || 'member'} workspace · ${business.slug}`, `<button class="button secondary" type="button" data-route="bot-city">${icon('city')} Open Agent Center</button>`)}
    ${metrics([
      { label: 'Agents enabled', value: `${agents.filter((agent) => agent.enabled).length}<span class="muted">/${agents.length}</span>`, note: `${counts.members || 0} member${counts.members === 1 ? '' : 's'} · tenant isolated` },
      { label: 'Open tasks', value: number(open.length), note: `${number(counts.tasks || 0)} recorded · ${number(counts.tasksFailed || 0)} failed` },
      { label: 'Awaiting approval', value: number(approvals.length), note: approvals.length ? 'Human decision required' : 'Queue clear', signal: approvals.length > 0 },
      { label: 'Tokens recorded', value: number(totalTokens), note: `${number(overview.usage.requests || 0)} provider requests` }
    ])}
    <div class="grid-main">
      <div class="stack">
        ${command}
        <section class="section"><div class="section-head"><div><h2 class="section-title">Agent floor</h2><p class="section-note">Stored status and current task from the authenticated Agent Center projection. Select a signal to inspect the record.</p></div><button class="button small quiet" type="button" data-route="agents">View all ${icon('arrow')}</button></div><div class="panel"><div class="signal-board-wrap"><span class="signal-board-label">Agent signals</span>${signalBoard(agents)}</div>${list}</div></section>
        ${failedTasks.length ? panel('Failed tasks', `${failedTasks.length} need attention`, `<div class="panel-body tight">${tasksList(failedTasks)}</div>`) : ''}
        <div class="grid-even"><div>${panel('Approvals', `${approvals.length} waiting`, `<div class="panel-body tight">${approvalBody}</div>`)}</div><div>${panel('Recent activity', `${(activity.activity || []).length} events`, `<div class="panel-body tight">${activityBody}</div>`)}</div></div>
      </div>
      <div class="stack">
        ${panel('Runtime', 'read-only', `<div class="panel-body"><div class="fact-list">
          <div class="fact-row"><span>Provider</span><strong>${esc(ai.provider || 'not configured')}</strong></div>
          <div class="fact-row"><span>Model</span><strong>${esc(ai.model || '—')}</strong></div>
          <div class="fact-row"><span>Execution</span><strong>${esc(ai.executionMode || 'disabled')}</strong></div>
          <div class="fact-row"><span>Browser ready</span><strong>${ai.configured ? 'yes' : 'no'}</strong></div>
          <div class="fact-row"><span>Usage rows</span><strong>${usage && !usage.__unavailable ? (usage.usage || []).length : 'unavailable'}</strong></div>
        </div><div class="notice" style="margin:14px 0 0">${icon('alert')} ${esc(ai.reason || 'No provider credentials are present.')}</div><button class="button secondary" style="width:100%;margin-top:10px" type="button" data-route="ai-engine">Open AI engine</button></div>`)}
        ${panel('Quick access', 'workspace', `<div class="panel-body tight"><div class="list"><button class="list-row" type="button" data-route="departments"><span class="list-main"><span class="list-title">Departments</span><span class="list-sub">Grouping and assignment</span></span><span class="chevron">${icon('chevron')}</span></button><button class="list-row" type="button" data-route="approvals"><span class="list-main"><span class="list-title">Approvals</span><span class="list-sub">${approvals.length} waiting</span></span><span class="chevron">${icon('chevron')}</span></button><button class="list-row" type="button" data-route="settings"><span class="list-main"><span class="list-title">Settings</span><span class="list-sub">Business context</span></span><span class="chevron">${icon('chevron')}</span></button></div></div>`)}
        ${panel('Boundary', 'docs', `<div class="panel-body"><p class="section-note">This client uses only documented session APIs. It never sees provider keys, D1 credentials or system prompts.</p><a class="text-button" href="/docs/AVENORIS-BACKEND-API.md" target="_blank" rel="noreferrer">API contract ${icon('external')}</a></div>`)}
      </div>
    </div>`;
}

function statusCounts(agents) {
  return (agents || []).reduce((counts, agent) => {
    const key = statusClass(agent.status);
    counts[key] = (counts[key] || 0) + 1;
    return counts;
  }, { working: 0, attention: 0, idle: 0, paused: 0 });
}

function clockTime(value) {
  if (!value) return 'stored projection';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return 'stored projection';
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }).format(parsed);
}

function networkData(botCity, overview) {
  const business = botCity.business || overview?.business || {};
  const counts = overview?.counts || {};
  const agents = (botCity.agents || []).map((agent) => {
    const department = agentDepartment(agent.key);
    return {
      id: agent.id,
      key: agent.key,
      name: agent.name,
      role: agent.role,
      status: agent.status,
      statusLabel: statusLabel(agent.status),
      task: agent.currentTask?.title || null,
      departmentId: department.id,
      departmentName: department.name
    };
  });
  const summary = statusCounts(botCity.agents || []);
  const enabled = (botCity.agents || []).filter((agent) => agent.enabled).length;
  const state = summary.attention
    ? 'attention'
    : summary.working
      ? 'working'
      : summary.paused
        ? 'paused'
        : 'idle';
  const stateLabel = summary.attention
    ? `${summary.attention} waiting on approval`
    : summary.working
      ? `${summary.working} working now`
      : `${enabled} enabled · no active task`;
  return {
    core: {
      name: business.name || 'Workspace',
      meta: `${agents.length} agents · ${business.industry || 'tenant isolated'}`,
      state,
      stateLabel
    },
    agents,
    departments: DEPARTMENTS.map((department) => ({ id: department.id, name: department.name })),
    systems: [
      {
        id: 'workflows',
        label: 'Workflows',
        value: Number(counts.workflows || 0),
        meta: `${Number(counts.workflowsActive || 0)} active`,
        connected: Number(counts.workflowsActive || 0) > 0
      },
      {
        id: 'integrations',
        label: 'Integrations',
        value: Number(counts.integrations || 0),
        meta: `${Number(counts.integrationsConnected || 0)} connected`,
        connected: Number(counts.integrationsConnected || 0) > 0
      }
    ]
  };
}

function signalBoard(agents) {
  if (!agents.length) return '';
  return `<div class="signal-board" aria-label="Agent signals from the stored projection">
    <svg class="signal-board-line" viewBox="0 0 100 2" preserveAspectRatio="none" aria-hidden="true"><path d="M0 1H100"/></svg>
    ${agents.map((agent) => {
      const status = statusClass(agent.status);
      const label = `${agent.name}, ${statusLabel(agent.status)}${agent.currentTask?.title ? `, ${agent.currentTask.title}` : ''}`;
      return `<button class="signal-node ${status}" type="button" data-agent="${esc(agent.id)}" title="${esc(label)}" aria-label="${esc(label)}"><span>${esc(agent.key.slice(0, 2).toUpperCase())}</span><i></i></button>`;
    }).join('')}
  </div>`;
}

function agentReportHTML(id) {
  const { botCity } = state.data;
  const agents = botCity.agents || [];
  if (!id) {
    const counts = statusCounts(agents);
    const attention = agents.filter((agent) => agent.status === 'attention');
    return `<p class="report-kicker">Selection</p>
      <h3 class="report-title">Workforce</h3>
      <p class="report-copy">Select a station in the network to read that agent's stored record. The network is a projection, not a simulation.</p>
      <div class="report-grid">
        <div><span>Working</span><strong>${number(counts.working)}</strong></div>
        <div><span>Approval</span><strong>${number(counts.attention)}</strong></div>
        <div><span>Idle</span><strong>${number(counts.idle)}</strong></div>
        <div><span>Paused</span><strong>${number(counts.paused)}</strong></div>
      </div>
      ${attention.length ? `<div class="report-section"><h4>Waiting on a decision</h4><div class="report-list">${attention.slice(0, 3).map((agent) => `<button class="report-task" type="button" data-agent="${esc(agent.id)}"><span class="kind-dot approval"></span><span><strong>${esc(agent.name)}</strong><small>${esc(agent.currentTask?.title || 'Approval required')}</small></span>${icon('chevron')}</button>`).join('')}</div></div>` : `<p class="report-note">${icon('check')} No approval is waiting.</p>`}
      <p class="report-hint">${icon('agents')} Click an agent node. Selecting again clears the filter.</p>`;
  }
  const agent = agents.find((row) => row.id === id);
  if (!agent) return `<p class="report-copy">This agent row is no longer in the projection.</p>`;
  const department = agentDepartment(agent.key);
  const status = statusClass(agent.status);
  return `<div class="report-identity">
      <span class="agent-glyph report-glyph">${esc(agent.key.slice(0, 2).toUpperCase())}</span>
      <div><h3 class="report-title">${esc(agent.name)}</h3><p class="report-role">${esc(agent.role || department.name)}</p></div>
    </div>
    <div class="report-status"><span class="status-line ${status}"><span class="status-dot ${status}"></span>${esc(statusLabel(agent.status))}</span><span>${esc(department.name)}</span></div>
    <div class="report-grid">
      <div><span>Tasks in window</span><strong>${number(agent.taskCountInWindow)}</strong></div>
      <div><span>Failures</span><strong>${number(agent.recentFailedExecutions)}</strong></div>
      <div><span>Available</span><strong>${agent.available ? 'yes' : 'no'}</strong></div>
      <div><span>Last activity</span><strong>${esc(agent.lastActivityAt ? date(agent.lastActivityAt) : '—')}</strong></div>
    </div>
    ${agent.currentTask ? `<div class="report-section"><h4>Current work</h4><button class="report-task" type="button" data-task="${esc(agent.currentTask.id)}"><span class="kind-dot ${agent.currentTask.status === 'needs_approval' ? 'approval' : ''}"></span><span><strong>${esc(agent.currentTask.title)}</strong><small>${esc(statusLabel(agent.currentTask.status))} · ${esc(date(agent.currentTask.updatedAt || agent.currentTask.createdAt))}</small></span>${icon('chevron')}</button></div>` : `<div class="report-section"><h4>Current work</h4><p class="report-note">No queued or running task in the stored window.</p></div>`}
    ${(agent.recentTasks || []).length ? `<div class="report-section"><h4>Recent tasks</h4><div class="report-list">${agent.recentTasks.slice(0, 4).map((task) => `<button class="report-task" type="button" data-task="${esc(task.id)}"><span class="kind-dot ${task.status === 'failed' ? 'error' : task.status === 'needs_approval' ? 'approval' : task.status === 'completed' ? 'completed' : ''}"></span><span><strong>${esc(task.title)}</strong><small>${esc(statusLabel(task.status))} · ${esc(date(task.updatedAt || task.createdAt))}</small></span>${icon('chevron')}</button>`).join('')}</div></div>` : ''}
    <div class="report-section"><h4>Capabilities</h4><div class="tag-list">${(agent.capabilities || []).slice(0, 5).map((capability) => `<span class="tag">${esc(capability)}</span>`).join('') || '<span class="tag">None declared</span>'}</div></div>
    <div class="report-actions"><button class="button secondary" type="button" data-agent="${esc(agent.id)}">Open full record</button></div>`;
}

function renderAgentReport(id) {
  state.selectedAgent = id || null;
  const body = $('#agent-report');
  if (body) body.innerHTML = agentReportHTML(id);
  const meta = $('#report-meta');
  if (meta) meta.textContent = id ? 'agent record' : 'no selection';
}

function flashChangedAgents(previous, next) {
  const before = new Map((previous?.agents || []).map((agent) => [agent.id, agent.status]));
  (next?.agents || []).forEach((agent) => {
    if (!before.has(agent.id) || before.get(agent.id) === agent.status) return;
    $$(`[data-network-agent="${agent.id}"]`).forEach((node) => {
      node.classList.add('just-changed');
      setTimeout(() => node.classList.remove('just-changed'), 1600);
    });
  });
}

let livePaused = false;

function startLiveProjection() {
  stopLive?.();
  stopLive = null;
  if (!networkView || !window.Avenoris?.poll) return;
  const stamp = $('#live-stamp');
  const dot = $('#live-dot');
  const tick = async () => {
    if (state.route !== 'bot-city' || !networkView) return;
    try {
      const next = await api('/api/business/bot-city');
      const previous = state.data.botCity;
      state.data.botCity = next;
      networkView.update(networkData(next, state.data.overview));
      if (stamp) stamp.textContent = `projection ${clockTime(next.generatedAt)}`;
      if (dot) dot.classList.remove('paused');
      flashChangedAgents(previous, next);
      if (state.selectedAgent) renderAgentReport(state.selectedAgent);
    } catch {
      if (stamp) stamp.textContent = 'projection refresh failed';
      if (dot) dot.classList.add('paused');
    }
  };
  stopLive = Avenoris.poll(tick, 20000);
}

function renderCityPage() {
  const { botCity, overview, activity } = state.data;
  const agents = botCity.agents || [];
  const counts = overview?.counts || {};
  const summary = statusCounts(agents);
  const unstaffed = DEPARTMENTS.filter(
    (department) => !agents.some((agent) => department.keys.includes(agent.key))
  );
  $('#view').innerHTML = `
    ${pageHead('Workspace / Agent Center', 'Agent Center', 'Seven specialists, their department stations and the tenant systems they belong to. Every path follows stored state; nothing is simulated.', `<span class="legend"><span><span class="status-dot working"></span>working</span><span><span class="status-dot attention"></span>approval</span><span><span class="status-dot"></span>idle</span><span><span class="status-dot paused"></span>paused</span></span>`)}
    <div class="agent-center">
      <section class="panel network-panel">
        <div class="panel-head network-head">
          <div><h2>Agent network</h2><p class="network-sub">Core, department stations, agents and tenant systems. Flowing lines mark stored work in progress or a waiting approval.</p></div>
          <div class="network-live"><span class="live-dot${livePaused ? ' paused' : ''}" id="live-dot" aria-hidden="true"></span><span id="live-stamp">projection ${clockTime(botCity.generatedAt)}</span><button class="button small quiet" type="button" data-live-toggle aria-pressed="${!livePaused}">${livePaused ? 'Resume auto' : 'Pause auto'}</button></div>
        </div>
        <div id="agent-network" class="network-stage" role="group" aria-label="Agent network. Each agent is also listed below on small screens."></div>
        <div class="network-foot"><span>${number(agents.length)} agents · ${number(summary.working)} working · ${number(summary.attention)} waiting · ${number(summary.idle)} idle</span><span>${unstaffed.length ? `Unstaffed: ${unstaffed.map((department) => esc(department.name)).join(' · ')}` : 'All departments staffed'}</span></div>
      </section>
      <aside class="agent-aside">
        <section class="panel report-panel">
          <div class="panel-head"><h2>Inspector</h2><span class="meta" id="report-meta">no selection</span></div>
          <div class="panel-body" id="agent-report"></div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>Tenant systems</h2><span class="meta">stored counts</span></div>
          <div class="panel-body">
            <div class="system-row"><span>Workflows</span><strong>${number(counts.workflows || 0)}</strong><em>${number(counts.workflowsActive || 0)} active</em></div>
            <div class="system-row"><span>Integrations</span><strong>${number(counts.integrations || 0)}</strong><em>${number(counts.integrationsConnected || 0)} connected</em></div>
            <p class="section-note" style="margin-top:12px">Systems are drawn as satellites of the workspace because they belong to the tenant. The database stores no agent-to-workflow mapping, so no such edge is invented.</p>
          </div>
        </section>
      </aside>
    </div>
    <div class="grid-even" style="margin-top:12px">
      ${panel('Recent activity', `${(activity.activity || []).length} events`, (activity.activity || []).length ? `<div class="panel-body tight">${activity.activity.slice(0, 5).map(activityRow).join('')}</div>` : `<div class="panel-body tight">${empty('No activity recorded', 'The backend has not stored any business activity yet.')}</div>`)}
      ${panel('Projection limits', 'honest data', `<div class="panel-body"><div class="fact-list"><div class="fact-row"><span>Task progress</span><strong>not measured</strong></div><div class="fact-row"><span>Agent activity events</span><strong>not stored</strong></div><div class="fact-row"><span>Agent-to-workflow mapping</span><strong>not stored</strong></div><div class="fact-row"><span>Agent management</span><strong>no endpoint</strong></div></div><p class="section-note" style="margin-top:12px">The network reads the authenticated Bot City projection. Statuses derive from stored enabled state, server policy and task status; movement and conversations are not exposed.</p></div>`)}
    </div>`;

  const stage = $('#agent-network');
  if (stage && window.Avenoris?.network) {
    networkView = Avenoris.network(stage, networkData(botCity, overview), {
      selectedId: state.selectedAgent,
      onSelect: (id) => {
        renderAgentReport(id);
      }
    });
  }
  renderAgentReport(agents.some((agent) => agent.id === state.selectedAgent) ? state.selectedAgent : null);
  if (!livePaused) startLiveProjection();
}


function renderAgentsPage() {
  const agents = state.data.botCity.agents || [];
  $('#view').innerHTML = `
    ${pageHead('Workspace / AI agents', 'AI agents', 'Inspect the seven stored specialists, their permissions, current work and recent execution history.', `<span class="section-meta">${agents.length} provisioned</span>`)}
    <div class="toolbar">
      <div class="field"><label for="agent-search">Search agents</label><input id="agent-search" type="search" placeholder="Search" value="${esc(state.agentQuery)}"></div>
      <div class="field"><label for="agent-status">Filter status</label><select id="agent-status"><option value="all">All statuses</option><option value="working"${state.agentStatus === 'working' ? ' selected' : ''}>Working</option><option value="attention"${state.agentStatus === 'attention' ? ' selected' : ''}>Attention</option><option value="idle"${state.agentStatus === 'idle' ? ' selected' : ''}>Idle</option><option value="paused"${state.agentStatus === 'paused' ? ' selected' : ''}>Paused</option></select></div>
      <div class="field"><label for="agent-dept">Filter department</label><select id="agent-dept"><option value="all">All departments</option>${DEPARTMENTS.map((department) => `<option value="${department.id}">${esc(department.name)}</option>`).join('')}<option value="command">Command layer</option></select></div>
    </div>
    <section class="panel agent-registry-panel"><div class="panel-head"><h2>Registry</h2><span class="meta">read-only API</span></div><div class="table-wrap"><table class="data"><thead><tr><th>Agent</th><th>Department</th><th>Status</th><th>Current work</th><th class="num">Tasks</th><th class="num">Failures</th><th>Last activity</th></tr></thead><tbody id="agent-table-body">${agents.map((agent) => {
      const department = agentDepartment(agent.key);
      return `<tr class="clickable" tabindex="0" data-agent="${esc(agent.id)}" data-name="${esc(`${agent.name} ${agent.key} ${department.name}`.toLowerCase())}" data-status="${esc(statusClass(agent.status))}" data-department="${esc(department.id)}"><td class="primary"><span class="agent-identity"><span class="agent-glyph">${esc(agent.key.slice(0, 2).toUpperCase())}</span><span class="agent-copy"><span class="agent-name">${esc(agent.name)}</span><span class="agent-role">${esc(agent.role)}</span></span></span></td><td>${esc(department.name)}</td><td><span class="status-line ${statusClass(agent.status)}"><span class="status-dot ${statusClass(agent.status)}"></span>${esc(statusLabel(agent.status))}</span></td><td class="task-title">${esc(agent.currentTask?.title || '—')}</td><td class="num">${number(agent.taskCountInWindow)}</td><td class="num">${number(agent.recentFailedExecutions)}</td><td class="num">${esc(agent.lastActivityAt ? date(agent.lastActivityAt) : '—')}</td></tr>`;
    }).join('')}</tbody></table></div></section>
    <div class="agent-cards" id="agent-cards">${agents.map((agent) => agentCard(agent)).join('')}</div><p class="section-note" style="margin-top:10px">Department labels are a frontend grouping of the backend's agent roles. The agent registry is read-only; no enable, disable or configuration endpoint exists yet.</p>`;
  applyAgentFilters();
}

function applyAgentFilters() {
  const query = $('#agent-search')?.value.toLowerCase().trim() || '';
  const status = $('#agent-status')?.value || 'all';
  const department = $('#agent-dept')?.value || 'all';
  state.agentQuery = query;
  state.agentStatus = status;
  $$('#agent-table-body tr, .agent-card').forEach((row) => {
    const matches = (!query || row.dataset.name.includes(query)) && (status === 'all' || row.dataset.status === status) && (department === 'all' || row.dataset.department === department);
    row.hidden = !matches;
  });
}

function renderDepartmentsPage() {
  const selected = DEPARTMENTS.find((department) => department.id === state.selectedDepartment) || DEPARTMENTS[0];
  const agents = departmentAgents(selected);
  const tasks = (state.data.tasks.tasks || []).filter((task) => agents.some((agent) => agent.id === task.agent_id));
  const rows = DEPARTMENTS.map((department) => {
    const departmentAgents = departmentAgentsFiltered(department);
    const active = departmentAgents.filter((agent) => ['working', 'attention'].includes(agent.status)).length;
    return `<button class="list-row${selected.id === department.id ? ' selected' : ''}" type="button" data-department="${department.id}"><span class="kind-dot ${active ? 'approval' : ''}"></span><span class="list-main"><span class="list-title">${esc(department.name)}</span><span class="list-sub"><span>${departmentAgents.length} agent${departmentAgents.length === 1 ? '' : 's'}</span><span class="sep">·</span><span>${active} active or attention</span></span></span><span class="chevron">${icon('chevron')}</span></button>`;
  }).join('');
  $('#view').innerHTML = `
    ${pageHead('Workspace / Departments', 'Departments', 'The operating structure around the seven specialists. Department membership is a presentation grouping of stored agent roles.', `<span class="section-meta">7 departments</span>`)}
    <div class="grid-main"><div class="panel">${rows}</div><div class="stack" id="department-detail">${panel(selected.name, `${agents.length} agents`, `<div class="panel-body"><p class="detail-copy">${esc(selected.remit)}.</p><div class="fact-list" style="margin-top:14px"><div class="fact-row"><span>Assigned agents</span><strong>${agents.length}</strong></div><div class="fact-row"><span>Stored tasks</span><strong>${tasks.length}</strong></div><div class="fact-row"><span>Connected workflows</span><strong>no API</strong></div></div>${agents.length ? `<div class="section" style="margin-top:16px">${agents.map((agent) => `<button class="list-row" type="button" data-agent="${esc(agent.id)}"><span class="agent-glyph">${esc(agent.key.slice(0, 2).toUpperCase())}</span><span class="list-main"><span class="list-title">${esc(agent.name)}</span><span class="list-sub">${esc(agent.role)}</span></span><span class="status-dot ${statusClass(agent.status)}"></span></button>`).join('')}</div>` : `<div class="notice warning" style="margin-top:14px">${icon('alert')} No agent is provisioned for this department. The structure exists for future staffing.</div>`}</div>`)}${panel('Boundary', 'read-only', `<div class="panel-body"><p class="section-note">Workflows and integrations have database tables but no public API yet. No department relationship is invented here.</p></div>`)}</div></div>`;
}

function departmentAgentsFiltered(department) {
  return (state.data?.botCity?.agents || []).filter((agent) => department.keys.includes(agent.key));
}

function taskRows(tasks) {
  if (!tasks.length) return `<tr><td colspan="6"><div class="empty-state"><strong>No tasks recorded</strong>Task rows appear after a real AI execution. No priority, progress or synthetic task data is shown.</div></td></tr>`;
  return tasks.map((task) => `<tr class="clickable" tabindex="0" data-task="${esc(task.id)}" data-title="${esc((task.title || '').toLowerCase())}" data-status="${esc(task.status)}"><td><span class="task-title">${esc(task.title || 'Untitled task')}</span><span class="task-sub">${esc(short(task.output || 'No output recorded', 80))}</span></td><td>${esc(taskAgentName(task))}</td><td><span class="status-line ${esc(statusClass(task.status))}"><span class="status-dot ${esc(statusClass(task.status))}"></span>${esc(statusLabel(task.status))}</span></td><td class="num">${esc(date(task.created_at))}</td><td class="num">${esc(date(task.updated_at || task.created_at))}</td><td class="actions"><span class="text-button">Inspect ${icon('chevron')}</span></td></tr>`).join('');
}
function taskToolbar() {
  return `<div class="toolbar"><div class="field"><label for="task-search">Search tasks</label><input id="task-search" type="search" placeholder="Search" value="${esc(state.taskQuery)}"></div><div class="field"><label for="task-status">Filter status</label><select id="task-status"><option value="all">All statuses</option>${['needs_approval', 'queued', 'running', 'completed', 'failed'].map((status) => `<option value="${status}"${state.taskStatus === status ? ' selected' : ''}>${esc(statusLabel(status))}</option>`).join('')}</select></div></div>`;
}
function renderTasksPage() {
  const tasks = state.data.tasks.tasks || [];
  $('#view').innerHTML = `
    ${pageHead('Workspace / Tasks', 'Tasks', 'Stored execution records from the authenticated tenant. Open a row to inspect the output and approval context.', `<span class="section-meta">${tasks.length} records</span>`)}
    ${taskToolbar()}
    <section class="panel"><div class="table-wrap"><table class="data"><thead><tr><th>Task</th><th>Agent</th><th>Status</th><th class="num">Created</th><th class="num">Updated</th><th></th></tr></thead><tbody id="task-table-body">${taskRows(tasks)}</tbody></table></div></section>
    <p class="section-note" style="margin-top:10px">The backend exposes no priority, progress percentage or task-detail endpoint. These rows use the documented task list fields only.</p>`;
}
function applyTaskFilters() {
  const query = $('#task-search')?.value.toLowerCase().trim() || '';
  const status = $('#task-status')?.value || 'all';
  state.taskQuery = query;
  state.taskStatus = status;
  $$('#task-table-body tr[data-task]').forEach((row) => {
    row.hidden = !((!query || row.dataset.title.includes(query)) && (status === 'all' || row.dataset.status === status));
  });
}
function renderApprovalsPage() {
  const tasks = (state.data.tasks.tasks || []).filter((task) => task.status === 'needs_approval');
  const owner = isOwner();
  $('#view').innerHTML = `
    ${pageHead('Workspace / Approvals', 'Approvals', 'Work that is waiting for an operator decision. Approving marks a task complete; rejecting closes it as failed.', `<span class="section-meta">${tasks.length} waiting</span>`)}
    <section class="panel">${tasks.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>Task</th><th>Agent</th><th class="num">Waiting since</th><th class="actions">Decision</th></tr></thead><tbody>${tasks.map((task) => `<tr><td><span class="task-title">${esc(task.title)}</span><span class="task-sub">${esc(short(task.output || 'No output recorded', 90))}</span></td><td>${esc(taskAgentName(task))}</td><td class="num">${esc(date(task.created_at))}</td><td class="actions"><button class="button small secondary" type="button" data-task="${esc(task.id)}">Inspect</button>${owner ? ` <button class="button small primary" type="button" data-decision="approve" data-task="${esc(task.id)}">Approve</button> <button class="button small danger" type="button" data-decision="reject" data-task="${esc(task.id)}">Reject</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : empty('No approvals waiting', 'The approval queue is clear. New gated work will appear here.')}</section>${owner ? '' : '<p class="section-note" style="margin-top:10px">Decisions are limited to the business owner. This view is read-only for your role.</p>'}`;
}

function renderActivityPage() {
  const activity = state.data.activity.activity || [];
  $('#view').innerHTML = `
    ${pageHead('Workspace / Activity log', 'Activity log', 'Business-wide events stored by the backend. This feed does not carry per-agent attribution.', `<span class="section-meta">${activity.length} events</span>`)}
    <div class="toolbar"><div class="field"><label for="activity-kind">Filter kind</label><select id="activity-kind"><option value="all">All event kinds</option>${['approval', 'completed', 'error', 'system'].map((kind) => `<option value="${kind}"${state.activityKind === kind ? ' selected' : ''}>${kind}</option>`).join('')}</select></div></div>
    <section class="panel"><div class="panel-body tight">${activity.length ? activity.map((event) => `<div class="list-row" data-kind="${esc(event.kind)}"><span class="kind-dot ${['approval', 'completed', 'error'].includes(event.kind) ? event.kind : ''}"></span><div class="list-main"><div class="list-title">${esc(event.detail)}</div><div class="list-sub"><span>${esc(event.kind)}</span><span class="sep">·</span><span>${esc(date(event.created_at))}</span></div></div></div>`).join('') : empty('No activity recorded', 'No business events are stored yet.')}</div></section>`;
}
function applyActivityFilter() {
  const kind = $('#activity-kind')?.value || 'all';
  state.activityKind = kind;
  $$('[data-kind]').forEach((row) => { row.hidden = kind !== 'all' && row.dataset.kind !== kind; });
}

function renderUnavailable(kind) {
  const labels = {
    workflows: ['Workflows', 'Workflow orchestration', 'The database schema contains a workflows table, but the backend does not expose a workflow API yet.'],
    integrations: ['Integrations', 'Connected tools', 'The schema contains an integrations table, but there is no endpoint to connect, inspect or revoke a tool.'],
    memory: ['Shared memory', 'Business context', 'No persistent shared-memory table or API is exposed. This surface is intentionally empty.'],
    unknown: ['Not found', 'Unknown screen', 'The requested workspace screen does not exist.']
  };
  const [title, heading, copy] = labels[kind] || labels.unknown;
  const counts = state.data?.overview?.counts || {};
  const facts = kind === 'workflows' ? [['Schema records', number(counts.workflows || 0)], ['Active', number(counts.workflowsActive || 0)], ['Read endpoint', 'not exposed'], ['Write endpoint', 'not exposed']]
    : kind === 'integrations' ? [['Schema records', number(counts.integrations || 0)], ['Connected', number(counts.integrationsConnected || 0)], ['Read endpoint', 'not exposed'], ['Configuration', 'not exposed']]
      : [['Memory endpoint', 'not exposed'], ['Persistent store', 'not exposed'], ['Agent access', 'not exposed'], ['Search', 'unavailable']];
  $('#view').innerHTML = `${pageHead(`Workspace / ${title}`, title, 'A clearly marked capability boundary, not a simulated workspace.')}
    <div class="unavailable"><div class="unavailable-copy"><h2>${esc(heading)} is not available</h2><p>${esc(copy)} Avenoris will not invent a successful workflow, connection or memory result to fill this screen.</p><p class="section-note" style="margin-top:14px">This is intentionally read-only until the backend contract adds the required endpoint.</p></div><div class="panel"><div class="panel-body"><div class="fact-list">${facts.map(([label, value]) => `<div class="fact-row"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`).join('')}</div><a class="text-button" style="display:inline-flex;margin-top:14px" href="/docs/AVENORIS-BACKEND-API.md" target="_blank" rel="noreferrer">Read the API contract ${icon('external')}</a></div></div></div>`;
}

function renderAnalyticsPage() {
  const { overview, usage } = state.data;
  const ai = state.data.ai.ai || {};
  const counts = overview.counts || {};
  const usageRows = usage && !usage.__unavailable ? usage.usage || [] : [];
  const total = Number(counts.tasks || 0);
  const failed = Number(counts.tasksFailed || 0);
  const approval = Number(counts.tasksApproval || 0);
  const active = Number(counts.tasksActive || 0);
  const completed = Math.max(total - failed - approval - active, 0);
  $('#view').innerHTML = `${pageHead('Workspace / Analytics', 'Analytics', 'Current totals from the stored workspace. There is no historical time series; this screen compares the states the API actually returns.', `<span class="section-meta">current snapshot</span>`)}
    ${metrics([
      { label: 'Tasks recorded', value: number(total), note: `${number(failed)} failed` },
      { label: 'Approval queue', value: number(approval), note: approval ? 'decision needed' : 'clear' },
      { label: 'Provider requests', value: number(overview.usage.requests || 0), note: `${usageRows.length} usage rows available` },
      { label: 'Total tokens', value: number(overview.usage.totalTokens || 0), note: ai.configured ? 'runtime ready' : 'runtime disabled' }
    ])}
    <div class="grid-main">
      <section class="panel"><div class="panel-head"><h2>Task state</h2><span class="meta">derived from aggregate counts</span></div><div class="panel-body"><div id="analytics-bars"></div><p class="section-note" style="margin-top:12px">Completed is the remainder of the stored total after active, approval and failed. The API exposes no per-state history, so this is a current distribution, not a trend.</p></div></section>
      <div class="stack">
        ${panel('Measurement limits', 'honest data', `<div class="panel-body"><div class="fact-list"><div class="fact-row"><span>Task history</span><strong>newest 30 only</strong></div><div class="fact-row"><span>Usage history</span><strong>newest 50 only</strong></div><div class="fact-row"><span>Cost data</span><strong>not exposed</strong></div><div class="fact-row"><span>Trend window</span><strong>not defined</strong></div></div><p class="section-note" style="margin-top:12px">A historical chart needs a documented measurement window. Until the backend exposes one, this screen does not draw a trend.</p></div>`)}
        ${panel('Current load', 'aggregate', `<div class="panel-body"><div class="fact-row"><span>Avg latency</span><strong>${number(overview.usage.avgLatencyMs || 0)} ms</strong></div><div class="fact-row"><span>Input tokens</span><strong>${number(overview.usage.inputTokens || 0)}</strong></div><div class="fact-row"><span>Output tokens</span><strong>${number(overview.usage.outputTokens || 0)}</strong></div><div class="fact-row"><span>Open tasks</span><strong>${number(active)}</strong></div></div>`)}
      </div>
    </div>`;
  const target = $('#analytics-bars');
  if (target && window.Avenoris?.barChart) {
    barView = Avenoris.barChart(target, {
      label: 'Task state distribution',
      height: 208,
      items: [
        { label: 'Completed', short: 'Completed', value: completed },
        { label: 'Active', short: 'Active', value: active },
        { label: 'Approval', short: 'Approval', value: approval, accent: true },
        { label: 'Failed', short: 'Failed', value: failed }
      ]
    });
  }
}

function renderAiEnginePage() {
  const ai = state.data.ai.ai || {};
  const configured = Boolean(ai.configured);
  $('#view').innerHTML = `${pageHead('Management / AI engine', 'AI engine', 'Server-side provider and execution state. This screen is read-only; credentials never enter the browser.', `<span class="status-line ${configured ? 'completed' : 'failed'}"><span class="status-dot ${configured ? 'working' : 'paused'}"></span>${configured ? 'ready' : 'not connected'}</span>`)}
    <div class="grid-main"><div class="stack"><section class="panel"><div class="panel-head"><h2>Runtime</h2><span class="meta">session-scoped</span></div><div class="panel-body"><div class="fact-list"><div class="fact-row"><span>Configured</span><strong>${configured ? 'yes' : 'no'}</strong></div><div class="fact-row"><span>Provider</span><strong>${esc(ai.provider || 'not configured')}</strong></div><div class="fact-row"><span>Model</span><strong>${esc(ai.model || '—')}</strong></div><div class="fact-row"><span>Provider credentials</span><strong>${ai.providerConfigured ? 'present server-side' : 'absent'}</strong></div><div class="fact-row"><span>Model allowlisted</span><strong>${ai.modelAllowed ? 'yes' : 'no'}</strong></div><div class="fact-row"><span>Execution mode</span><strong>${esc(ai.executionMode || 'disabled')}</strong></div></div><div class="notice ${configured ? '' : 'warning'}" style="margin-top:14px">${icon('alert')} ${esc(ai.reason || 'The backend has not reported a runtime reason.')}</div></div></section>
      <section class="panel"><div class="panel-head"><h2>Controls</h2><span class="meta">server owned</span></div><div class="panel-body"><p class="section-note">Provider keys, model allowlists and disabled agents are configured on the Worker. The browser has no endpoint to read or change secrets.</p><div class="fact-list" style="margin-top:12px"><div class="fact-row"><span>Secret exposure</span><strong>none</strong></div><div class="fact-row"><span>Legacy operator API</span><strong>not used</strong></div><div class="fact-row"><span>Automatic routing</span><strong>not implemented</strong></div></div></div></section></div>
      <div class="stack">${panel('Approval policy', 'human control', `<div class="panel-body"><p class="detail-copy">Sensitive external actions are held for a human decision by the Worker, for every agent. Browser execution still requires a session, CSRF and the ai.execute permission.</p><div class="fact-row" style="margin-top:12px"><span>Runtime tools</span><strong>none</strong></div><div class="fact-row"><span>Output state</span><strong>draft / approval</strong></div></div>`)}${panel('API contract', 'documented', `<div class="panel-body"><p class="section-note">This screen reads <span class="mono">GET /api/business/ai/status</span> only.</p><a class="text-button" style="display:inline-flex;margin-top:12px" href="/docs/AVENORIS-BACKEND-API.md" target="_blank" rel="noreferrer">Open API contract ${icon('external')}</a></div>`)}</div></div>`;
}

function renderUsagePage() {
  const { overview, usage } = state.data;
  const rows = usage && !usage.__unavailable ? usage.usage || [] : [];
  const available = usage && !usage.__unavailable;
  const chronological = rows.slice().reverse();
  const points = chronological.slice(-30).map((row) => ({
    label: `${date(row.created_at)} · ${agentById(row.agent_id)?.name || short(row.agent_id, 12)}`,
    value: Number(row.total_tokens || 0)
  }));
  const chart = available && rows.length
    ? `<section class="panel usage-panel"><div class="panel-head"><h2>Tokens per provider attempt</h2><span class="meta">newest ${Math.min(rows.length, 30)} · not a billing series</span></div><div class="panel-body"><div id="usage-chart" class="usage-chart" aria-label="Tokens per provider attempt"></div><p class="section-note" style="margin-top:10px">Each point is one stored provider attempt. The API has no cost column, so the chart shows tokens, not money.</p></div></section>`
    : '';
  $('#view').innerHTML = `${pageHead('Management / Usage & costs', 'Usage & costs', 'Provider usage recorded by the backend. Cost fields are not exposed, so no currency figure is invented.', `<span class="section-meta">${rows.length} usage rows</span>`)}
    ${metrics([{ label: 'Provider requests', value: number(overview.usage.requests || 0), note: 'stored aggregate' }, { label: 'Input tokens', value: number(overview.usage.inputTokens || 0), note: 'reported by provider' }, { label: 'Output tokens', value: number(overview.usage.outputTokens || 0), note: 'reported by provider' }, { label: 'Avg latency', value: `${number(overview.usage.avgLatencyMs || 0)}<span class="muted"> ms</span>`, note: 'provider attempts' }])}
    ${chart}
    <section class="panel"><div class="panel-head"><h2>Usage rows</h2><span class="meta">${available ? 'newest 50' : 'permission limited'}</span></div>${available ? (rows.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>Time</th><th>Agent</th><th>Provider</th><th>Model</th><th class="num">Input</th><th class="num">Output</th><th class="num">Total</th><th class="num">Latency</th><th>Status</th></tr></thead><tbody>${rows.map((row) => `<tr><td class="num">${esc(date(row.created_at))}</td><td>${esc(agentById(row.agent_id)?.name || short(row.agent_id, 12))}</td><td>${esc(row.provider)}</td><td>${esc(short(row.model, 26))}</td><td class="num">${number(row.input_tokens)}</td><td class="num">${number(row.output_tokens)}</td><td class="num">${number(row.total_tokens)}</td><td class="num">${number(row.latency_ms)} ms</td><td><span class="status-line ${row.status === 'failed' ? 'failed' : 'completed'}"><span class="status-dot ${row.status === 'failed' ? 'paused' : 'working'}"></span>${esc(row.status)}</span></td></tr>`).join('')}</tbody></table></div>` : empty('No usage rows', 'No provider attempt has been recorded for this business.')) : empty('Usage unavailable', usage?.message || 'The usage endpoint is not available to this session.')}</section>
    <p class="section-note" style="margin-top:10px">Token counts are provider-reported when available. The API has no cost column or billing integration.</p>`;
  if (points.length && window.Avenoris?.lineChart) {
    chartView = Avenoris.lineChart($('#usage-chart'), {
      points,
      label: 'Tokens per provider attempt',
      height: 224,
      format: (value) => number(value)
    });
  }
}

function renderTeamPage() {
  const { team } = state.data;
  const owner = canManageTeam();
  const members = team && !team.__unavailable ? team.members || [] : [];
  $('#view').innerHTML = `${pageHead('Management / Team', 'Team', 'People with access to this tenant. Roles and permissions are resolved by the backend session.', `<span class="section-meta">${team && !team.__unavailable ? `${members.length} member${members.length === 1 ? '' : 's'}` : 'restricted'}</span>`)}
    ${owner ? `<section class="panel" style="margin-bottom:12px"><div class="panel-head"><h2>Add an existing account</h2><span class="meta">owner only</span></div><div class="panel-body"><form id="team-form" class="settings-form"><div class="form-row"><div class="field"><label for="team-email">Account email</label><input id="team-email" type="email" autocomplete="email" placeholder="member@example.com" required></div><div class="field" style="align-self:end"><button class="button primary" type="submit">Add member</button></div></div><p class="section-note">The account must already exist. The backend has no invitation or consent flow.</p></form></div></section>` : ''}
    <section class="panel"><div class="panel-head"><h2>Members</h2><span class="meta">tenant scoped</span></div>${team && team.__unavailable ? `<div class="panel-body"><div class="notice warning">${icon('alert')} ${esc(team.message || 'Team administration is owner-only.')}</div></div>` : members.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>Person</th><th>Email</th><th>Role</th><th>Status</th><th class="num">Joined</th></tr></thead><tbody>${members.map((member) => `<tr><td class="primary"><span class="agent-identity"><span class="avatar">${esc(initials(member.display_name))}</span><span class="agent-copy"><span class="agent-name">${esc(member.display_name)}</span></span></span></td><td>${esc(member.email)}</td><td><span class="tag${member.role === 'owner' ? ' accent' : ''}">${esc(member.role)}</span></td><td>${esc(member.status)}</td><td class="num">${esc(date(member.created_at))}</td></tr>`).join('')}</tbody></table></div>` : empty('No members', 'No team membership rows are available.')}</section>`;
}

function renderSettingsPage() {
  const { overview } = state.data;
  const business = overview.business;
  const profile = business.profile || {};
  const editable = canManageSettings();
  const industryOptions = ['Barbershops & Salons', 'Healthcare', 'Construction', 'Real Estate', 'E-commerce', 'Logistics', 'Professional Services', 'Other'];
  $('#view').innerHTML = `${pageHead('Management / Settings', 'Settings', 'The tenant profile used by the business APIs. Changes are written through PATCH /api/business/settings.', `<span class="tag${editable ? '' : ' amber'}">${editable ? 'editable' : 'read only'}</span>`)}
    <div class="grid-main"><div class="panel"><div class="panel-head"><h2>Business profile</h2><span class="meta">server persisted</span></div><div class="panel-body">${editable ? `<form id="settings-form" class="settings-form"><div class="form-row"><div class="field"><label for="settings-name">Business name</label><input id="settings-name" value="${esc(business.name)}" required></div><div class="field"><label for="settings-industry">Industry</label><select id="settings-industry">${industryOptions.map((industry) => `<option${industry === business.industry ? ' selected' : ''}>${esc(industry)}</option>`).join('')}</select></div></div><div class="form-row"><div class="field"><label for="settings-city">City</label><input id="settings-city" value="${esc(profile.city || '')}" placeholder="Not set"></div><div class="field"><label for="settings-size">Team size</label><input id="settings-size" value="${esc(profile.teamSize || '')}" placeholder="Not set"></div></div><div class="field"><label for="settings-website">Website</label><input id="settings-website" type="url" value="${esc(profile.website || '')}" placeholder="https://"></div><div class="form-actions"><button class="button primary" type="submit">Save settings</button><span class="muted">CSRF protected</span></div></form>` : `<div class="notice warning">${icon('alert')} Your role can read this workspace but not change its settings.</div><div class="fact-list"><div class="fact-row"><span>Name</span><strong>${esc(business.name)}</strong></div><div class="fact-row"><span>Industry</span><strong>${esc(business.industry)}</strong></div><div class="fact-row"><span>Slug</span><strong>${esc(business.slug)}</strong></div></div>`}</div></div><div class="stack">${panel('Identity', 'read-only', `<div class="panel-body"><div class="fact-list"><div class="fact-row"><span>Business ID</span><strong>${esc(business.id)}</strong></div><div class="fact-row"><span>Status</span><strong>${esc(business.status)}</strong></div><div class="fact-row"><span>Created</span><strong>${esc(date(business.createdAt))}</strong></div><div class="fact-row"><span>Role</span><strong>${esc(overview.membership?.role || '—')}</strong></div></div></div>`)}${panel('Permission set', 'server resolved', `<div class="panel-body"><div class="tag-list">${(overview.membership?.permissions || []).map((permission) => `<span class="tag">${esc(permission)}</span>`).join('') || '—'}</div></div>`)}</div></div>`;
}

function renderPlatformPage() {
  if (state.me.user.platformRole !== 'platform_owner') {
    $('#view').innerHTML = `${pageHead('Platform / Businesses', 'Platform administration', 'This area is reserved for platform owners.')}<div class="notice warning">${icon('alert')} Your account does not have the platform_owner role. No platform-wide data is loaded or shown.</div>`;
    return;
  }
  const owner = state.data.owner;
  if (!owner || owner.__unavailable) {
    $('#view').innerHTML = `${pageHead('Platform / Businesses', 'Platform administration', 'Platform-wide aggregates from the authenticated owner API.')}<div class="notice warning">${icon('alert')} ${esc(owner?.message || 'The platform overview is unavailable.')}</div>`;
    return;
  }
  const totals = owner.totals || {};
  const businesses = owner.businesses || [];
  $('#view').innerHTML = `${pageHead('Platform / Businesses', 'Platform administration', 'Aggregates across registered businesses. Tenant content and prompts are not exposed here.', `<span class="section-meta">platform owner</span>`)}
    ${metrics([{ label: 'Businesses', value: number(totals.businesses), note: `${number(totals.activeBusinesses)} active` }, { label: 'Users', value: number(totals.users), note: 'registered accounts' }, { label: 'Agents', value: number(totals.agents), note: `${number(totals.tasks)} tasks` }, { label: 'Tokens', value: number(totals.tokens), note: `${number(totals.requests)} requests` }])}
    <div class="panel"><div class="panel-head"><h2>Registered businesses</h2><span class="meta">${businesses.length} rows</span></div><div class="table-wrap"><table class="data"><thead><tr><th>Business</th><th>Industry</th><th>Status</th><th class="num">Users</th><th class="num">Agents</th><th class="num">Tasks</th><th class="num">Tokens</th><th class="actions">Control</th></tr></thead><tbody>${businesses.map((business) => `<tr><td class="primary">${esc(business.name)}<span class="task-sub">${esc(business.slug)}</span></td><td>${esc(business.industry)}</td><td><span class="status-line ${business.status === 'active' ? 'completed' : 'failed'}"><span class="status-dot ${business.status === 'active' ? 'active' : 'paused'}"></span>${esc(business.status)}</span></td><td class="num">${number(business.users)}</td><td class="num">${number(business.agents)}</td><td class="num">${number(business.tasks)}</td><td class="num">${number(business.tokens)}</td><td class="actions"><button class="button small ${business.status === 'active' ? 'danger' : 'secondary'}" type="button" data-business-status="${business.status === 'active' ? 'inactive' : 'active'}" data-business="${esc(business.id)}">${business.status === 'active' ? 'Deactivate' : 'Activate'}</button></td></tr>`).join('')}</tbody></table></div></div>
    <div class="grid-even" style="margin-top:12px">${panel('Platform audit', 'newest 20', (owner.audit || []).length ? `<div class="panel-body tight">${owner.audit.slice(0, 20).map((entry) => `<div class="list-row"><span class="kind-dot"></span><div class="list-main"><div class="list-title">${esc(entry.action)}</div><div class="list-sub"><span>${esc(entry.targetType || 'platform')}</span><span class="sep">·</span><span>${esc(date(entry.createdAt))}</span></div></div></div>`).join('')}</div>` : empty('No audit rows', 'No platform audit events are stored.'))}${panel('Platform AI status', 'aggregate', `<div class="panel-body"><div class="fact-row"><span>Provider</span><strong>${esc(owner.ai?.provider || '—')}</strong></div><div class="fact-row"><span>Execution</span><strong>${esc(owner.ai?.executionMode || '—')}</strong></div><div class="fact-row"><span>Configured</span><strong>${owner.ai?.configured ? 'yes' : 'no'}</strong></div></div>`)}</div>`;
}

function renderAgentDetail(agent) {
  const raw = (state.data.agentsRaw.agents || []).find((row) => row.id === agent.id);
  const usage = state.data.usage && !state.data.usage.__unavailable ? state.data.usage.usage || [] : [];
  const agentUsage = usage.filter((row) => row.agent_id === agent.id);
  const tokens = agentUsage.reduce((sum, row) => sum + Number(row.total_tokens || 0), 0);
  const ai = state.data.ai.ai || {};
  const config = raw?.config_json || '{}';
  const department = agentDepartment(agent.key);
  return `
    <p class="detail-kicker">${esc(agent.key)} <span>·</span> ${esc(department.name)} <span>·</span> ${esc(statusLabel(agent.status))}</p>
    <div class="detail-head"><span class="agent-glyph">${esc(agent.key.slice(0, 2).toUpperCase())}</span><div><h2 id="inspector-title">${esc(agent.name)}</h2><p>${esc(agent.role)}</p></div></div>
    <p class="detail-copy" style="margin-top:14px">Stored in the tenant agent registry and projected through the Agent Center. The panel is read-only.</p>
    <div class="detail-section"><h3>State</h3><div class="detail-grid"><div class="detail-field"><span>Status</span><strong><span class="status-dot ${statusClass(agent.status)}"></span> ${esc(statusLabel(agent.status))}</strong></div><div class="detail-field"><span>Available</span><strong>${agent.available ? 'yes' : 'no'}</strong></div><div class="detail-field"><span>Stored enabled</span><strong>${agent.storedEnabled ? 'yes' : 'no'}</strong></div><div class="detail-field"><span>Policy paused</span><strong>${agent.policyDisabled ? 'yes' : 'no'}</strong></div><div class="detail-field"><span>Tasks in window</span><strong>${number(agent.taskCountInWindow)}</strong></div><div class="detail-field"><span>Failures / rejections</span><strong>${number(agent.recentFailedExecutions)} / ${number(agent.recentRejectedApprovals)}</strong></div></div></div>
    <div class="detail-section"><h3>Current work</h3>${agent.currentTask ? `<button class="list-row" type="button" data-task="${esc(agent.currentTask.id)}"><span class="kind-dot ${agent.currentTask.status === 'needs_approval' ? 'approval' : ''}"></span><span class="list-main"><span class="list-title">${esc(agent.currentTask.title)}</span><span class="list-sub"><span>${esc(statusLabel(agent.currentTask.status))}</span><span class="sep">·</span><span>${esc(date(agent.currentTask.updated_at || agent.currentTask.created_at))}</span></span></span></button>` : `<div class="small-empty">No active task in the current projection.</div>`}</div>
    <div class="detail-section"><h3>Capabilities</h3><div class="tag-list">${(agent.capabilities || []).map((capability) => `<span class="tag">${esc(capability)}</span>`).join('') || '<span class="tag">None declared</span>'}</div></div>
    <div class="detail-section"><h3>Permissions</h3><div class="tag-list">${(agent.permissions || []).map((permission) => `<span class="tag">${esc(permission)}</span>`).join('') || '<span class="tag">None declared</span>'}</div></div>
    <div class="detail-section"><h3>Recent tasks</h3>${(agent.recentTasks || []).length ? `<div class="detail-list">${agent.recentTasks.map((task) => `<button class="detail-list-row" type="button" data-task="${esc(task.id)}"><span>${esc(task.title)}</span><b>${esc(statusLabel(task.status))}</b></button>`).join('')}</div>` : `<div class="small-empty">No recent task rows for this agent.</div>`}</div>
    <div class="detail-section"><h3>Runtime</h3><div class="detail-grid"><div class="detail-field"><span>Provider</span><strong>${esc(ai.provider || 'not configured')}</strong></div><div class="detail-field"><span>Model</span><strong>${esc(ai.model || '—')}</strong></div><div class="detail-field"><span>Usage rows</span><strong>${agentUsage.length}</strong></div><div class="detail-field"><span>Tokens</span><strong>${number(tokens)}</strong></div></div></div>
    <div class="detail-section"><h3>Stored configuration</h3><pre class="code-block">${esc(config)}</pre></div>
    <div class="notice warning" style="margin-top:18px">${icon('alert')} Agent controls are read-only. The backend exposes no enable, disable, configuration or permission-change endpoint.</div>`;
}

function renderTaskDetail(task) {
  let approval = null;
  if (task.approval_json) {
    try { approval = JSON.parse(task.approval_json); } catch { approval = null; }
  }
  return `
    <p class="detail-kicker">task <span>·</span> ${esc(task.id)}</p>
    <div class="detail-head"><span class="agent-glyph">${esc((taskAgentName(task) || '?').slice(0, 2).toUpperCase())}</span><div><h2 id="inspector-title">${esc(task.title || 'Untitled task')}</h2><p>${esc(taskAgentName(task))} · ${esc(statusLabel(task.status))}</p></div></div>
    <div class="detail-section"><h3>Record</h3><div class="detail-grid"><div class="detail-field"><span>Status</span><strong>${esc(statusLabel(task.status))}</strong></div><div class="detail-field"><span>Created</span><strong>${esc(date(task.created_at))}</strong></div><div class="detail-field"><span>Updated</span><strong>${esc(date(task.updated_at || task.created_at))}</strong></div><div class="detail-field"><span>Approval</span><strong>${task.status === 'needs_approval' ? 'required' : approval ? 'recorded' : 'not required'}</strong></div></div></div>
    <div class="detail-section"><h3>Output</h3><pre class="code-block">${esc(task.output || 'No output recorded.')}</pre></div>
    ${approval ? `<div class="detail-section"><h3>Approval context</h3><pre class="code-block">${esc(JSON.stringify(approval, null, 2))}</pre></div>` : ''}
    ${task.status === 'needs_approval' && isOwner() ? `<div class="detail-actions"><button class="button primary" type="button" data-decision="approve" data-task="${esc(task.id)}">Approve task</button><button class="button danger" type="button" data-decision="reject" data-task="${esc(task.id)}">Reject task</button></div><p class="section-note" style="margin-top:8px">Rejecting closes the task as failed. The decision is audited.</p>` : task.status === 'needs_approval' ? `<div class="notice warning">${icon('alert')} Only the business owner can decide this approval.</div>` : ''}
    <div class="notice" style="margin-top:18px">${icon('alert')} The task list has no detail endpoint. This inspector uses the documented list fields and stores no task content outside the current session.</div>`;
}

function openInspector(html) {
  lastFocus = document.activeElement;
  $('#app').inert = true;
  document.body.classList.add('inspector-open');
  $('#inspector-body').innerHTML = html;
  $('#inspector').hidden = false;
  $('#inspector-backdrop').hidden = false;
  setTimeout(() => $('#close-inspector').focus(), 30);
}
function closeInspector() {
  document.body.classList.remove('inspector-open');
  $('#inspector').hidden = true;
  $('#inspector-backdrop').hidden = true;
  $('#inspector-body').innerHTML = '';
  $('#app').inert = false;
  if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
}
function openAgent(id) {
  const agent = agentById(id);
  if (!agent) return toast('Agent record is no longer available.');
  state.selectedAgent = id;
  openInspector(renderAgentDetail(agent));
  const row = $(`.agent-row[data-agent="${id}"]`);
  if (row) { $$('.agent-row').forEach((item) => item.classList.remove('selected')); row.classList.add('selected'); }
  const node = $(`.agent-node[data-agent="${id}"]`);
  if (node) { $$('.agent-node').forEach((item) => item.classList.remove('selected')); node.classList.add('selected'); }
}
function openTask(id) {
  const task = (state.data.tasks.tasks || []).find((row) => row.id === id);
  if (!task) return toast('Task record is no longer available.');
  state.selectedTask = id;
  openInspector(renderTaskDetail(task));
}

async function decideTask(id, decision) {
  const buttons = $$(`[data-task="${id}"][data-decision]`);
  buttons.forEach((button) => { button.disabled = true; });
  try {
    await api(`/api/business/tasks/${encodeURIComponent(id)}/decision`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken },
      body: JSON.stringify({ decision })
    });
    closeInspector();
    toast(decision === 'approve' ? 'Task approved.' : 'Task rejected.');
    await loadWorkspace();
  } catch (error) {
    buttons.forEach((button) => { button.disabled = false; });
    toast(error.message);
  }
}

async function submitCommand(form) {
  const ai = state.data.ai.ai || {};
  if (!ai.configured) return toast('The AI runtime is not connected. No task was created.');
  const prompt = $('#command-prompt').value.trim();
  const agentKey = $('#command-agent').value;
  if (!prompt) return toast('Add a directive before queueing it.');
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = 'Queueing…';
  try {
    const result = await api('/api/business/ai/execute', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken },
      body: JSON.stringify({ agentId: agentKey, prompt })
    });
    toast(result.status === 'needs_approval' ? 'Directive returned a draft awaiting approval.' : 'Directive completed.');
    await loadWorkspace();
    if (result.taskId) openTask(result.taskId);
  } catch (error) {
    toast(error.message);
    button.disabled = false;
    button.textContent = 'Queue directive';
  }
}

async function submitTeam(form) {
  const email = $('#team-email').value.trim();
  if (!email) return;
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    await api('/api/business/team', { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken }, body: JSON.stringify({ email }) });
    toast('Member added.');
    await loadWorkspace();
  } catch (error) { toast(error.message); button.disabled = false; }
}

async function submitSettings(form) {
  const profile = { ...(state.data.overview.business.profile || {}), website: $('#settings-website').value.trim(), city: $('#settings-city').value.trim(), teamSize: $('#settings-size').value.trim() };
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    await api('/api/business/settings', { method: 'PATCH', headers: { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken }, body: JSON.stringify({ name: $('#settings-name').value.trim(), industry: $('#settings-industry').value, profile }) });
    toast('Settings saved.');
    await loadWorkspace();
  } catch (error) { toast(error.message); button.disabled = false; }
}

async function setBusinessStatus(id, status) {
  try {
    await api(`/api/owner/businesses/${encodeURIComponent(id)}`, { method: 'PATCH', headers: { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken }, body: JSON.stringify({ status }) });
    toast(`Business ${status}.`);
    await loadWorkspace();
  } catch (error) { toast(error.message); }
}

async function submitAuth(event) {
  event.preventDefault();
  if (state.busy) return;
  const register = state.authMode === 'register';
  const error = $('#auth-error');
  error.hidden = true;
  const payload = { email: $('#auth-email').value.trim(), password: $('#auth-password').value, ...(register ? { name: $('#auth-name').value.trim(), businessName: $('#auth-business').value.trim(), industry: $('#auth-industry').value } : {}) };
  state.busy = true;
  const button = $('#auth-submit');
  button.disabled = true;
  button.textContent = register ? 'Creating workspace…' : 'Signing in…';
  try {
    const me = await api(register ? '/api/auth/register' : '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    state.me = me;
    if (!me.activeBusiness) showOnboarding();
    else await loadWorkspace();
  } catch (err) { error.textContent = err.message; error.hidden = false; }
  finally { state.busy = false; button.disabled = false; button.textContent = register ? 'Create workspace' : 'Sign in'; }
}

async function submitOnboard(event) {
  event.preventDefault();
  const form = event.target;
  const button = $('#onboard-submit');
  const error = $('#onboard-error');
  error.hidden = true;
  button.disabled = true;
  try {
    await api('/api/business/onboard', { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken }, body: JSON.stringify({ businessName: $('#onboard-business').value.trim(), industry: $('#onboard-industry').value }) });
    state.me = await api('/api/auth/me');
    await loadWorkspace();
  } catch (err) { error.textContent = err.message; error.hidden = false; }
  finally { button.disabled = false; }
}

async function signOut() {
  try { await api('/api/auth/logout', { method: 'POST', headers: { 'x-csrf-token': state.me?.csrfToken || '' } }); } catch { /* local session may already be gone */ }
  state.me = null; state.data = null; state.selectedAgent = null; state.selectedTask = null;
  closeInspector(); showAuth('login');
}

async function refresh() {
  const button = $('#refresh');
  if (button.disabled) return;
  button.disabled = true;
  button.textContent = 'Refreshing…';
  try { if (!state.me?.activeBusiness) showOnboarding(); else await loadWorkspace(); toast('Workspace refreshed.'); }
  catch (error) { $('#error-banner').hidden = false; $('#error-text').textContent = error.message; }
  finally { button.disabled = false; button.textContent = 'Refresh'; }
}

function init() {
  $('#open-nav').innerHTML = icon('menu');
  $('#close-nav').innerHTML = icon('close');
  $('#close-inspector').innerHTML = icon('close');
  $('#signout').innerHTML = icon('logout');
  $('#refresh').innerHTML = `${icon('refresh')} Refresh`;
  setAuthMode('login');
  $$('.auth-tab').forEach((tab) => tab.addEventListener('click', () => setAuthMode(tab.dataset.authMode)));
  $('#auth-form').addEventListener('submit', submitAuth);
  $('#onboard-form').addEventListener('submit', submitOnboard);
  $('#onboard-signout').addEventListener('click', signOut);
  $('#open-nav').addEventListener('click', openNav);
  $('#close-nav').addEventListener('click', closeNav);
  $('#refresh').addEventListener('click', refresh);
  $('#signout').addEventListener('click', signOut);
  $('#retry').addEventListener('click', refresh);
  $('#close-inspector').addEventListener('click', closeInspector);
  $('#inspector-backdrop').addEventListener('click', closeInspector);
  document.addEventListener('click', (event) => {
    if (event.target === $('#app') && $('#app').classList.contains('nav-open')) { closeNav(); return; }
    const liveToggle = event.target.closest('[data-live-toggle]');
    if (liveToggle) {
      livePaused = !livePaused;
      liveToggle.setAttribute('aria-pressed', String(!livePaused));
      liveToggle.textContent = livePaused ? 'Resume auto' : 'Pause auto';
      if (livePaused) {
        stopLive?.();
        stopLive = null;
        $('#live-dot')?.classList.add('paused');
      } else {
        startLiveProjection();
      }
      return;
    }
    const route = event.target.closest('[data-route]');
    if (route) { event.preventDefault(); navigate(route.dataset.route); return; }
    const decision = event.target.closest('[data-decision]');
    if (decision) { event.preventDefault(); decideTask(decision.dataset.task, decision.dataset.decision); return; }
    const agent = event.target.closest('[data-agent]');
    if (agent) { event.preventDefault(); openAgent(agent.dataset.agent); return; }
    const task = event.target.closest('[data-task]');
    if (task) { event.preventDefault(); openTask(task.dataset.task); return; }
    const department = event.target.closest('[data-department]');
    if (department) {
      state.selectedDepartment = department.dataset.department;
      renderPage();
      closeInspector();
      if (window.matchMedia('(max-width: 900px)').matches) requestAnimationFrame(() => $('#department-detail')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
      return;
    }
    const businessStatus = event.target.closest('[data-business-status]');
    if (businessStatus) { event.preventDefault(); setBusinessStatus(businessStatus.dataset.business, businessStatus.dataset.businessStatus); return; }
  });
  $('#view').addEventListener('submit', (event) => {
    if (event.target.id === 'command-form') { event.preventDefault(); submitCommand(event.target); }
    if (event.target.id === 'team-form') { event.preventDefault(); submitTeam(event.target); }
    if (event.target.id === 'settings-form') { event.preventDefault(); submitSettings(event.target); }
  });
  $('#view').addEventListener('input', (event) => {
    if (event.target.id === 'agent-search') applyAgentFilters();
    if (event.target.id === 'task-search') applyTaskFilters();
  });
  $('#view').addEventListener('change', (event) => {
    if (['agent-status', 'agent-dept'].includes(event.target.id)) applyAgentFilters();
    if (event.target.id === 'task-status') applyTaskFilters();
    if (event.target.id === 'activity-kind') applyActivityFilter();
  });
  window.addEventListener('hashchange', () => { renderPage(); closeNav(); });
  window.addEventListener('resize', () => { if (!window.matchMedia('(max-width: 900px)').matches) closeNav(); });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { closeInspector(); closeNav(); return; }
    if (event.key === 'Tab' && !$('#inspector').hidden) {
      const focusables = $$('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])', $('#inspector')).filter((element) => !element.disabled && element.offsetParent !== null);
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!focusables.includes(document.activeElement)) { event.preventDefault(); first.focus(); return; }
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      return;
    }
    if (event.key !== 'Enter' && event.key !== ' ') return;
    if (event.target.closest('button, a, input, select, textarea')) return;
    const row = event.target.closest('tr[data-agent], tr[data-task]');
    if (!row) return;
    event.preventDefault();
    if (row.dataset.agent) openAgent(row.dataset.agent);
    else openTask(row.dataset.task);
  });
  bootstrap();
}

init();
