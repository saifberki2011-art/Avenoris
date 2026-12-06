/*
 * Avenoris OS client.
 *
 * Unslop direction: a quiet owner's desk. Warm white surfaces, graphite ink
 * and one deep moss signal. The private Agency Center leads with portfolio,
 * execution and attention; the customer workspace remains a separate scope.
 * Every status, count, task and activity row comes from the backend.
 *
 * Unslop by Damir Sokolovsky (@heydamir), CC BY 4.0. See .agents/skills/unslop.
 */
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const finePointer = window.matchMedia('(pointer: fine)');

const ICONS = {
  command: '<circle cx="12" cy="12" r="8"/><path d="M12 12 16 8"/><circle cx="12" cy="12" r="1.4"/>',
  city: '<circle cx="12" cy="5" r="2"/><circle cx="5" cy="18" r="2"/><circle cx="19" cy="18" r="2"/><path d="M12 7v3M6.5 16.2 10 12.5M17.5 16.2 14 12.5"/>',
  departments: '<rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="8" rx="1.5"/><rect x="3" y="13" width="8" height="8" rx="1.5"/><rect x="13" y="13" width="8" height="8" rx="1.5"/>',
  agents: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="3.5"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a3.5 3.5 0 0 1 0 7.75"/>',
  tasks: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6h.01M4 12h.01M4 18h.01"/>',
  approvals: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="m7.5 12 3 3 6-6"/>',
  workflows: '<circle cx="6" cy="6" r="2"/><circle cx="18" cy="18" r="2"/><path d="M6 8v4a4 4 0 0 0 4 4h6M18 16v-4a4 4 0 0 0-4-4H8"/>',
  orchestra: '<circle cx="12" cy="4" r="2"/><circle cx="5" cy="19" r="2"/><circle cx="19" cy="19" r="2"/><path d="M12 6v5M11 12H6v5M13 12h5v5"/>',
  integrations: '<path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0V8ZM12 17v4"/>',
  memory: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v7c0 1.66 3.58 3 8 3s8-1.34 8-3V5M4 12v7c0 1.66 3.58 3 8 3s8-1.34 8-3v-7"/>',
  analytics: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  activity: '<path d="M3 12h4l2-7 4 14 2-7h6"/>',
  team: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="3.5"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a3.5 3.5 0 0 1 0 7.75"/>',
  ai: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M20 9h3M20 14h3M1 9h3M1 14h3M10 10h4v4h-4z"/>',
  usage: '<path d="M6 2h12v20l-3-2-3 2-3-2-3 2V2Z"/><path d="M9 7h6M9 11h6M9 15h3"/>',
  settings: '<path d="M4 7h9M18 7h2M4 17h3M12 17h8"/><circle cx="15" cy="7" r="2.5"/><circle cx="9" cy="17" r="2.5"/>',
  businesses: '<path d="M3 21h18M5 21V7l7-4 7 4v14"/><path d="M9 9h.01M9 13h.01M9 17h.01M15 9h.01M15 13h.01M15 17h.01"/>',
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
  external: '<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  lock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  code: '<path d="m8 8-4 4 4 4M16 8l4 4-4 4"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 9h18M8 3v4M16 3v4M8 14h2M14 14h2M8 17h2M14 17h2"/>',
  message: '<path d="M21 15a2 2 0 0 1-2 2H8l-5 3V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10Z"/>',
  trending: '<path d="m3 17 6-6 4 4 7-7M14 8h7v7"/>',
  sliders: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2.5"/><circle cx="10" cy="17" r="2.5"/>',
  lifebuoy: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3.5"/><path d="m5.6 5.6 3.9 3.9M14.5 14.5l3.9 3.9M18.4 5.6l-3.9 3.9M9.5 14.5l-3.9 3.9"/>',
  cloud: '<path d="M17.5 19a4.5 4.5 0 0 0 .3-9 6 6 0 0 0-11.7-1.6A4.2 4.2 0 0 0 6.5 19h11Z"/>',
  starburst: '<path d="M12 2v20M2 12h20M4.9 4.9l14.2 14.2M19.1 4.9 4.9 19.1M12 5.6l1.3 4.1 4.1 1.3-4.1 1.3L12 16.4l-1.3-4.1L6.6 11l4.1-1.3L12 5.6Z"/>',
  google: '<path d="M20 12a8 8 0 1 1-2.4-5.7"/><path d="M20 12h-7"/>',
  gmail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 7 9-7"/>',
  slack: '<path d="M10 3 8 21M16 3l-2 18M4 9h17M3 15h17"/>',
  whatsapp: '<path d="M21 11.5a8.5 8.5 0 0 1-12.6 7.4L3 21l2.1-5.4A8.5 8.5 0 1 1 21 11.5Z"/><path d="M8.5 9.5c0 3 2 5 5 5l1-1.5-2-1-.8.8c-.8-.4-1.4-1-1.8-1.8l.8-.8-1-2-1.2 1.3Z"/>',
  microsoft: '<rect x="3" y="3" width="8" height="8" rx="1"/><rect x="13" y="3" width="8" height="8" rx="1"/><rect x="3" y="13" width="8" height="8" rx="1"/><rect x="13" y="13" width="8" height="8" rx="1"/>',
  hubspot: '<circle cx="12" cy="12" r="4"/><path d="M12 2v6M12 16v6M2 12h6M16 12h6M5 5l4 4M15 15l4 4M19 5l-4 4M9 15l-4 4"/>',
  webhook: '<circle cx="6" cy="17" r="2"/><circle cx="18" cy="17" r="2"/><circle cx="12" cy="6" r="2"/><path d="m7.5 15.2 3-7.2M13.5 8l3 7.2M8 17h8"/>',
  inbox: '<path d="M4 4h16v16H4z"/><path d="M4 13h4l2 3h4l2-3h4"/>',
  arrowUp: '<path d="M12 19V5M6 11l6-6 6 6"/>'
};

function icon(name, className = '') {
  return `<svg class="icon ${className}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ICONS.command}</svg>`;
}

const AGENT_ICONS = {
  research: 'search',
  assistant: 'message',
  sales: 'trending',
  operations: 'sliders',
  developer: 'code',
  support: 'lifebuoy',
  scheduling: 'calendar'
};

const DEPARTMENTS = [
  { id: 'command', name: 'Command layer', keys: ['assistant'], remit: 'Operator support and intake' },
  { id: 'intelligence', name: 'Intelligence', keys: ['research'], remit: 'Market, account and source-backed research' },
  { id: 'growth', name: 'Sales and growth', keys: ['sales'], remit: 'Prospecting, qualification and outreach drafts' },
  { id: 'operations', name: 'Operations', keys: ['operations', 'scheduling'], remit: 'Coordination, handoffs, calendar and intake' },
  { id: 'customer', name: 'Customer success', keys: ['support'], remit: 'Customer questions, triage and escalation drafts' },
  { id: 'technology', name: 'Technology', keys: ['developer'], remit: 'Reproduction, patches and test plans' },
  { id: 'marketing', name: 'Marketing', keys: [], remit: 'No specialist is provisioned for this department' },
  { id: 'finance', name: 'Finance', keys: [], remit: 'No specialist is provisioned for this department' }
];

const INDUSTRIES = ['Barbershops & Salons', 'Healthcare', 'Construction', 'Real Estate', 'E-commerce', 'Logistics', 'Professional Services', 'Other'];

const NAV_GROUPS = [
  {
    label: 'Control',
    items: [
      { id: 'command', label: 'Mission control', icon: 'command' },
      { id: 'agents', label: 'Agent center', icon: 'agents' },
      { id: 'bot-city', label: 'Bot City', icon: 'city' },
      { id: 'departments', label: 'Departments', icon: 'departments' }
    ]
  },
  {
    label: 'Work',
    items: [
      { id: 'tasks', label: 'Tasks', icon: 'tasks', count: 'tasks' },
      { id: 'approvals', label: 'Approvals', icon: 'approvals', count: 'approvals' },
      { id: 'workflows', label: 'Workflows', icon: 'workflows' },
      { id: 'orchestrator', label: 'Orchestrator', icon: 'orchestra' }
    ]
  },
  {
    label: 'Connections',
    items: [
      { id: 'ai-engine', label: 'AI engine', icon: 'ai' },
      { id: 'integrations', label: 'Integrations', icon: 'integrations' },
      { id: 'n8n', label: 'n8n workflows', icon: 'workflows' }
    ]
  },
  {
    label: 'Insight',
    items: [
      { id: 'activity', label: 'Activity', icon: 'activity' },
      { id: 'usage', label: 'Usage and costs', icon: 'usage' },
      { id: 'analytics', label: 'Analytics', icon: 'analytics' },
      { id: 'monitoring', label: 'Monitoring', icon: 'activity' }
    ]
  },
  {
    label: 'Workspace',
    items: [
      { id: 'team', label: 'Team', icon: 'team' },
      { id: 'settings', label: 'Settings', icon: 'settings' },
      { id: 'memory', label: 'Shared memory', icon: 'memory' },
      { id: 'knowledge', label: 'Business brain', icon: 'memory' }
    ]
  }
];

const AGENCY_NAV_GROUPS = [
  {
    label: 'Agency',
    items: [
      { id: 'overview', label: 'Overview', icon: 'command' },
      { id: 'clients', label: 'Clients', icon: 'businesses', count: 'clients' },
      { id: 'platform', label: 'Agency center', icon: 'departments' }
    ]
  },
  {
    label: 'Workforce',
    items: [
      { id: 'agents', label: 'Agents', icon: 'agents' },
      { id: 'bot-city', label: 'Bot City', icon: 'city' },
      { id: 'tasks', label: 'Tasks', icon: 'tasks', count: 'tasks' },
      { id: 'approvals', label: 'Approvals', icon: 'approvals', count: 'approvals' },
      { id: 'workflows', label: 'Workflows', icon: 'workflows' },
      { id: 'orchestrator', label: 'Orchestrator', icon: 'orchestra' }
    ]
  },
  {
    label: 'Knowledge and connections',
    items: [
      { id: 'business-brains', label: 'Business brains', icon: 'memory' },
      { id: 'integrations', label: 'Integrations', icon: 'integrations' },
      { id: 'ai-engine', label: 'AI engine', icon: 'ai' },
      { id: 'n8n', label: 'n8n workflows', icon: 'workflows' }
    ]
  },
  {
    label: 'Operations',
    items: [
      { id: 'monitoring', label: 'Monitoring', icon: 'activity' },
      { id: 'usage', label: 'Usage and costs', icon: 'usage' },
      { id: 'activity', label: 'Activity', icon: 'activity' },
      { id: 'settings', label: 'Settings', icon: 'settings' }
    ]
  },
  {
    label: 'Active client workspace',
    items: [
      { id: 'command', label: 'Mission control', icon: 'command' },
      { id: 'knowledge', label: 'Business brain', icon: 'memory' },
      { id: 'team', label: 'Team', icon: 'team' }
    ]
  }
];

const ROUTE_TITLES = Object.fromEntries([...NAV_GROUPS, ...AGENCY_NAV_GROUPS].flatMap((group) => group.items.map((item) => [item.id, item.label])));
const ROUTES = new Set(Object.keys(ROUTE_TITLES));
ROUTE_TITLES['workspace-settings'] = 'Workspace settings';
ROUTES.add('workspace-settings');
const OWNER_ROUTES = new Set(['overview', 'clients', 'business-brains', 'platform']);

const state = {
  me: null,
  data: null,
  route: 'command',
  authMode: 'login',
  inviteToken: null,
  invitePreview: null,
  selectedDepartment: DEPARTMENTS[0].id,
  busy: false,
  agentQuery: '',
  agentStatus: 'all',
  agentDept: 'all',
  taskQuery: '',
  taskStatus: 'all',
  clientQuery: '',
  clientStatus: 'all',
  activityKind: 'all',
  hasRendered: false,
  counted: new Set(),
  lastSync: null,
  inspectorTimer: 0
};
let lastFocus = null;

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
      showAuth();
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
const numberFormat = new Intl.NumberFormat();
const number = (value) => numberFormat.format(Number(value || 0));
const plural = (count, word) => `${count} ${word}${Number(count) === 1 ? '' : 's'}`;
const initials = (value) => String(value || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join('') || '?';
const short = (value, length = 78) => {
  const text = String(value || '');
  return text.length > length ? `${text.slice(0, length - 1)}…` : text;
};
const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const shortDateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });

function date(value) {
  if (!value) return '—';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? '—' : dateFormat.format(parsed);
}
function fullStamp(value) {
  if (!value) return '';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? '' : parsed.toLocaleString();
}
function relative(value) {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '—';
  const diff = Date.now() - parsed.getTime();
  if (diff < 0) return shortDateFormat.format(parsed);
  if (diff < 45_000) return 'just now';
  if (diff < 3_600_000) return `${Math.max(1, Math.round(diff / 60_000))} min ago`;
  if (diff < 86_400_000) return `${Math.round(diff / 3_600_000)} h ago`;
  if (diff < 604_800_000) return `${Math.round(diff / 86_400_000)} d ago`;
  return shortDateFormat.format(parsed);
}

const STATUS = {
  working: { label: 'Running', tone: 'live', pulse: true },
  running: { label: 'Running', tone: 'live', pulse: true },
  queued: { label: 'Queued', tone: 'attention', pulse: false },
  needs_approval: { label: 'Needs approval', tone: 'attention', pulse: true },
  attention: { label: 'Needs approval', tone: 'attention', pulse: true },
  completed: { label: 'Completed', tone: 'live', pulse: false },
  failed: { label: 'Failed', tone: 'failed', pulse: false },
  needs_review: { label: 'Needs review', tone: 'attention', pulse: false },
  idle: { label: 'Idle', tone: 'idle', pulse: false },
  paused: { label: 'Paused', tone: 'paused', pulse: false },
  active: { label: 'Active', tone: 'live', pulse: false },
  inactive: { label: 'Inactive', tone: 'paused', pulse: false },
  configured: { label: 'Configured', tone: 'live', pulse: false },
  available: { label: 'Not connected', tone: 'idle', pulse: false },
  unverified: { label: 'Unverified', tone: 'paused', pulse: false },
  pending: { label: 'Pending review', tone: 'attention', pulse: false },
  approved: { label: 'Approved', tone: 'live', pulse: false },
  rejected: { label: 'Rejected', tone: 'failed', pulse: false },
  activated: { label: 'Activated', tone: 'live', pulse: false },
  onboarding: { label: 'Onboarding', tone: 'attention', pulse: false }
};

function statusMeta(value) {
  if (STATUS[value]) return STATUS[value];
  const label = String(value || 'Unknown').replaceAll('_', ' ');
  return { label: label.charAt(0).toUpperCase() + label.slice(1), tone: 'idle', pulse: false };
}
function statusDot(value, extra = '') {
  const meta = statusMeta(value);
  return `<span class="status-dot ${meta.tone}${meta.pulse ? ' pulse' : ''} ${extra}" aria-hidden="true"></span>`;
}
function statePill(value, labelOverride = '') {
  const meta = statusMeta(value);
  return `<span class="state ${meta.tone}">${statusDot(value)}${esc(labelOverride || meta.label)}</span>`;
}
function agentIcon(key) {
  return icon(AGENT_ICONS[key] || 'agents');
}
function agentGlyph(agent, extra = '') {
  return `<span class="glyph ${extra}">${agentIcon(agent.key)}</span>`;
}
function departmentFor(key) {
  if (key === 'assistant') return { id: 'command', name: 'Command layer', remit: 'Operator support and intake' };
  return DEPARTMENTS.find((department) => department.keys.includes(key)) || { id: 'unassigned', name: 'Unassigned', remit: 'No department mapping' };
}
function agentById(id) {
  return state.data?.botCity?.agents?.find((agent) => agent.id === id) || null;
}
function taskAgentName(task) {
  return agentById(task.agent_id)?.name || 'Unassigned';
}
function permissions() {
  return state.me?.activeBusiness?.permissions || [];
}
function can(permission) {
  return permissions().includes(permission);
}
function isOwner() {
  return state.me?.activeBusiness?.role === 'owner';
}
function isPlatformOwner() {
  return state.me?.user?.platformRole === 'platform_owner';
}
function providerLabel(provider) {
  const value = String(provider || '');
  const known = {
    'cloudflare-workers-ai': 'Cloudflare Workers AI',
    groq: 'Groq Cloud',
    gemini: 'Google Gemini',
    openai: 'OpenAI-compatible'
  };
  return known[value] || value || 'Not configured';
}
function healthStatus() {
  const health = state.data?.health;
  if (!health || health.__unavailable) return { available: false, database: null, ai: null };
  return {
    available: true,
    database: health.runtime?.database ?? health.database ?? null,
    ai: health.runtime?.ai ?? health.ai ?? null
  };
}

function toast(message) {
  const element = $('#toast');
  element.textContent = message;
  element.hidden = false;
  element.style.animation = 'none';
  void element.offsetWidth;
  element.style.animation = '';
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { element.hidden = true; }, 4400);
}

function pageHead(eyebrow, title, subtitle, actions = '') {
  return `<header class="page-head">
    <div>
      <p class="eyebrow">${esc(eyebrow)}</p>
      <h1 class="page-title">${esc(title)}</h1>
      ${subtitle ? `<p class="page-sub">${esc(subtitle)}</p>` : ''}
    </div>
    ${actions ? `<div class="head-actions">${actions}</div>` : ''}
  </header>`;
}

function metrics(items) {
  return `<section class="metrics" aria-label="Workspace totals">${items.map((item) => `
    <div class="metric${item.signal ? ' signal' : ''}">
      <span class="metric-label">${esc(item.label)}</span>
      <span class="metric-value">${item.count !== undefined ? `<b data-count="${Number(item.count)}">${number(item.count)}</b>` : item.value}${item.suffix ? `<span class="metric-suffix">${esc(item.suffix)}</span>` : ''}</span>
      <span class="metric-note">${item.note || ''}</span>
    </div>`).join('')}</section>`;
}

function panel(title, meta, body, options = {}) {
  return `<section class="panel ${options.className || ''}">
    ${title ? `<div class="panel-head"><h2>${esc(title)}</h2><span class="panel-meta">${meta || ''}</span></div>` : ''}
    ${body}
  </section>`;
}

function empty(title, copy, iconName = 'inbox', action = '') {
  return `<div class="empty">
    <span class="empty-icon">${icon(iconName)}</span>
    <strong>${esc(title)}</strong>
    <p>${esc(copy)}</p>
    ${action}
  </div>`;
}

function notice(message, tone = '', iconName = 'alert') {
  return `<div class="notice ${tone}">${icon(iconName)}<span>${esc(message)}</span></div>`;
}

function agentIdentity(agent) {
  return `<span class="agent-identity">${agentGlyph(agent)}<span class="agent-copy"><span class="agent-name">${esc(agent.name)}</span><span class="agent-role">${esc(agent.role || 'Specialist')}</span></span></span>`;
}

function agentFloorRow(agent) {
  const meta = statusMeta(agent.status);
  return `<button class="floor-row" type="button" data-agent="${esc(agent.id)}">
    ${agentIdentity(agent)}
    <span class="status-line">${statusDot(agent.status)}${esc(meta.label)}</span>
    <span class="floor-task${agent.currentTask ? '' : ' empty'}">${esc(agent.currentTask?.title || 'No active task')}</span>
    <span class="floor-count">${plural(number(agent.taskCountInWindow), 'task')}</span>
    <span class="list-chevron">${icon('chevron')}</span>
  </button>`;
}

function taskListRow(task) {
  return `<button class="list-row" type="button" data-task="${esc(task.id)}">
    <span class="kind-dot ${task.status === 'failed' ? 'error' : task.status === 'completed' ? 'completed' : task.status === 'needs_approval' ? 'approval' : ''}"></span>
    <span class="list-main">
      <span class="list-title">${esc(task.title || 'Untitled task')}</span>
      <span class="list-sub"><span>${esc(statusMeta(task.status).label)}</span><span class="sep">·</span><span>${esc(taskAgentName(task))}</span><span class="sep">·</span><span>${esc(relative(task.updated_at || task.created_at))}</span></span>
    </span>
    <span class="list-chevron">${icon('chevron')}</span>
  </button>`;
}

function activityList(events, limit = 6) {
  if (!events.length) return empty('No activity recorded', 'Events appear here only after the backend stores real workspace activity.');
  return events.slice(0, limit).map((event) => `<div class="list-row">
    <span class="kind-dot ${['approval', 'completed', 'error'].includes(event.kind) ? event.kind : ''}"></span>
    <span class="list-main">
      <span class="list-title">${esc(event.detail)}</span>
      <span class="list-sub"><span>${esc(event.kind || 'system')}</span><span class="sep">·</span><span>${esc(relative(event.created_at))}</span></span>
    </span>
  </div>`).join('');
}

const BOOT_MARKUP = $('#boot').innerHTML;

function showBootError(message) {
  const boot = $('#boot');
  boot.innerHTML = `<div class="boot-inner">
    <span class="brand-mark large" aria-hidden="true">A</span>
    <p class="boot-word">Avenoris</p>
    <p class="boot-error">${esc(message || 'The runtime did not respond.')}</p>
    <button class="button secondary" id="boot-retry" type="button">Retry</button>
  </div>`;
  $('#boot-retry').addEventListener('click', () => {
    $('#boot').innerHTML = BOOT_MARKUP;
    bootstrap();
  });
}

function showAuth() {
  clearTimeout(state.inspectorTimer);
  $('#inspector').hidden = true;
  $('#inspector-backdrop').hidden = true;
  closeNav({ restoreFocus: false });
  $('#boot').hidden = true;
  $('#app').hidden = true;
  $('#invite-view').hidden = true;
  $('#no-workspace-view').hidden = true;
  $('#auth-view').hidden = false;
  state.authMode = 'login';
  state.inviteToken = null;
  state.invitePreview = null;
  $('#auth-password').value = '';
  $('#auth-error').hidden = true;
  document.title = 'Sign in · Avenoris';
  $('#app').inert = false;
  const shellBody = $('.shell-body');
  if (shellBody) shellBody.inert = false;
  document.body.classList.remove('locked');
  setTimeout(() => $('#auth-email')?.focus(), 80);
}

function setAuthMode() {
  state.authMode = 'login';
  $('#auth-error').hidden = true;
}

function showNoWorkspace() {
  $('#boot').hidden = true;
  $('#auth-view').hidden = true;
  $('#invite-view').hidden = true;
  $('#app').hidden = true;
  $('#no-workspace-view').hidden = false;
  document.title = 'No workspace · Avenoris';
  setTimeout(() => $('#no-workspace-title')?.focus?.(), 60);
}

function showInvite(preview, token) {
  $('#boot').hidden = true;
  $('#auth-view').hidden = true;
  $('#no-workspace-view').hidden = true;
  $('#app').hidden = true;
  $('#invite-view').hidden = false;
  state.inviteToken = token;
  state.invitePreview = preview;
  $('#invite-form').hidden = false;
  $('#invite-error').hidden = true;
  $('#invite-copy').textContent = `${preview.businessName} · ${preview.email}. Choose the account password to activate your isolated workspace.`;
  $('#invite-name').value = preview.contactName || '';
  document.title = 'Activate workspace · Avenoris';
  setTimeout(() => $('#invite-password')?.focus(), 80);
}

async function openInvitation(token) {
  clearTimeout(state.inspectorTimer);
  $('#inspector').hidden = true;
  $('#inspector-backdrop').hidden = true;
  closeNav({ restoreFocus: false });
  state.inviteToken = token;
  $('#boot').hidden = false;
  $('#auth-view').hidden = true;
  $('#no-workspace-view').hidden = true;
  $('#app').hidden = true;
  try {
    const payload = await api('/api/public/invitation', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token })
    });
    showInvite(payload.invitation, token);
  } catch (error) {
    $('#boot').hidden = true;
    $('#invite-view').hidden = false;
    $('#invite-form').hidden = true;
    $('#invite-copy').innerHTML = `${esc(error.message)} <a href="/#apply">Request a new workspace</a> or <a href="/app/">sign in</a>.`;
    document.title = 'Invitation unavailable · Avenoris';
  }
}

async function bootstrap() {
  const inviteMatch = /(?:^|[#&?])invite=([A-Za-z0-9_-]{20,200})/.exec(location.hash);
  if (inviteMatch) {
    await openInvitation(inviteMatch[1]);
    return;
  }
  try {
    const me = await api('/api/auth/me');
    state.me = me;
    if (!me.activeBusiness) {
      if (me.user?.platformRole === 'platform_owner') return loadPlatformWorkspace();
      return showNoWorkspace();
    }
    await loadWorkspace();
  } catch (error) {
    if (error.status === 401) showAuth();
    else showBootError(error.message);
  }
}

async function loadWorkspace() {
  if (!state.me?.activeBusiness) {
    if (isPlatformOwner()) return loadPlatformWorkspace();
    return showNoWorkspace();
  }
  try {
    const [overview, botCity, agentsRaw, tasks, activity, ai, health] = await Promise.all([
      api('/api/business/overview'),
      api('/api/business/bot-city'),
      api('/api/business/agents'),
      api('/api/business/tasks'),
      api('/api/business/activity'),
      api('/api/business/ai/status'),
      optional('/api/health')
    ]);
    const [usage, usageLimits, team, memory, workflows, orchestrations, integrations, documents, tools, toolExecutions, monitoring, computerSessions, n8n, n8nDiagnostics, errors, owner, ownerAudit, ownerRequests] = await Promise.all([
      optional('/api/business/ai-usage'),
      optional('/api/business/usage-limits'),
      optional('/api/business/team'),
      optional('/api/business/memory'),
      optional('/api/business/workflows'),
      optional('/api/business/orchestrations'),
      optional('/api/business/integrations'),
      optional('/api/business/documents'),
      optional('/api/business/tools'),
      optional('/api/business/tools/executions'),
      optional('/api/business/monitoring'),
      optional('/api/business/computer-sessions'),
      optional('/api/business/n8n'),
      optional('/api/business/n8n/diagnostics'),
      optional('/api/business/errors'),
      isPlatformOwner() ? optional('/api/owner/overview') : Promise.resolve(null),
      isPlatformOwner() ? optional('/api/owner/audit') : Promise.resolve(null),
      isPlatformOwner() ? optional('/api/owner/requests') : Promise.resolve(null)
    ]);
    if (owner && ownerAudit && !ownerAudit.__unavailable) owner.audit = ownerAudit.audit || [];
    state.data = { overview, botCity, agentsRaw, tasks, activity, ai, health, usage, usageLimits, team, memory, workflows, orchestrations, integrations, documents, tools, toolExecutions, monitoring, computerSessions, n8n, n8nDiagnostics, errors, owner, ownerRequests };
    state.lastSync = new Date();
    $('#error-banner').hidden = true;
    showApp();
    renderNav();
    renderPage();
    return true;
  } catch (error) {
    if (error.status === 401) {
      showAuth();
      return false;
    }
    showApp();
    renderNav();
    $('#error-banner').hidden = false;
    $('#error-text').textContent = error.message;
    $('#view').innerHTML = `${pageHead('Workspace / Connection', 'Workspace unavailable', 'The runtime did not return the required business records. Nothing has been inferred from a partial response.')}
      <section class="panel"><div class="panel-body">
        ${notice(error.message, 'bad')}
        <div class="form-actions"><button class="button primary" id="workspace-retry" type="button">Retry workspace</button></div>
      </div></section>`;
    $('#workspace-retry').addEventListener('click', loadWorkspace);
    return false;
  }
}

function showApp() {
  $('#boot').hidden = true;
  $('#auth-view').hidden = true;
  $('#invite-view').hidden = true;
  $('#no-workspace-view').hidden = true;
  $('#app').hidden = false;
  const user = state.me.user;
  $('#account-name').textContent = user.name || 'Operator';
  $('#account-avatar').textContent = initials(user.name);
  $('#account-role').textContent = state.me.activeBusiness?.role || (isPlatformOwner() ? 'Platform owner' : 'Member');
  if (!location.hash) history.replaceState(null, '', isPlatformOwner() ? '#overview' : (state.me.activeBusiness ? '#command' : '#platform'));
  const scope = $('#scope-bar');
  if (scope) {
    scope.hidden = !isPlatformOwner();
    const client = $('#scope-client');
    if (client) client.textContent = state.me.activeBusiness ? state.me.activeBusiness.name : 'No active client workspace';
  }
  syncBodyLock();
}

async function loadPlatformWorkspace() {
  state.data = { overview: null, botCity: null, agentsRaw: null, tasks: null, activity: null, ai: null, health: null, usage: null, usageLimits: null, team: null, owner: null, ownerRequests: null, agents: null };
  showApp();
  renderNav();
  try {
    const [owner, audit, requests, health] = await Promise.all([
      optional('/api/owner/overview'),
      optional('/api/owner/audit'),
      optional('/api/owner/requests'),
      optional('/api/health')
    ]);
    state.data.owner = owner;
    state.data.ownerRequests = requests;
    state.data.health = health;
    if (owner && !owner.__unavailable && audit && !audit.__unavailable) owner.audit = audit.audit || [];
    state.lastSync = new Date();
    renderPage();
  } catch (error) {
    $('#view').innerHTML = `${pageHead('Agency / Platform', 'Agency center', 'Platform-wide aggregates from the authenticated owner API.')}${notice(error.message, 'bad')}`;
  }
}

function renderNav() {
  const counts = state.data?.overview?.counts || {};
  let groups = isPlatformOwner() ? AGENCY_NAV_GROUPS : NAV_GROUPS;
  if (!state.me?.activeBusiness) {
    groups = groups.map((group) => ({ ...group, items: group.items.filter((item) => OWNER_ROUTES.has(item.id) || item.id === 'settings') })).filter((group) => group.items.length);
  }
  const pendingRequests = (state.data?.ownerRequests?.requests || []).filter((request) => request.status === 'pending').length;
  const countFor = (item) => {
    if (item.count === 'tasks') return Number(counts.tasksActive || 0);
    if (item.count === 'approvals') return Number(counts.tasksApproval || 0);
    if (item.count === 'clients') return pendingRequests;
    return 0;
  };
  $('#nav-scroll').innerHTML = groups.map((group) => `<div class="nav-group">
    <div class="nav-label">${esc(group.label)}</div>
    ${group.items.map((item) => {
      const active = state.route === item.id;
      const count = countFor(item);
      return `<button class="nav-item${active ? ' active' : ''}" type="button" data-route="${item.id}"${active ? ' aria-current="page"' : ''}>
        ${icon(item.icon)}<span>${esc(item.label)}</span>${count ? `<span class="nav-count">${number(count)}</span>` : ''}
      </button>`;
    }).join('')}
  </div>`).join('');
}

function navigate(route) {
  if (!ROUTES.has(route)) route = isPlatformOwner() ? 'overview' : 'command';
  closeInspector();
  closeNav();
  if (location.hash === `#${route}`) renderPage();
  else location.hash = route;
}

function openNav() {
  const shell = $('#app');
  shell.classList.add('nav-open');
  const scrim = $('#nav-scrim');
  scrim.hidden = false;
  requestAnimationFrame(() => scrim.classList.add('open'));
  $('#open-nav').setAttribute('aria-expanded', 'true');
  syncBodyLock();
  $('#close-nav').focus();
}

function closeNav({ restoreFocus = true } = {}) {
  const shell = $('#app');
  if (!shell) return;
  const wasOpen = shell.classList.contains('nav-open');
  shell.classList.remove('nav-open');
  const scrim = $('#nav-scrim');
  if (scrim) {
    scrim.classList.remove('open');
    setTimeout(() => { if (!shell.classList.contains('nav-open')) scrim.hidden = true; }, 280);
  }
  $('#open-nav')?.setAttribute('aria-expanded', 'false');
  syncBodyLock();
  if (wasOpen && restoreFocus && window.matchMedia('(max-width: 960px)').matches) $('#open-nav')?.focus();
}

function syncBodyLock() {
  const inspector = $('#inspector');
  const inspectorOpen = Boolean(inspector && inspector.classList.contains('open'));
  const mobile = window.matchMedia('(max-width: 960px)').matches;
  const navOpen = Boolean($('#app')?.classList.contains('nav-open')) && mobile;
  document.body.classList.toggle('locked', inspectorOpen || navOpen);
  const app = $('#app');
  if (app) app.inert = inspectorOpen;
  const shellBody = $('.shell-body');
  if (shellBody) shellBody.inert = navOpen && !inspectorOpen;
  const sidebar = $('#sidebar');
  if (sidebar) sidebar.inert = mobile && !navOpen;
}

function renderPage() {
  if (!state.me || !state.data || !$('#app') || $('#app').hidden) return;
  const raw = location.hash.replace(/^#\/?/, '') || (isPlatformOwner() ? 'overview' : 'command');
  let route = ROUTES.has(raw) ? raw : (isPlatformOwner() ? 'overview' : 'command');
  if (!state.me.activeBusiness && !OWNER_ROUTES.has(route) && route !== 'settings') route = 'overview';
  state.route = route;
  const crumbRoot = $('#crumb-root');
  if (crumbRoot) crumbRoot.textContent = isPlatformOwner() ? 'Agency' : 'Workspace';
  $('#page-crumb').textContent = ROUTE_TITLES[route] || 'Mission control';
  document.title = `${ROUTE_TITLES[route] || 'Mission control'} · Avenoris`;
  $$('.nav-item').forEach((item) => {
    const active = item.dataset.route === route;
    item.classList.toggle('active', active);
    if (active) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  });

  const pages = {
    overview: renderAgencyOverview,
    clients: renderClientsPage,
    'business-brains': renderBusinessBrainsPage,
    command: renderCommand,
    agents: renderAgentCenter,
    'bot-city': renderCityPage,
    departments: renderDepartmentsPage,
    tasks: renderTasksPage,
    approvals: renderApprovalsPage,
    workflows: renderWorkflowsPage,
    orchestrator: renderOrchestratorPage,
    integrations: renderIntegrationsPage,
    n8n: renderN8nPage,
    'ai-engine': renderAiEnginePage,
    activity: renderActivityPage,
    usage: renderUsagePage,
    analytics: renderAnalyticsPage,
    monitoring: renderMonitoringPage,
    knowledge: renderKnowledgePage,
    team: renderTeamPage,
    settings: renderSettingsPage,
    'workspace-settings': renderWorkspaceSettingsPage,
    memory: renderMemoryPage,
    platform: renderPlatformPage
  };

  const paint = (transitioning) => {
    const view = $('#view');
    view.innerHTML = '';
    view.className = transitioning ? 'view vt' : 'view';
    (pages[route] || renderFallback)();
    requestAnimationFrame(afterRender);
  };

  if (state.hasRendered && document.startViewTransition && !reduceMotion.matches) {
    document.startViewTransition(() => paint(true));
  } else {
    paint(false);
  }
  state.hasRendered = true;
  window.scrollTo(0, 0);
}

function afterRender() {
  updateSyncState();
  animateCounters($('#view'));
  if (state.route === 'agents') {
    layoutNetwork();
    bindNetwork();
  }
}

function updateSyncState() {
  $('#sync-state').textContent = state.lastSync ? `Snapshot ${timeFormat.format(state.lastSync)}` : 'Not synced';
  const health = healthStatus();
  const ai = state.data?.ai?.ai || health.ai || {};
  const dot = $('#runtime-dot');
  const label = $('#runtime-label');
  const meta = $('#runtime-meta');
  if (!health.available) {
    dot.className = 'status-dot paused';
    label.textContent = 'Avenoris runtime';
    meta.textContent = 'Status not reported';
    return;
  }
  const dbReady = health.database === 'configured';
  dot.className = `status-dot ${dbReady ? (ai.configured ? 'live' : 'attention') : 'attention'}`;
  label.textContent = 'Avenoris runtime';
  meta.textContent = `${ai.configured ? 'AI connected' : 'AI not configured'} · ${dbReady ? 'D1 connected' : 'D1 missing'}`;
}

function animateCounters(root) {
  if (!root || reduceMotion.matches || state.counted.has(state.route)) return;
  state.counted.add(state.route);
  $$('[data-count]', root).forEach((element) => {
    const target = Number(element.dataset.count || 0);
    if (!target) { element.textContent = '0'; return; }
    const start = performance.now();
    const duration = 620;
    const step = (now) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      element.textContent = number(Math.round(target * eased));
      if (progress < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

/* — Mission control — */
function renderCommand() {
  const { overview, botCity, tasks, activity, ai: aiEnvelope, usage } = state.data;
  const ai = aiEnvelope?.ai || {};
  const business = overview.business;
  const counts = overview.counts || {};
  const agents = botCity?.agents || [];
  const taskRows = tasks?.tasks || [];
  const approvalTasks = taskRows.filter((task) => task.status === 'needs_approval');
  const failedTasks = taskRows.filter((task) => task.status === 'failed');
  const openTasks = taskRows.filter((task) => ['queued', 'running'].includes(task.status));
  const enabled = agents.filter((agent) => agent.enabled);
  const activeAgents = agents.filter((agent) => ['working', 'attention'].includes(agent.status));
  const ready = Boolean(ai.configured) && can('ai.execute') && enabled.length > 0;
  const reason = !can('ai.execute')
    ? 'Your role can inspect the workspace but cannot queue work.'
    : !ai.configured
      ? (ai.reason || 'The AI provider is not configured on this Worker.')
      : !enabled.length
        ? 'No specialist is enabled by server policy.'
        : 'Sensitive external actions are held for a human decision. The model itself has no tools; approved tool calls run at a separate boundary.';

  $('#view').innerHTML = `
    ${pageHead(`Workspace / ${business.name}`, 'Mission control', `${business.industry} · ${overview.membership?.role || 'member'} workspace · ${business.slug}`, `
      <button class="button secondary" type="button" data-route="agents">${icon('agents')} Agent center ${icon('arrow', 'arrow')}</button>
    `)}
    ${metrics([
      { label: 'Agents available', count: enabled.length, suffix: `/${agents.length}`, note: `${activeAgents.length} active or awaiting a decision` },
      { label: 'Open tasks', count: openTasks.length, note: `${number(counts.tasks || 0)} recorded · ${number(counts.tasksFailed || 0)} failed` },
      { label: 'Awaiting approval', count: approvalTasks.length, note: approvalTasks.length ? 'A human decision is required' : 'Approval queue clear', signal: approvalTasks.length > 0 },
      { label: 'Tokens recorded', count: overview.usage?.totalTokens || 0, note: `${number(overview.usage?.requests || 0)} provider requests` }
    ])}
    <div class="grid-main">
      <div class="stack">
        <section class="deck" aria-labelledby="directive-title">
          <div class="deck-head">
            <div><h2 id="directive-title">Issue a directive</h2><p>Send work to one specialist. The operator chooses the agent; the runtime does not auto-route.</p></div>
            <span class="deck-state">${statusDot(ready ? 'live' : 'idle', 'on-deck')}${ready ? 'Engine ready' : 'Engine unavailable'}</span>
          </div>
          <form id="command-form" class="deck-form">
            <div class="field">
              <label for="command-prompt">Directive</label>
              <textarea id="command-prompt" name="prompt" maxlength="4000" placeholder="Describe the work, the context and the expected draft" ${ready ? '' : 'disabled'}></textarea>
            </div>
            <div class="deck-controls">
              <div class="field">
                <label for="command-agent">Specialist</label>
                <select id="command-agent" name="agentId" ${ready ? '' : 'disabled'}>
                  ${enabled.length ? enabled.map((agent) => `<option value="${esc(agent.key)}">${esc(agent.name)} · ${esc(agent.role || 'Specialist')}</option>`).join('') : '<option value="">No enabled specialist</option>'}
                </select>
              </div>
              <button class="button on-dark" type="submit" ${ready ? '' : 'disabled'}>Queue directive</button>
            </div>
            <div class="deck-note">
              ${statusDot(ready ? 'live' : 'paused', 'on-deck')}
              <span>${esc(reason)}</span>
              ${ready ? '<span class="deck-hint"><span class="key">Ctrl</span><span class="key">Enter</span></span>' : ''}
            </div>
          </form>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>Agent floor</h2><span class="panel-meta">${activeAgents.length ? `${activeAgents.length} active` : 'All idle'}</span></div>
          <div>${agents.length ? agents.map(agentFloorRow).join('') : empty('No agent registry', 'The tenant has no stored agent rows.')}</div>
        </section>

        <div class="grid-even">
          ${panel('Approvals', `${approvalTasks.length} waiting`, `<div class="panel-body tight">${approvalTasks.length ? approvalTasks.slice(0, 4).map(taskListRow).join('') : empty('No approvals waiting', 'No human decision is queued.')}</div>`)}
          ${panel('Recent activity', plural((activity?.activity || []).length, 'event'), `<div class="panel-body tight">${activityList(activity?.activity || [], 5)}</div>`)}
        </div>
      </div>

      <div class="stack">
        ${panel('AI engine', statePill(ai.configured ? 'configured' : 'available'), `<div class="panel-body">
          <div class="fact-list">
            <div class="fact-row"><span>Provider</span><strong>${esc(providerLabel(ai.provider))}</strong></div>
            <div class="fact-row"><span>Model</span><strong title="${esc(ai.model || '')}">${esc(short(ai.model || '—', 27))}</strong></div>
            <div class="fact-row"><span>Free cloud tier</span><strong>${esc(ai.freeTier ? 'declared' : 'not reported')}</strong></div>
            <div class="fact-row"><span>Execution</span><strong>${esc(ai.executionMode || 'disabled')}</strong></div>
          </div>
          <div style="margin-top:12px">${notice(ai.reason || (ai.configured ? 'Provider and model are configured server-side.' : 'No provider credentials are present.'), ai.configured ? '' : 'warning')}</div>
          <button class="button secondary wide" style="margin-top:12px" type="button" data-route="ai-engine">Open AI engine</button>
        </div>`)}
        ${panel('Attention', failedTasks.length ? `${failedTasks.length} failed` : 'Clear', `<div class="panel-body tight">
          ${failedTasks.length ? failedTasks.slice(0, 3).map(taskListRow).join('') : `<div class="panel-body">${notice('No failed execution in the newest task rows.', '', 'check')}</div>`}
        </div>`)}
        ${panel('Quick access', 'workspace', `<div class="panel-body tight">
          <button class="list-row" type="button" data-route="tasks"><span class="list-main"><span class="list-title">Task center</span><span class="list-sub">${taskRows.length} stored records</span></span><span class="list-chevron">${icon('chevron')}</span></button>
          <button class="list-row" type="button" data-route="usage"><span class="list-main"><span class="list-title">Usage and costs</span><span class="list-sub">${number(usage && !usage.__unavailable ? (usage.usage || []).length : 0)} usage rows</span></span><span class="list-chevron">${icon('chevron')}</span></button>
          <button class="list-row" type="button" data-route="integrations"><span class="list-main"><span class="list-title">Integrations</span><span class="list-sub">${connectedIntegrationCount()} connected records</span></span><span class="list-chevron">${icon('chevron')}</span></button>
        </div>`)}
      </div>
    </div>`;
}

function connectedIntegrationCount() {
  return Number(state.data?.overview?.counts?.integrationsConnected || 0);
}

/* — Agent center — */
function renderAgentCenter() {
  const agents = state.data.botCity?.agents || [];
  const active = agents.filter((agent) => ['working', 'attention'].includes(agent.status));
  const options = ['working', 'attention', 'idle', 'paused'];
  $('#view').innerHTML = `
    ${pageHead('Workspace / AI agents', 'Agent center', 'The seven specialists provisioned for this tenant. Status comes from stored tasks and server policy. Progress, movement and per-agent events are not measured.', `
      <span class="head-meta">${agents.filter((agent) => agent.enabled).length} of ${agents.length} available${active.length ? ` · ${active.length} active` : ''}</span>
    `)}
    <section class="network-panel" aria-labelledby="network-title">
      <div class="network-head">
        <div><h2 id="network-title">Agent network</h2><p>Every path joins the command layer to a specialist. A path moves only while a stored task is running or awaiting approval.</p></div>
        <div class="network-legend">
          <span><span class="status-dot live" aria-hidden="true"></span>Running</span>
          <span><span class="status-dot attention" aria-hidden="true"></span>Needs approval</span>
          <span>${statusDot('idle')}Idle</span>
          <span>${statusDot('paused')}Paused</span>
        </div>
      </div>
      <div class="network-stage" id="network-stage">
        <svg class="network-links" id="network-links" aria-hidden="true"></svg>
        <div class="network-core">
          <span class="brand-mark" aria-hidden="true">A</span>
          <strong>Command layer</strong>
          <span>${agents.length} specialists · manual routing</span>
        </div>
        ${agents.map((agent) => {
          const meta = statusMeta(agent.status);
          return `<button class="network-node" type="button" data-agent="${esc(agent.id)}" data-tone="${meta.tone}" style="left:50%;top:50%;opacity:0">
            <span class="node-top">${agentIcon(agent.key)}<strong>${esc(agent.name)}</strong><span class="status-dot ${meta.tone}${meta.pulse ? ' pulse' : ''}" aria-hidden="true" style="margin-left:auto"></span></span>
            <span class="node-state">${esc(meta.label)}</span>
            <span class="node-task">${esc(agent.currentTask?.title || 'No active task')}</span>
          </button>`;
        }).join('')}
      </div>
      <p class="network-mobile-note">The network needs a wider canvas. The agent cards below carry the same stored status and current task.</p>
      <div class="network-foot"><span>Status from stored tasks and server policy</span><span>${active.length ? `${active.length} active` : 'No active execution'}</span></div>
    </section>

    <div class="toolbar" style="margin-top:18px">
      <div class="field grow"><label for="agent-search">Search</label><input id="agent-search" type="search" placeholder="Name or role" value="${esc(state.agentQuery)}"></div>
      <div class="field"><label for="agent-status">Status</label><select id="agent-status">
        <option value="all">All statuses</option>
        ${options.map((value) => `<option value="${value}"${state.agentStatus === value ? ' selected' : ''}>${esc(statusMeta(value).label)}</option>`).join('')}
      </select></div>
      <div class="field"><label for="agent-dept">Department</label><select id="agent-dept">
        <option value="all">All departments</option>
        ${DEPARTMENTS.map((department) => `<option value="${department.id}"${state.agentDept === department.id ? ' selected' : ''}>${esc(department.name)}</option>`).join('')}
      </select></div>
      <span class="spacer"></span>
      <span class="toolbar-count" id="agent-count">${agents.length} specialists</span>
    </div>
    <div class="agent-grid" id="agent-grid">
      ${agents.map((agent) => {
        const department = departmentFor(agent.key);
        return `<button class="agent-card" type="button" data-agent="${esc(agent.id)}" data-name="${esc(`${agent.name} ${agent.role || ''} ${agent.key} ${department.name}`.toLowerCase())}" data-status="${esc(agent.status)}" data-department="${esc(department.id)}">
          <span class="agent-card-top">
            <span class="agent-identity">${agentGlyph(agent)}<span class="agent-copy"><span class="agent-name">${esc(agent.name)}</span><span class="agent-role">${esc(agent.role || 'Specialist')}</span></span></span>
            ${statePill(agent.status)}
          </span>
          <span class="agent-card-task"><span>${agent.currentTask ? 'Current task' : 'Current work'}</span><span>${esc(agent.currentTask?.title || 'No active task')}</span></span>
          <span class="agent-card-foot"><span>${esc(department.name)} · ${number(agent.taskCountInWindow)} tasks · ${number(agent.recentFailedExecutions)} failed</span><span class="open">Inspect ${icon('chevron')}</span></span>
        </button>`;
      }).join('')}
    </div>
    <div id="agent-empty" hidden>${empty('No specialist matches', 'Change the search, status or department filter.', 'search')}</div>
    <p class="section-note" style="margin-top:12px">Open a specialist to edit tenant instructions, narrow its tool permissions or pause it. A platform pause always wins over a tenant enable.</p>`;
  applyAgentFilters();
}

function layoutNetwork() {
  const stage = $('#network-stage');
  if (!stage) return;
  const panel = stage.closest('.network-panel');
  const nodes = $$('.network-node', stage);
  const svg = $('#network-links');
  if (!nodes.length || !svg) return;
  const rect = stage.getBoundingClientRect();
  if (rect.width < 640) {
    panel?.classList.add('network-compact');
    return;
  }
  panel?.classList.remove('network-compact');
  const width = rect.width;
  const height = rect.height;
  const cx = width / 2;
  const cy = height / 2;
  const rx = Math.min(width * 0.36, 430);
  const ry = Math.min(height * 0.32, 128);
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  const paths = nodes.map((node, index) => {
    const angle = -Math.PI / 2 + (index * 2 * Math.PI) / nodes.length;
    const x = cx + Math.cos(angle) * rx;
    const y = cy + Math.sin(angle) * ry;
    node.style.left = `${x}px`;
    node.style.top = `${y}px`;
    node.style.opacity = '1';
    const mx = (cx + x) / 2 + (y - cy) * 0.08;
    const my = (cy + y) / 2 - (x - cx) * 0.08;
    return `<path class="link ${node.dataset.tone || 'idle'}" data-index="${index}" d="M${cx} ${cy} Q${mx} ${my} ${x} ${y}"/>`;
  });
  svg.innerHTML = paths.join('');
}

function bindNetwork() {
  const stage = $('#network-stage');
  const panel = stage?.closest('.network-panel');
  if (!stage || !panel) return;
  const highlight = (node) => {
    if (!node) return;
    const nodes = $$('.network-node', stage);
    const index = nodes.indexOf(node);
    $$('.network-links path', stage).forEach((path) => path.classList.remove('is-hover'));
    const path = $$('.network-links path', stage)[index];
    if (path) path.classList.add('is-hover');
  };
  stage.addEventListener('mouseover', (event) => highlight(event.target.closest('.network-node')));
  stage.addEventListener('focusin', (event) => highlight(event.target.closest('.network-node')));
  stage.addEventListener('mouseout', (event) => {
    if (event.target.closest('.network-node')) $$('.network-links path', stage).forEach((path) => path.classList.remove('is-hover'));
  });
  stage.addEventListener('focusout', () => $$('.network-links path', stage).forEach((path) => path.classList.remove('is-hover')));

  if (!finePointer.matches || reduceMotion.matches) return;
  let frame = 0;
  panel.addEventListener('pointermove', (event) => {
    if (frame) return;
    const x = event.clientX;
    const y = event.clientY;
    frame = requestAnimationFrame(() => {
      const rect = panel.getBoundingClientRect();
      panel.style.setProperty('--mx', `${x - rect.left}px`);
      panel.style.setProperty('--my', `${y - rect.top}px`);
      frame = 0;
    });
  });
}

function applyAgentFilters() {
  const query = $('#agent-search')?.value.toLowerCase().trim() || '';
  const status = $('#agent-status')?.value || 'all';
  const department = $('#agent-dept')?.value || 'all';
  state.agentQuery = query;
  state.agentStatus = status;
  state.agentDept = department;
  let visible = 0;
  $$('#agent-grid .agent-card').forEach((card) => {
    const matches = (!query || card.dataset.name.includes(query)) && (status === 'all' || card.dataset.status === status) && (department === 'all' || card.dataset.department === department);
    card.hidden = !matches;
    if (matches) visible += 1;
  });
  const total = $$('#agent-grid .agent-card').length;
  const count = $('#agent-count');
  if (count) count.textContent = `${visible} of ${total} specialists`;
  const emptyState = $('#agent-empty');
  if (emptyState) emptyState.hidden = visible > 0;
}

/* — Bot City — */
function renderCityPage() {
  const { botCity, activity } = state.data;
  const agents = botCity?.agents || [];
  const enabled = agents.filter((agent) => agent.enabled);
  const commandAgent = agents.find((agent) => agent.key === 'assistant');
  $('#view').innerHTML = `
    ${pageHead('Workspace / Bot City', 'Bot City', 'A floor plan of the stored workforce. Departments are a presentation grouping of server-side agent roles; no movement or conversation is simulated.', `
      <span class="head-meta">${enabled.length} of ${agents.length} available</span>
    `)}
    <section class="city-panel" aria-labelledby="city-title">
      <div class="city-head">
        <div><h2 id="city-title">Workforce floor</h2><p>Status reflects enabled state, server policy and stored task status.</p></div>
        <div class="network-legend">
          <span><span class="status-dot live" aria-hidden="true"></span>Running</span>
          <span><span class="status-dot attention" aria-hidden="true"></span>Needs approval</span>
          <span>${statusDot('idle')}Idle</span>
          <span>${statusDot('paused')}Paused</span>
        </div>
      </div>
      <div class="city-body">
        ${commandAgent ? `<button class="city-core" type="button" data-agent="${esc(commandAgent.id)}" aria-label="Inspect ${esc(commandAgent.name)} — ${esc(statusMeta(commandAgent.status).label)}">
          <span class="brand-mark" aria-hidden="true">A</span>
          <div><strong>${esc(commandAgent.name)}</strong><span>${esc(statusMeta(commandAgent.status).label)} · ${esc(commandAgent.currentTask?.title || 'No active task')} · command layer</span></div>
          <span class="state">${botCity?.historyWindow || 100}-task window</span>
        </button>` : `<div class="city-core">
          <span class="brand-mark" aria-hidden="true">A</span>
          <div><strong>Avenoris core</strong><span>${agents.length} specialists · manual routing</span></div>
        </div>`}
        <div class="city-spine"></div>
        <div class="city-sectors">
          ${DEPARTMENTS.filter((department) => department.id !== 'command').map((department) => {
            const members = agents.filter((agent) => department.keys.includes(agent.key));
            return `<section class="sector">
              <div class="sector-head"><strong>${esc(department.name)}</strong><span>${members.length}</span></div>
              ${members.length ?             members.map((agent) => `<button class="city-agent" type="button" data-agent="${esc(agent.id)}" aria-label="Inspect ${esc(agent.name)} — ${esc(statusMeta(agent.status).label)}">
                ${agentIcon(agent.key)}<span>${esc(agent.name)}</span>${statusDot(agent.status)}
              </button>`).join('') : '<p class="sector-empty">No specialist assigned</p>'}
            </section>`;
          }).join('')}
        </div>
      </div>
      <div class="city-note"><span>Statuses are derived from stored tasks and server policy</span><span>Task progress and per-agent activity are not measured</span></div>
    </section>

    <div class="grid-even" style="margin-top:16px">
      ${panel('Recent activity', plural((activity?.activity || []).length, 'event'), `<div class="panel-body tight">${activityList(activity?.activity || [], 5)}</div>`)}
      ${panel('Projection limits', 'read-only', `<div class="panel-body">
        <div class="fact-list">
          <div class="fact-row"><span>Task progress</span><strong>not measured</strong></div>
          <div class="fact-row"><span>Agent activity events</span><strong>not stored</strong></div>
          <div class="fact-row"><span>Movement and conversations</span><strong>not exposed</strong></div>
          <div class="fact-row"><span>Agent configuration</span><strong>tenant inspector</strong></div>
        </div>
        <p class="section-note" style="margin-top:12px">Bot City is a read-only projection of stored agent and task state. The floor plan is information design, not a live simulation.</p>
      </div>`)}
    </div>`;
}

/* — Departments — */
function renderDepartmentsPage() {
  const selected = DEPARTMENTS.find((department) => department.id === state.selectedDepartment) || DEPARTMENTS[0];
  const agents = state.data.botCity?.agents || [];
  const members = agents.filter((agent) => selected.keys.includes(agent.key));
  const tasks = (state.data.tasks?.tasks || []).filter((task) => members.some((agent) => agent.id === task.agent_id));
  $('#view').innerHTML = `
    ${pageHead('Workspace / Departments', 'Departments', 'The operating structure around the seven specialists. Membership is a presentation grouping of stored agent roles.', `<span class="head-meta">${DEPARTMENTS.length} departments</span>`)}
    <div class="grid-main">
      <section class="panel"><div class="panel-body tight">
        ${DEPARTMENTS.map((department) => {
          const departmentMembers = agents.filter((agent) => department.keys.includes(agent.key));
          const active = departmentMembers.filter((agent) => ['working', 'attention'].includes(agent.status)).length;
          return `<button class="list-row${selected.id === department.id ? ' selected' : ''}" type="button" data-department="${department.id}">
            <span class="kind-dot ${active ? 'approval' : ''}"></span>
            <span class="list-main"><span class="list-title">${esc(department.name)}</span><span class="list-sub"><span>${departmentMembers.length} specialist${departmentMembers.length === 1 ? '' : 's'}</span><span class="sep">·</span><span>${active} active or awaiting</span></span></span>
            <span class="list-chevron">${icon('chevron')}</span>
          </button>`;
        }).join('')}
      </div></section>
      <div class="stack">
        ${panel(selected.name, `${members.length} specialists`, `<div class="panel-body">
          <p class="detail-copy" style="margin-top:0">${esc(selected.remit)}.</p>
          <div class="fact-list" style="margin-top:12px">
            <div class="fact-row"><span>Assigned specialists</span><strong>${members.length}</strong></div>
            <div class="fact-row"><span>Stored tasks</span><strong>${tasks.length}</strong></div>
            <div class="fact-row"><span>Workflow steps</span><strong>${tasks.length ? 'available in Workflows' : 'none yet'}</strong></div>
          </div>
          ${members.length ? `<div class="detail-list" style="margin-top:14px">${members.map((agent) => `<button class="detail-list-row" type="button" data-agent="${esc(agent.id)}"><span>${esc(agent.name)}</span><b>${esc(statusMeta(agent.status).label)}</b></button>`).join('')}</div>` : `<div style="margin-top:14px">${notice('No specialist is provisioned for this department. The structure exists for future staffing.', 'warning')}</div>`}
        </div>`)}
        ${panel('Boundary', 'stored state', `<div class="panel-body"><p class="section-note">Workflows, integrations, n8n and tools are real tenant surfaces. An external connection appears only after the provider answers a health check; no department relationship is invented here.</p></div>`)}
      </div>
    </div>`;
}

/* — Tasks — */
function taskTable(tasks) {
  if (!tasks.length) return `<tr><td colspan="6">${empty('No tasks recorded', 'Task rows appear after a real AI execution. No priority, progress or synthetic task data is shown.', 'tasks')}</td></tr>`;
  return tasks.map((task) => `<tr class="clickable" tabindex="0" data-task="${esc(task.id)}" data-title="${esc((task.title || '').toLowerCase())}" data-status="${esc(task.status)}">
    <td><span class="task-title">${esc(task.title || 'Untitled task')}</span><span class="task-sub">${esc(short(task.output || 'No output recorded', 86))}</span></td>
    <td>${esc(taskAgentName(task))}</td>
    <td><span class="status-line">${statusDot(task.status)}${esc(statusMeta(task.status).label)}</span></td>
    <td class="num">${esc(date(task.created_at))}</td>
    <td class="num">${esc(date(task.updated_at || task.created_at))}</td>
    <td class="actions"><span class="text-link">Inspect ${icon('chevron')}</span></td>
  </tr>`).join('');
}

function renderTasksPage() {
  const tasks = state.data.tasks?.tasks || [];
  const open = tasks.filter((task) => ['queued', 'running'].includes(task.status)).length;
  const waiting = tasks.filter((task) => task.status === 'needs_approval').length;
  $('#view').innerHTML = `
    ${pageHead('Workspace / Work', 'Task center', 'Stored execution records from this tenant. Open a row to inspect the output and approval context.', `<span class="head-meta">${tasks.length} records · ${open} open · ${waiting} waiting</span>`)}
    <div class="toolbar">
      <div class="field grow"><label for="task-search">Search</label><input id="task-search" type="search" placeholder="Task title" value="${esc(state.taskQuery)}"></div>
      <div class="field"><label for="task-status">Status</label><select id="task-status">
        <option value="all">All statuses</option>
        ${['needs_approval', 'queued', 'running', 'completed', 'failed'].map((status) => `<option value="${status}"${state.taskStatus === status ? ' selected' : ''}>${esc(statusMeta(status).label)}</option>`).join('')}
      </select></div>
      <span class="spacer"></span><span class="toolbar-count" id="task-count">${tasks.length} records</span>
    </div>
    <section class="panel"><div class="table-wrap"><table class="data">
      <thead><tr><th>Task</th><th>Specialist</th><th>Status</th><th class="num">Created</th><th class="num">Updated</th><th></th></tr></thead>
      <tbody id="task-table-body">${taskTable(tasks)}</tbody>
    </table></div></section>
    <p class="section-note" style="margin-top:12px">The backend exposes no priority, progress percentage or task-detail endpoint. These rows use the documented task-list fields only.</p>`;
  applyTaskFilters();
}

function applyTaskFilters() {
  const query = $('#task-search')?.value.toLowerCase().trim() || '';
  const status = $('#task-status')?.value || 'all';
  state.taskQuery = query;
  state.taskStatus = status;
  let visible = 0;
  $$('#task-table-body tr[data-task]').forEach((row) => {
    const matches = (!query || row.dataset.title.includes(query)) && (status === 'all' || row.dataset.status === status);
    row.hidden = !matches;
    if (matches) visible += 1;
  });
  const count = $('#task-count');
  if (count) count.textContent = `${visible} of ${$$('#task-table-body tr[data-task]').length} records`;
}

/* — Approvals — */
function renderApprovalsPage() {
  const tasks = (state.data.tasks?.tasks || []).filter((task) => task.status === 'needs_approval');
  const owner = isOwner();
  $('#view').innerHTML = `
    ${pageHead('Workspace / Work', 'Approvals', 'Work waiting for an operator decision. Approving closes a task as complete; rejecting closes it as failed. Both decisions are audited.', `<span class="head-meta">${tasks.length} waiting</span>`)}
    <section class="panel">
      ${tasks.length ? `<div class="table-wrap"><table class="data">
        <thead><tr><th>Task</th><th>Specialist</th><th class="num">Waiting since</th><th class="actions">Decision</th></tr></thead>
        <tbody>${tasks.map((task) => `<tr>
          <td><span class="task-title">${esc(task.title)}</span><span class="task-sub">${esc(short(task.output || 'No output recorded', 90))}</span></td>
          <td>${esc(taskAgentName(task))}</td>
          <td class="num">${esc(date(task.created_at))}</td>
          <td class="actions"><button class="button small secondary" type="button" data-task="${esc(task.id)}">Inspect</button>${owner ? ` <button class="button small primary" type="button" data-decision="approve" data-task="${esc(task.id)}">Approve</button> <button class="button small danger" type="button" data-decision="reject" data-task="${esc(task.id)}">Reject</button>` : ''}</td>
        </tr>`).join('')}</tbody>
      </table></div>` : empty('No approvals waiting', 'The approval queue is clear. New gated work appears here after a real execution.', 'approvals')}
    </section>
    ${owner ? '' : '<p class="section-note" style="margin-top:12px">Decisions are limited to the business owner. This view is read-only for your role.</p>'}`;
}

/* — Workflows — */
function workflowCard(workflow, canManage) {
  const steps = workflow.steps || [];
  return `<article class="workflow-card">
    <div class="workflow-card-head"><div><h3>${esc(workflow.name)}</h3><span class="workflow-meta">${plural(steps.length, 'step')} · ${plural(workflow.runs || 0, 'run')}</span></div>${statePill(workflow.status === 'active' ? 'configured' : 'paused', workflow.status)}</div>
    <ol class="workflow-step-list">${steps.map((step) => `<li><span>${esc(step.title)}</span><b>${esc(step.agentKey)}</b></li>`).join('')}</ol>
    ${canManage ? `<div class="workflow-actions"><input class="workflow-input" data-workflow-input="${esc(workflow.id)}" maxlength="1000" placeholder="Optional context for this run" aria-label="Context for ${esc(workflow.name)}"><button class="button small primary" type="button" data-workflow-run="${esc(workflow.id)}">Run workflow</button><span class="workflow-meta">executes the real AI engine</span></div>` : '<span class="workflow-meta">Owner approval is required to run.</span>'}
  </article>`;
}

function workflowRunRow(run) {
  const meta = statusMeta(run.status);
  const steps = run.steps || [];
  return `<div class="workflow-run">
    <div class="workflow-run-head"><span class="state ${meta.tone}">${statusDot(run.status)}${esc(meta.label)}</span><span class="workflow-meta">${esc(run.workflowName || 'Workflow')} · ${esc(String(run.createdAt || '').slice(0, 16).replace('T', ' '))}</span></div>
    <div class="workflow-run-steps">${steps.map((step) => `<span class="workflow-chip ${esc(step.status)}" title="${esc(step.error || step.title)}">${esc(step.title)}</span>`).join('')}</div>
    ${run.error ? `<p class="workflow-error">${esc(run.error)}</p>` : ''}
    ${steps.length ? `<details class="workflow-detail"><summary>Run detail</summary>${run.input ? `<p class="workflow-meta">Input: ${esc(short(run.input, 200))}</p>` : ''}${steps.map((step) => `<div class="workflow-step-output"><strong>${esc(step.title)}</strong><span class="state ${statusMeta(step.status).tone}">${esc(statusMeta(step.status).label)}</span>${step.error ? `<p class="workflow-error">${esc(step.error)}</p>` : `<p>${esc(short(step.output || 'No output recorded.', 500))}</p>`}</div>`).join('')}</details>` : ''}
  </div>`;
}

function renderWorkflowsPage() {
  const envelope = state.data.workflows;
  const unavailable = envelope?.__unavailable;
  const workflows = envelope && !unavailable ? envelope.workflows || [] : [];
  const runs = envelope && !unavailable ? envelope.runs || [] : [];
  const templates = envelope && !unavailable ? envelope.templates || [] : [];
  const canManage = state.me?.activeBusiness?.role === 'owner';
  $('#view').innerHTML = `
    ${pageHead('Workspace / Automation', 'Workflows', 'Durable multi-agent runs. Each step calls the same server-side AI engine as a directive, persists its task and step record, and pauses at a real approval gate.', `<span class="head-meta">${plural(workflows.length, 'workflow')} · ${plural(runs.length, 'run')}</span>`)}
    ${unavailable ? notice(envelope.message || 'The workflow service is unavailable.', 'warning') : ''}
    <div class="grid-main">
      <section class="panel">
        <div class="panel-head"><h2>Your workflows</h2><span class="panel-meta">tenant scoped</span></div>
        <div class="panel-body">
          ${workflows.length ? `<div class="workflow-list">${workflows.map((workflow) => workflowCard(workflow, canManage)).join('')}</div>` : empty('No workflows yet', canManage ? 'Install a template on the right, then run it. A workflow is a saved sequence of real agent steps.' : 'The business owner has not installed a workflow yet.', 'workflows')}
        </div>
      </section>
      <div class="stack">
        ${canManage && templates.length ? `<section class="panel"><div class="panel-head"><h2>Templates</h2><span class="panel-meta">owner only</span></div><div class="panel-body"><div class="template-list">${templates.map((template) => `<div class="template-row"><div><strong>${esc(template.name)}</strong><p>${esc(template.description)}</p></div><button class="button small ghost" type="button" data-workflow-template="${esc(template.id)}">Install</button></div>`).join('')}</div></div></section>` : ''}
        ${panel('Recent runs', 'durable history', `<div class="panel-body">${runs.length ? `<div class="workflow-runs">${runs.slice(0, 8).map(workflowRunRow).join('')}</div>` : '<p class="section-note" style="margin:0">No workflow has run yet. Starting one creates a durable run, tasks and step records.</p>'}</div>`)}
        ${panel('Execution boundary', 'real, not simulated', `<div class="panel-body"><p class="section-note" style="margin:0">A step only completes when the AI engine returns output. A sensitive step pauses the run as <code>needs_approval</code>; approving the task resumes the next step, rejecting closes the run. There is no fake progress.</p></div>`)}
      </div>
    </div>`;
}

async function installWorkflowTemplate(templateId) {
  try {
    await api('/api/business/workflows', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken },
      body: JSON.stringify({ templateId })
    });
    toast('Workflow installed.');
    await loadWorkspace();
  } catch (error) {
    toast(error.message);
  }
}

async function runWorkflow(workflowId) {
  try {
    const input = document.querySelector(`[data-workflow-input="${workflowId}"]`)?.value.trim() || '';
    const payload = await api(`/api/business/workflows/${encodeURIComponent(workflowId)}/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken },
      body: JSON.stringify({ input })
    });
    const status = payload.run?.status;
    toast(status === 'completed' ? 'Workflow completed.' : status === 'needs_approval' ? 'Workflow paused for approval.' : payload.run?.error || 'Workflow finished with an error.');
    await loadWorkspace();
  } catch (error) {
    toast(error.message);
  }
}

/* — Orchestrator — */
function orchestrationStep(step) {
  const meta = statusMeta(step.status);
  const tool = step.tool;
  const toolTone = tool?.status === 'completed' ? 'good' : tool?.status === 'failed' || tool?.status === 'denied' ? 'bad' : tool?.status === 'pending_approval' ? 'warning' : '';
  return `<div class="orchestration-step ${esc(step.status)}">
    <span class="orchestration-index">${Number(step.index) + 1}</span>
    <div class="orchestration-step-main">
      <div class="orchestration-step-head"><strong>${esc(step.title)}</strong><span class="state ${meta.tone}">${statusDot(step.status)}${esc(meta.label)}</span></div>
      <span class="orchestration-meta">${esc(step.agentKey)}${step.dependsOn?.length ? ` · waits for ${step.dependsOn.map((index) => Number(index) + 1).join(', ')}` : ''}${step.attempts ? ` · ${step.attempts} attempt${step.attempts === 1 ? '' : 's'}` : ''}</span>
      ${tool ? `<div class="orchestration-tool"><code>${esc(tool.name)}</code><span class="state ${toolTone}">${esc(tool.status === 'pending_approval' ? 'waiting for approval' : tool.status)}</span><span>${esc(tool.risk)} risk</span>${tool.result ? `<span class="orchestration-tool-result">${esc(short(tool.result, 180))}</span>` : tool.error ? `<span class="orchestration-tool-result">${esc(short(tool.error, 180))}</span>` : ''}</div>` : ''}
      ${step.error ? `<p class="orchestration-error">${esc(step.error)}</p>` : step.output ? `<p class="orchestration-output">${esc(short(step.output, 360))}</p>` : ''}
    </div>
  </div>`;
}

function orchestrationRun(run, canManage) {
  const meta = statusMeta(run.status);
  const steps = run.steps || [];
  const messages = run.messages || [];
  const verification = run.verification;
  const summary = run.summary || (run.status === 'failed' ? 'No plan was stored' : 'Plan pending');
  const pausedStep = steps.find((step) => step.status === 'needs_approval');
  const pausedTask = (state.data.tasks?.tasks || []).find((task) => task.id === pausedStep?.taskId);
  const canRecover = Boolean(run.status === 'needs_approval' && pausedTask && pausedTask.status !== 'needs_approval');
  return `<article class="orchestration-run">
    <div class="orchestration-run-head">
      <div>
        <h3>${esc(run.goal)}</h3>
        <span class="orchestration-meta">${esc(summary)} · ${esc(date(run.createdAt))}</span>
      </div>
      <span class="state ${meta.tone}">${statusDot(run.status)}${esc(meta.label)}</span>
    </div>
    ${steps.length ? `<div class="orchestration-steps">${steps.map(orchestrationStep).join('')}</div>` : ''}
    <div class="orchestration-facts">
      <span>${plural(steps.length, 'delegated step')}</span>
      <span>${plural(messages.length, 'handoff')}</span>
      ${verification ? `<span class="orchestration-verdict ${verification.pass === true ? 'pass' : verification.pass === false ? 'fail' : 'unknown'}">${verification.pass === true ? 'Verified' : verification.pass === false ? 'Verification failed' : 'Verification unavailable'}</span>` : ''}
    </div>
    ${run.error ? `<p class="orchestration-error">${esc(run.error)}</p>` : ''}
    ${run.counts ? `<div class="orchestration-actions"><span>${run.counts.steps} steps · ${run.counts.messages} handoffs</span><button class="button small ghost" type="button" data-orchestration-open="${esc(run.id)}">Open details</button></div>` : ''}
    ${verification?.summary ? `<p class="orchestration-summary">${esc(verification.summary)}</p>` : ''}
    <details class="workflow-detail">
      <summary>Plan, handoffs and delivered work</summary>
      ${run.plan?.summary ? `<p class="orchestration-meta">Plan: ${esc(run.plan.summary)}</p>` : ''}
      ${messages.length ? `<div class="orchestration-messages">${messages.slice(-10).map((message) => `<div class="orchestration-message"><div><b>${esc(message.from)}</b><span>→</span><b>${esc(message.to)}</b><span class="orchestration-kind">${esc(message.kind)}</span></div><p>${esc(short(message.content, 500))}</p></div>`).join('')}</div>` : '<p class="section-note">No handoff messages recorded.</p>'}
      ${run.output ? `<div class="orchestration-deliverable"><strong>Delivered work</strong><p>${esc(run.output)}</p></div>` : ''}
    </details>
    ${run.status === 'needs_approval' ? `<div class="orchestration-actions"><span>${canRecover ? 'The decision was recorded, but the run did not resume.' : pausedStep?.tool ? 'A write tool has its own approval task. The plan resumes only after that tool executes.' : 'A delegated step is waiting for a human decision.'}</span>${canRecover ? `<button class="button small primary" type="button" data-orchestration-resume="${esc(run.id)}">Resume run</button>` : '<button class="button small primary" type="button" data-route="approvals">Open approvals</button>'}</div>` : ''}
    ${run.status === 'needs_review' ? `<div class="orchestration-actions"><span>The work is preserved, but verification did not pass. Retry the verifier or review the delivered output.</span><button class="button small primary" type="button" data-orchestration-verify="${esc(run.id)}">Retry verification</button></div>` : ''}
    ${['planning', 'running', 'needs_approval', 'needs_review'].includes(run.status) && canManage ? `<div class="orchestration-actions"><span>Stops new steps and closes queued work. A tool already executing is not interrupted.</span><button class="button small ghost" type="button" data-orchestration-cancel="${esc(run.id)}">Cancel run</button></div>` : ''}
    ${run.status === 'failed' && canManage ? `<span class="orchestration-meta">A failed run is preserved with its step outputs. Start a new goal to retry.</span>` : ''}
  </article>`;
}

function renderOrchestratorPage() {
  const envelope = state.data.orchestrations;
  const unavailable = envelope?.__unavailable;
  const runs = envelope && !unavailable ? envelope.runs || [] : [];
  const canManage = state.me?.activeBusiness?.role === 'owner' && can('ai.execute');
  const ai = state.data.ai?.ai || {};
  $('#view').innerHTML = `
    ${pageHead('Workspace / Work', 'Orchestrator', 'Give one business goal to the planner. It selects enabled specialists, stores a dependency-aware plan, delegates real tasks, shares bounded context and verifies the delivered work before calling the run complete.', `<span class="head-meta">${runs.length} run${runs.length === 1 ? '' : 's'}</span>`)}
    ${unavailable ? notice(envelope.message || 'The orchestrator is unavailable.', 'warning') : ''}
    <div class="grid-main">
      <div class="stack">
        <section class="panel">
          <div class="panel-head"><h2>Delegate a goal</h2><span class="panel-meta">planner + specialists + verifier</span></div>
          <div class="panel-body">
            ${canManage ? `<form id="orchestration-form" class="orchestration-form">
              <div class="field"><label for="orchestration-goal">Business goal</label><textarea id="orchestration-goal" name="goal" maxlength="2000" placeholder="Example: Research the Dutch accounting market, prepare a positioning brief and summarise the open questions for the owner." required></textarea></div>
              <div class="form-actions"><button class="button primary" type="submit">Create delegated plan</button><span class="orchestration-meta">The plan is validated against the enabled agents before anything runs.</span></div>
            </form>` : notice('Only a business owner with ai.execute can start a delegated plan. You can still inspect the stored runs below.', 'warning')}
            <p class="section-note" style="margin-top:10px">A provider must be configured server-side. No plan, step or success is fabricated when it is unavailable.</p>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>Run history</h2><span class="panel-meta">durable, tenant scoped</span></div>
          <div class="panel-body">
            ${runs.length ? `<div class="orchestration-runs">${runs.map((run) => orchestrationRun(run, canManage)).join('')}</div>` : empty('No delegated runs yet', canManage ? 'Describe a goal above. The planner will create a real plan, and every step will be stored as a task with its own output.' : 'The owner has not started an orchestration yet.', 'orchestra')}
          </div>
        </section>
      </div>
      <div class="stack">
        ${panel('Execution boundary', 'real provider calls', `<div class="panel-body"><p class="section-note" style="margin:0">The planner can choose only enabled specialist keys. Dependency indexes must point backward, so cycles and forward references are rejected before execution. Each step is a persisted task; retryable provider failures get one retry. A sensitive step pauses the run for approval, and the verifier can veto a completed plan.</p></div>`)}
        ${panel('Free cloud runtime', ai.configured ? 'configured' : 'not configured', `<div class="panel-body">
          <div class="fact-list">
            <div class="fact-row"><span>Provider</span><strong>${esc(providerLabel(ai.provider))}</strong></div>
            <div class="fact-row"><span>Model</span><strong title="${esc(ai.model || '')}">${esc(short(ai.model || '—', 32))}</strong></div>
            <div class="fact-row"><span>Credential</span><strong>${esc(ai.credentialSource || 'absent')}</strong></div>
            <div class="fact-row"><span>Free tier</span><strong>${esc(ai.freeTier ? 'declared by provider' : 'not reported')}</strong></div>
          </div>
          <p class="section-note" style="margin-top:12px">Cloudflare Workers AI, Groq and Gemini run in the cloud. There is no local model, no Ollama dependency and no provider key in the browser. Free-tier limits are controlled by the provider and may change.</p>
        </div>`)}
      </div>
    </div>`;
}

async function startOrchestration(form) {
  const goal = form?.querySelector('[name="goal"]')?.value.trim() || '';
  if (goal.length < 10) { toast('Describe a goal of at least 10 characters.'); return; }
  const button = form.querySelector('button[type="submit"]');
  if (button) { button.disabled = true; button.textContent = 'Planning and executing…'; }
  try {
    const payload = await api('/api/business/orchestrations', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken },
      body: JSON.stringify({ goal })
    });
    const status = payload.run?.status;
    toast(status === 'completed' ? 'Orchestration completed and verified.' : status === 'needs_approval' ? 'Orchestration paused for approval.' : payload.run?.error || 'Orchestration finished with an error.');
    await loadWorkspace();
  } catch (error) {
    toast(error.message);
    if (button) { button.disabled = false; button.textContent = 'Create delegated plan'; }
  }
}

/* — Integrations — */
function integrationCard(item) {
  const meta = statusMeta(item.state);
  return `<article class="integration-card${item.featured ? ' featured' : ''}">
    <div class="integration-top">
      <span class="integration-mark${item.tone ? ` ${item.tone}` : ''}">${icon(item.logo)}</span>
      ${item.featured ? statePill(item.state, item.stateLabel) : ''}
    </div>
    <div><div class="integration-name">${esc(item.name)}</div><div class="integration-kind">${esc(item.kind)}</div></div>
    <p class="integration-copy">${esc(item.copy)}</p>
    <div class="integration-foot">
      <span class="state ${meta.tone}">${statusDot(item.state)}${esc(item.stateLabel || meta.label)}</span>
      ${item.route ? `<button class="text-link" type="button" data-route="${esc(item.route)}">${esc(item.routeLabel)} ${icon('arrow')}</button>` : `<span class="panel-meta">${esc(item.note || 'No integration API')}</span>`}
    </div>
  </article>`;
}

function integrationTone(status) {
  if (status === 'connected') return 'live';
  if (status === 'error') return 'attention';
  return 'paused';
}

function integrationLabel(status) {
  if (status === 'connected') return 'Connected';
  if (status === 'error') return 'Needs attention';
  return 'Not connected';
}

const APP_ICONS = {
  claude: '/os/logos/claude.png',
  google_calendar: '/os/logos/google-calendar.png',
  google_maps: '/os/logos/google-maps.png',
  google_gmail: '/os/logos/gmail.png',
  hubspot: '/os/logos/hubspot.png',
  whatsapp: '/os/logos/whatsapp.png',
  n8n: '/os/logos/n8n.png',
  resend: '/os/logos/resend.png',
};

function appTile({ id, name, kind, state, live = false, note = '' }) {
  return `<div class="app-tile" title="${esc(note || state)}">
    <img src="${APP_ICONS[id]}" alt="${esc(name)} logo" width="42" height="42">
    <div><div class="app-name">${esc(name)}</div><div class="app-kind">${esc(kind)}</div></div>
    <div class="app-state${live ? ' live' : ''}">${statusDot(live ? 'live' : 'idle')}${esc(state)}</div>
  </div>`;
}

function renderAppShelf(byProvider, n8n) {
  const appState = (provider) => {
    const row = byProvider.get(provider);
    return row?.status === 'connected'
      ? { state: 'Verbonden', live: true }
      : { state: row ? 'Aandacht nodig' : 'Niet gekoppeld', live: false };
  };
  const n8nConnected = n8n?.connection?.status === 'connected';
  return `<section class="section">
    <div class="section-head"><div><h2 class="section-title">Apps</h2><p class="section-note">De diensten waarmee Avenoris kan werken. De status komt uit de echte connection state.</p></div><span class="head-meta">${byProvider.size + (n8nConnected ? 1 : 0)} actief</span></div>
    <div class="app-grid">
      ${appTile({ id: 'claude', name: 'Claude', kind: 'AI-assistent', state: 'Model niet gekoppeld', note: 'Anthropic is nog niet als provider geconfigureerd.' })}
      ${appTile({ id: 'google_calendar', name: 'Google Calendar', kind: 'Agenda & afspraken', ...appState('google_calendar') })}
      ${appTile({ id: 'google_maps', name: 'Google Maps', kind: 'Locaties & routes', state: 'Binnenkort', note: 'Deze koppeling is nog niet beschikbaar.' })}
      ${appTile({ id: 'google_gmail', name: 'Gmail', kind: 'E-mail', ...appState('google_gmail') })}
      ${appTile({ id: 'hubspot', name: 'HubSpot', kind: 'CRM', ...appState('hubspot') })}
      ${appTile({ id: 'whatsapp', name: 'WhatsApp', kind: 'Klantberichten', ...appState('whatsapp') })}
      ${appTile({ id: 'n8n', name: 'n8n', kind: 'Automatisering', state: n8nConnected ? 'Verbonden' : 'Niet gekoppeld', live: n8nConnected })}
      ${appTile({ id: 'resend', name: 'Resend', kind: 'Transactionele e-mail', ...appState('resend') })}
    </div>
  </section>`;
}

function integrationCard(entry, connection) {
  const status = connection?.status || 'not_connected';
  const health = connection?.health || {};
  const fields = entry.fields || [];
  const formId = `integration-form-${entry.id}`;
  return `<article class="panel integration-card">
    <div class="integration-top">
      <span class="integration-mark">${APP_ICONS[entry.id] ? `<img src="${APP_ICONS[entry.id]}" alt="" width="22" height="22" loading="lazy">` : icon(entry.category === 'CRM' ? 'hubspot' : entry.category === 'Calendar' ? 'calendar' : entry.category === 'Email' ? 'gmail' : entry.category === 'Messaging' ? 'whatsapp' : 'webhook')}</span>
      <span class="state ${integrationTone(status)}">${statusDot(status === 'connected' ? 'live' : status === 'error' ? 'attention' : 'idle')}${esc(integrationLabel(status))}</span>
    </div>
    <div><div class="integration-name">${esc(entry.label)}</div><div class="integration-kind">${esc(entry.category)} · ${esc(entry.auth === 'oauth2' ? 'OAuth 2.0' : entry.auth === 'webhook' ? 'Signed webhook' : 'API credential')}</div></div>
    <p class="integration-copy">${esc(entry.setup)}</p>
    ${connection ? `<div class="fact-list">
      ${health.note ? `<div class="fact-row"><span>Health</span><strong>${esc(short(health.note, 60))}</strong></div>` : ''}
      <div class="fact-row"><span>Checked</span><strong>${connection.lastCheckedAt ? esc(timeFormat.format(new Date(connection.lastCheckedAt))) : 'never'}</strong></div>
      <div class="fact-row"><span>Credentials</span><strong>${connection.hasCredentials ? 'stored (encrypted)' : 'none'}</strong></div>
    </div>` : ''}
    ${entry.auth === 'oauth2'
      ? `<div class="form-actions">
          ${entry.oauthConfigured
            ? `<button class="button small primary" type="button" data-integration-oauth="${esc(entry.id)}">${connection ? 'Reconnect' : 'Connect'} ${esc(entry.label)}</button>`
            : `<span class="panel-meta">OAuth app missing: ${esc((entry.oauthMissing || []).join(', ') || 'not configured')}</span>`}
        </div>
        ${entry.oauthConfigured ? `<p class="section-note">Callback URL: <code>${esc(entry.callbackUrl)}</code></p>` : ''}`
      : `<form id="${formId}" data-integration-form="${esc(entry.id)}" class="stack" style="gap:10px;margin-top:10px">
          ${fields.map((field) => `<label class="field"><span>${esc(field.label)}</span><input name="${esc(field.key)}" type="${field.secret ? 'password' : 'text'}" autocomplete="off" ${field.required ? 'required' : ''} placeholder="${field.secret ? 'Stored encrypted' : ''}"></label>`).join('')}
          <div class="form-actions"><button class="button small primary" type="submit">Save and verify</button></div>
        </form>`}
    ${connection ? `<div class="form-actions" style="margin-top:10px">
      <button class="button small secondary" type="button" data-integration-health="${esc(entry.id)}">Check health</button>
      <button class="button small secondary" type="button" data-integration-disconnect="${esc(entry.id)}">Disconnect</button>
    </div>` : ''}
  </article>`;
}

function renderIntegrationsPage() {
  const envelope = state.data.integrations;
  const unavailable = envelope?.__unavailable;
  const catalog = envelope?.catalog || [];
  const connections = envelope?.connections || [];
  const byProvider = new Map(connections.map((row) => [row.provider, row]));
  const ai = state.data.ai?.ai || {};
  const chain = ai.chain || [];
  const n8n = state.data.n8n && !state.data.n8n.__unavailable ? state.data.n8n : null;
  const connected = connections.filter((row) => row.status === 'connected').length;
  const toolsEnvelope = state.data.tools && !state.data.tools.__unavailable ? state.data.tools : null;
  const toolCatalog = toolsEnvelope?.tools || [];
  const toolAgents = toolsEnvelope?.agents || [];
  const toolExecutions = (state.data.toolExecutions && !state.data.toolExecutions.__unavailable
    ? state.data.toolExecutions.executions
    : []) || [];

  $('#view').innerHTML = `
    ${pageHead('Workspace / Connections', 'Integrations', 'Real connection state, encrypted credentials and a health check per provider. Nothing is marked connected until the provider answers.', `<span class="head-meta">${connected} connected · ${connections.length} configured</span>`)}
    ${unavailable ? notice(`The integration API is unavailable (${envelope.code || envelope.status}). No connection state is inferred.`, 'bad') : ''}
    ${!envelope?.encryptionConfigured ? notice('INTEGRATION_ENCRYPTION_KEY is not configured on the server. Credentials cannot be stored until it is set.', 'warning', 'lock') : ''}
    ${renderAppShelf(byProvider, n8n)}
    <section class="section">
      <div class="section-head"><div><h2 class="section-title">AI provider chain</h2><p class="section-note">The primary provider is tried first. A retryable outage moves to the next configured provider.</p></div><span class="head-meta">${chain.filter((entry) => entry.ready).length} ready</span></div>
      <div class="fact-list">
        ${chain.length ? chain.map((entry) => `<div class="fact-row"><span>${esc(entry.label)}${entry.ready ? '' : ' · missing ' + esc((entry.missing || []).join(', '))}</span><strong>${entry.ready ? esc(short(entry.model || '—', 34)) : 'not ready'}</strong></div>`).join('') : '<div class="fact-row"><span>Provider chain</span><strong>No provider configured</strong></div>'}
        <div class="fact-row"><span>Automatic fallback</span><strong>${ai.fallbackActive ? 'active' : 'configured'}</strong></div>
      </div>
      <p class="section-note">Provider keys stay server-side. Add AI_PROVIDER, AI_FALLBACK_PROVIDERS and one free credential per provider.</p>
    </section>
    <section class="section">
      <div class="section-head"><div><h2 class="section-title">Provider connections</h2><p class="section-note">OAuth tokens and API keys are encrypted with the server key before storage.</p></div><span class="head-meta">${catalog.length} providers</span></div>
      <div class="integration-grid">${catalog.map((entry) => integrationCard(entry, byProvider.get(entry.id))).join('') || '<div class="small-empty">No provider catalog returned.</div>'}</div>
    </section>
    <section class="section">
      <div class="section-head"><div><h2 class="section-title">Tool execution</h2><p class="section-note">Read tools run immediately. A write tool is parked as pending approval and runs exactly once after an owner decision.</p></div><span class="head-meta">${toolCatalog.length} tools</span></div>
      <form id="tool-run-form" class="panel"><div class="panel-body stack" style="gap:12px">
        <div class="form-row">
          <label class="field grow"><span>Agent</span><select name="agentKey" required>${toolAgents.map((agent) => `<option value="${esc(agent.key)}">${esc(agent.name)}</option>`).join('')}</select></label>
          <label class="field grow"><span>Tool</span><select name="toolName" required>${toolCatalog.map((tool) => `<option value="${esc(tool.name)}">${esc(tool.label)} · ${esc(tool.risk)}</option>`).join('')}</select></label>
        </div>
        <label class="field"><span>Input (JSON)</span><textarea name="input" rows="3" placeholder='{"query": "refund policy"}'>{}</textarea></label>
        <div class="form-actions"><button class="button primary" type="submit">Run tool</button><span class="panel-meta">The server enforces agent permission, tenant scope and approval.</span></div>
      </div></form>
      <div class="table-wrap" style="margin-top:12px"><table><thead><tr><th>Tool</th><th>Agent</th><th>Status</th><th>Attempts</th><th>Created</th><th>Error</th></tr></thead><tbody>
        ${toolExecutions.map((row) => `<tr><td>${esc(row.tool)}</td><td>${esc(row.agentKey)}</td><td>${statusPill(row.status)}</td><td>${number(row.attempts)}</td><td>${esc(timeFormat.format(new Date(row.createdAt)))}</td><td>${esc(short(row.error || '—', 60))}</td></tr>`).join('') || '<tr><td colspan="6"><div class="small-empty">No tool executions yet.</div></td></tr>'}
      </tbody></table></div>
    </section>
    <section class="section">
      <div class="section-head"><div><h2 class="section-title">n8n</h2><p class="section-note">Workflow automation stays in n8n; Avenoris owns the tenant mapping, approval and execution record.</p></div><span class="head-meta">${n8n?.connection ? esc(n8n.connection.status) : 'not connected'}</span></div>
      <div class="panel"><div class="panel-body">
        <div class="fact-list">
          <div class="fact-row"><span>Connection</span><strong>${n8n?.connection ? esc(n8n.connection.baseUrl) : 'not configured'}</strong></div>
          <div class="fact-row"><span>Workflows mapped</span><strong>${number(n8n?.workflows?.length || 0)}</strong></div>
        </div>
        <div class="form-actions" style="margin-top:12px"><button class="button secondary" type="button" data-route="n8n">Open n8n workflows ${icon('arrow')}</button></div>
      </div></div>
    </section>`;
}

function statusPill(value) {
  const tones = {
    completed: 'live', connected: 'live', extracted: 'live', running: 'live',
    failed: 'failed', denied: 'failed', error: 'attention', needs_ocr: 'attention',
    pending_approval: 'attention', queued: 'idle', stored: 'idle'
  };
  const tone = tones[value] || 'idle';
  const dot = tone === 'live' ? 'running' : tone === 'failed' ? 'failed' : tone === 'attention' ? 'attention' : 'queued';
  return `<span class="state ${tone}">${statusDot(dot)}${esc(String(value || 'unknown').replaceAll('_', ' '))}</span>`;
}

function renderKnowledgePage() {
  const envelope = state.data.documents;
  const unavailable = envelope?.__unavailable;
  const documents = envelope?.documents || [];
  const stats = envelope?.stats || {};
  $('#view').innerHTML = `
    ${pageHead('Workspace / Business brain', 'Business brain', 'Documents are tenant-scoped, extracted server-side and searchable. Scanned PDFs are marked needs_ocr instead of pretending to be readable.', `<span class="head-meta">${number(stats.documents || 0)} documents</span>`)}
    ${unavailable ? notice(`The document API is unavailable (${envelope.code || envelope.status}).`, 'bad') : ''}
    <section class="section">
      <div class="section-head"><div><h2 class="section-title">Upload knowledge</h2><p class="section-note">Text, Markdown, CSV, JSON, HTML or a text-based PDF up to 5 MB. Files above 1.2 MB need object storage.</p></div><span class="head-meta">${number(stats.textChars || 0)} characters</span></div>
      <form id="document-form" class="panel"><div class="panel-body stack" style="gap:12px">
        <label class="field"><span>File</span><input id="document-file" name="file" type="file" accept=".txt,.md,.markdown,.csv,.json,.html,.htm,.xml,.pdf" required></label>
        <label class="field"><span>Name</span><input id="document-name" name="name" type="text" maxlength="160" placeholder="Refund policy"></label>
        <div class="form-actions"><button class="button primary" type="submit">Upload and extract</button><span class="panel-meta">${envelope?.objectStorage ? 'Object storage configured' : 'D1 storage (≤ 1.2 MB per file)'}</span></div>
      </div></form>
    </section>
    <section class="section">
      <div class="section-head"><div><h2 class="section-title">Search</h2><p class="section-note">Searches stored business memory and extracted document chunks.</p></div></div>
      <form id="knowledge-search-form" class="form-row"><label class="field grow"><span>Query</span><input name="query" type="search" maxlength="200" placeholder="refund policy"></label><button class="button secondary" type="submit">Search</button></form>
      <div id="knowledge-results" class="stack" style="gap:8px"></div>
    </section>
    <section class="section">
      <div class="section-head"><div><h2 class="section-title">Documents</h2><p class="section-note">${number(stats.bytes || 0)} bytes stored.</p></div></div>
      <div class="table-wrap"><table><thead><tr><th>Name</th><th>Status</th><th>Chars</th><th>Storage</th><th>Uploaded</th><th></th></tr></thead><tbody>
        ${documents.map((doc) => `<tr><td>${esc(doc.name)}</td><td>${statusPill(doc.status)}</td><td>${number(doc.textChars)}</td><td>${esc(doc.storage)}</td><td>${esc(timeFormat.format(new Date(doc.createdAt)))}</td><td><button class="text-link" type="button" data-document-delete="${esc(doc.id)}">Delete</button></td></tr>`).join('') || '<tr><td colspan="6"><div class="small-empty">No documents yet.</div></td></tr>'}
      </tbody></table></div>
    </section>`;
}

function renderMonitoringPage() {
  const envelope = state.data.monitoring;
  const unavailable = envelope?.__unavailable;
  const m = envelope?.monitoring || {};
  const attention = m.attention || {};
  const errors = (state.data.errors && !state.data.errors.__unavailable ? state.data.errors.errors : []) || [];
  const usage = m.usage || {};
  const cua = state.data.computerSessions && !state.data.computerSessions.__unavailable
    ? state.data.computerSessions
    : null;
  $('#view').innerHTML = `
    ${pageHead('Workspace / Operations', 'Monitoring', 'Counts come from stored rows: tasks, tool executions, jobs, errors and usage. Nothing is simulated.', `<span class="head-meta">${esc(m.generatedAt ? timeFormat.format(new Date(m.generatedAt)) : 'not synced')}</span>`)}
    ${unavailable ? notice(`Monitoring is unavailable (${envelope.code || envelope.status}).`, 'bad') : ''}
    <section class="section">${metrics([
      { label: 'Failed tasks', count: Number(attention.failedTasks || 0), note: 'stored task rows' },
      { label: 'Pending tools', count: Number(attention.pendingTools || 0), note: 'awaiting approval', signal: true },
      { label: 'Failed jobs', count: Number(attention.failedJobs || 0), note: 'durable jobs' },
      { label: 'Errors', count: Number(attention.errors || 0), note: 'stored error events' }
    ])}</section>
    <section class="section">
      <div class="section-head"><div><h2 class="section-title">Usage and cost</h2><p class="section-note">A cost is shown only when a per-token rate is configured for the provider.</p></div></div>
      <div class="fact-list">
        <div class="fact-row"><span>Usage rows</span><strong>${number(usage.rows || 0)}</strong></div>
        <div class="fact-row"><span>Tokens</span><strong>${number(usage.tokens || 0)}</strong></div>
        <div class="fact-row"><span>Cost recorded</span><strong>${usage.costMicros ? `$${(usage.costMicros / 1e6).toFixed(4)}` : 'unknown (no rate configured)'}</strong></div>
        <div class="fact-row"><span>Unpriced rows</span><strong>${number(usage.unpricedRows || 0)}</strong></div>
      </div>
    </section>
    <section class="section">
      <div class="section-head"><div><h2 class="section-title">Integrations</h2><p class="section-note">Verification state per connected provider.</p></div></div>
      <div class="fact-list">${(m.integrations || []).map((row) => `<div class="fact-row"><span>${esc(row.provider)}</span><strong>${esc(row.status)}${row.verified ? ' · verified' : ''}</strong></div>`).join('') || '<div class="fact-row"><span>Integrations</span><strong>none configured</strong></div>'}</div>
    </section>
    <section class="section">
      <div class="section-head"><div><h2 class="section-title">Computer use</h2><p class="section-note">Separate permission from ordinary agent tools. Every session is tenant-scoped and approval-gated for actions.</p></div><span class="head-meta">${cua?.configured ? 'bridge configured' : 'no bridge'}</span></div>
      ${cua?.configured ? '' : notice('No CUA bridge is configured. Computer-use requests fail closed; no session is simulated.', 'warning')}
      <div class="table-wrap"><table><thead><tr><th>Agent</th><th>Tool</th><th>Status</th><th>Target</th><th>Created</th><th>Error</th></tr></thead><tbody>
        ${(cua?.sessions || []).map((session) => `<tr><td>${esc(session.agent_key)}</td><td><code>${esc(session.tool)}</code></td><td>${statusPill(session.status)}</td><td>${esc(short(session.target || '—', 40))}</td><td>${esc(timeFormat.format(new Date(session.created_at)))}</td><td>${esc(short(session.error || '—', 60))}</td></tr>`).join('') || '<tr><td colspan="6"><div class="small-empty">No computer sessions recorded.</div></td></tr>'}
      </tbody></table></div>
    </section>
    <section class="section">
      <div class="section-head"><div><h2 class="section-title">Recent errors</h2><p class="section-note">Sanitized codes and messages, no prompts or credentials.</p></div></div>
      <div class="table-wrap"><table><thead><tr><th>Source</th><th>Code</th><th>Message</th><th>At</th></tr></thead><tbody>
        ${errors.map((row) => `<tr><td>${esc(row.source)}</td><td><code>${esc(row.code)}</code></td><td>${esc(short(row.message, 90))}</td><td>${esc(timeFormat.format(new Date(row.created_at)))}</td></tr>`).join('') || '<tr><td colspan="4"><div class="small-empty">No stored errors.</div></td></tr>'}
      </tbody></table></div>
    </section>`;
}

function renderN8nPage() {
  const envelope = state.data.n8n;
  const unavailable = envelope?.__unavailable;
  const connection = envelope?.connection || null;
  const workflows = envelope?.workflows || [];
  const executions = envelope?.executions || [];
  const templates = envelope?.templates || [];
  const diagnostics = state.data.n8nDiagnostics && !state.data.n8nDiagnostics.__unavailable
    ? state.data.n8nDiagnostics.diagnostics
    : null;
  $('#view').innerHTML = `
    ${pageHead('Connections / Automation', 'n8n workflows', 'n8n owns the automation graph. Avenoris stores the tenant mapping, triggers it durably and records every execution.', `<span class="head-meta">${esc(connection?.status || 'not connected')}</span>`)}
    ${unavailable ? notice(`The n8n API is unavailable (${envelope.code || envelope.status}).`, 'bad') : ''}
    <section class="section">
      <div class="section-head"><div><h2 class="section-title">Connection</h2><p class="section-note">API key and webhook secret are encrypted before storage. A new signing secret is shown once; stored values are never returned again.</p></div></div>
      <form id="n8n-connection-form" class="panel">      ${state.lastN8nSecret ? notice(`Webhook signing secret (shown once): ${state.lastN8nSecret}`, 'warning', 'lock') : ''}
      <div class="panel-body stack" style="gap:12px">
        <label class="field"><span>n8n base URL</span><input name="baseUrl" type="url" required placeholder="https://n8n.example.com" value="${esc(connection?.baseUrl || '')}"></label>
        <label class="field"><span>API key</span><input name="apiKey" type="password" autocomplete="off" placeholder="${connection?.hasApiKey ? 'Stored — leave empty to keep' : 'n8n API key'}"></label>
        <label class="field"><span>Webhook signing secret (optional)</span><input name="webhookSecret" type="password" autocomplete="off" placeholder="Generated when empty"></label>
        <div class="form-actions"><button class="button primary" type="submit">${connection ? 'Update connection' : 'Connect n8n'}</button>
        ${connection ? `<button class="button secondary" type="button" data-n8n-test>Test connection</button><button class="button secondary" type="button" data-n8n-disconnect>Disconnect</button>` : ''}</div>
      </div></form>
      ${connection ? `<div class="fact-list" style="margin-top:12px">
        <div class="fact-row"><span>Health</span><strong>${esc(connection.health?.note || 'not checked')}</strong></div>
        <div class="fact-row"><span>Webhook receiver</span><strong><code>${esc(connection.webhookUrl)}</code></strong></div>
        <div class="fact-row"><span>Last checked</span><strong>${connection.lastCheckedAt ? esc(timeFormat.format(new Date(connection.lastCheckedAt))) : 'never'}</strong></div>
      </div>` : ''}
    </section>
    <section class="section">
      <div class="section-head"><div><h2 class="section-title">Execution contract</h2><p class="section-note">What the server will actually do. A saved connection is not a live connection until n8n answers a health check.</p></div><span class="head-meta">${diagnostics?.live ? 'live' : diagnostics?.webhookReady ? 'webhook ready' : 'not ready'}</span></div>
      ${diagnostics ? `<div class="panel"><div class="panel-body"><div class="fact-list">
        <div class="fact-row"><span>Mode</span><strong>signed webhook</strong></div>
        <div class="fact-row"><span>API-run mode</span><strong>unavailable by design</strong></div>
        <div class="fact-row"><span>Signature</span><strong><code>${esc(diagnostics.signing?.header || 'x-avenoris-signature')}</code></strong></div>
        <div class="fact-row"><span>Replay window</span><strong>${number(diagnostics.signing?.replayWindowSeconds || 0)} seconds</strong></div>
        <div class="fact-row"><span>Duplicate callbacks</span><strong>${diagnostics.signing?.duplicateProtection ? 'deduplicated' : 'not recorded'}</strong></div>
        <div class="fact-row"><span>Templates mapped</span><strong>${number((diagnostics.templates || []).filter((template) => template.mapped).length)} / ${number((diagnostics.templates || []).length)}</strong></div>
        <div class="fact-row"><span>Queued triggers</span><strong>${number(diagnostics.jobCounts?.queued || 0)}</strong></div>
        <div class="fact-row"><span>Failed triggers</span><strong>${number(diagnostics.jobCounts?.failed || 0)}</strong></div>
      </div>
      <p class="section-note" style="margin-top:12px">Each unversioned template imports with its Webhook, normalise, action and response nodes. The Webhook requires Header Auth: create an n8n credential with header <code>x-avenoris-token</code> and the webhook signing secret as its value, then select it on the node. n8n must hold the provider credential. A timeout is not retried automatically because n8n may already have acted; Avenoris still verifies the callback signature and records one execution even when n8n retries delivery.</p>
      ${(diagnostics.templates || []).some((template) => !template.mapped) ? notice('Some templates are not registered in this workspace yet. Registering maps the workflow to this tenant only.', 'warning') : ''}
      ${diagnostics.live ? '' : notice('No live n8n API check has passed. Triggers may still be queued and will show their real failure until n8n answers.', 'warning')}
      </div></div>` : notice('n8n diagnostics are unavailable for this session.', 'warning')}
    </section>
    <section class="section">
      <div class="section-head"><div><h2 class="section-title">Register a workflow</h2><p class="section-note">Start from a prepared template. The n8n workflow itself is imported in n8n.</p></div><span class="head-meta">${templates.length} templates</span></div>
      <form id="n8n-workflow-form" class="panel"><div class="panel-body stack" style="gap:12px">
        <div class="form-row">
          <label class="field grow"><span>Name</span><input name="name" type="text" required maxlength="120" placeholder="Email automation"></label>
          <label class="field grow"><span>Template</span><select name="templateKey" required>${templates.map((template) => `<option value="${esc(template.key)}">${esc(template.name)}</option>`).join('')}</select></label>
        </div>
        <div class="form-row">
          <label class="field grow"><span>Webhook path</span><input name="webhookPath" type="text" required placeholder="avenoris-email"></label>
        </div>
        <p class="panel-meta">Register the template in n8n with a Webhook trigger. Avenoris signs every trigger; API-run mode is not offered because it needs a recent n8n release, a destination node and the workflow:execute scope.</p>
        <div class="form-actions"><button class="button primary" type="submit">Register workflow</button><button class="button secondary" type="button" data-n8n-remote>List remote workflows</button></div>
        <div id="n8n-remote-list" class="stack" style="gap:6px"></div>
      </div></form>
      <div class="table-wrap" style="margin-top:12px"><table><thead><tr><th>Workflow</th><th>Mode</th><th>Mapping</th><th>Active</th><th></th></tr></thead><tbody>
        ${workflows.map((workflow) => `<tr><td>${esc(workflow.name)}</td><td>${esc(workflow.mode)}</td><td>${esc(workflow.webhookPath || workflow.remoteId || '—')}</td><td>${workflow.active ? 'yes' : 'no'}</td><td><button class="text-link" type="button" data-n8n-run="${esc(workflow.id)}">Run</button> · <button class="text-link" type="button" data-n8n-delete="${esc(workflow.id)}">Delete</button></td></tr>`).join('') || '<tr><td colspan="5"><div class="small-empty">No workflows registered.</div></td></tr>'}
      </tbody></table></div>
    </section>
    <section class="section">
      <div class="section-head"><div><h2 class="section-title">Executions</h2><p class="section-note">Queued, completed or failed against the configured n8n instance.</p></div><span class="head-meta">${executions.length} recent</span></div>
      <div class="table-wrap"><table><thead><tr><th>Status</th><th>Trigger</th><th>Attempts</th><th>Remote id</th><th>Started</th><th>Error</th></tr></thead><tbody>
        ${executions.map((execution) => `<tr><td>${statusPill(execution.status)}</td><td>${esc(execution.trigger)}</td><td>${number(execution.attempts)}</td><td>${esc(short(execution.remoteExecutionId || '—', 22))}</td><td>${esc(timeFormat.format(new Date(execution.createdAt)))}</td><td>${esc(short(execution.error || '—', 60))}</td></tr>`).join('') || '<tr><td colspan="6"><div class="small-empty">No executions yet.</div></td></tr>'}
      </tbody></table></div>
    </section>`;
}

/* — AI engine — */
function renderAiEnginePage() {
  const ai = state.data.ai?.ai || {};
  const health = healthStatus();
  const configured = Boolean(ai.configured);
  const usageRows = state.data.usage && !state.data.usage.__unavailable ? state.data.usage.usage || [] : [];
  const failures = usageRows.filter((row) => row.status === 'failed').length;
  const dbLabel = health.available ? (health.database || 'not reported') : 'not reported';
  $('#view').innerHTML = `
    ${pageHead('Workspace / Connections', 'AI engine', 'Server-side provider and execution state. Credentials never enter the browser and the model cannot be changed from this surface.', statePill(configured ? 'configured' : 'available', configured ? 'Configured' : 'Not connected'))}
    <div class="grid-main">
      <div class="stack">
        <section class="panel">
          <div class="panel-head"><h2>Configured engine</h2><span class="panel-meta">session scoped</span></div>
          <div class="panel-body">
            <div class="agent-identity" style="gap:11px">
              <span class="glyph" style="width:38px;height:38px;border-radius:9px">${icon('cloud')}</span>
              <span class="agent-copy"><span class="agent-name" style="font-size:15px">${esc(providerLabel(ai.provider))}</span><span class="agent-role">${esc(ai.model || 'No model reported')}</span></span>
              <span style="margin-left:auto">${statePill(configured ? 'configured' : 'available')}</span>
            </div>
            <div class="fact-list" style="margin-top:16px">
              <div class="fact-row"><span>Provider</span><strong>${esc(ai.provider || 'not configured')}</strong></div>
              <div class="fact-row"><span>Model</span><strong class="wrap" title="${esc(ai.model || '')}">${esc(ai.model || '—')}</strong></div>
              <div class="fact-row"><span>Model allowlisted</span><strong>${ai.modelAllowed ? 'yes' : 'no'}</strong></div>
              <div class="fact-row"><span>Provider credentials</span><strong>${ai.providerConfigured ? 'present server-side' : 'absent'}</strong></div>
              <div class="fact-row"><span>Execution mode</span><strong>${esc(ai.executionMode || 'disabled')}</strong></div>
              <div class="fact-row"><span>Database</span><strong>${esc(dbLabel)}</strong></div>
            </div>
            <div style="margin-top:12px">${notice(ai.reason || (configured ? 'Provider and model are configured. Execution still requires a session, CSRF and the ai.execute permission.' : 'The provider is not configured on this Worker.'), configured ? '' : 'warning')}</div>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>Engine path</h2><span class="panel-meta">request lifecycle</span></div>
          <div class="panel-body">
            <div class="chain">
              <div class="chain-node"><strong>${statusDot('live')}Browser session</strong><span>tenant cookie · CSRF</span></div>
              <div class="chain-arrow">${icon('arrow')}</div>
              <div class="chain-node"><strong>${statusDot('live')}Avenoris Worker</strong><span>policy · approval gate</span></div>
              <div class="chain-arrow">${icon('arrow')}</div>
              <div class="chain-node"><strong>${statusDot(configured ? 'live' : 'paused')}${esc(providerLabel(ai.provider))}</strong><span>${configured ? 'configured' : 'not configured'}</span></div>
            </div>
            <p class="chart-caption">The browser never calls the provider directly. Prompts, provider credentials and system prompts stay on the Worker.</p>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>Diagnostics</h2><span class="panel-meta">${usageRows.length} usage rows</span></div>
          <div class="panel-body">
            <div class="fact-list">
              <div class="fact-row"><span>Runtime reason</span><strong class="wrap">${esc(ai.reason || 'not reported')}</strong></div>
              <div class="fact-row"><span>Provider requests</span><strong>${number(state.data.overview?.usage?.requests || 0)}</strong></div>
              <div class="fact-row"><span>Failed attempts in window</span><strong>${number(failures)}</strong></div>
              <div class="fact-row"><span>Average latency</span><strong>${number(state.data.overview?.usage?.avgLatencyMs || 0)} ms</strong></div>
            </div>
            <button class="button secondary" style="margin-top:12px" type="button" data-route="usage">Open usage ${icon('arrow', 'arrow')}</button>
          </div>
        </section>
      </div>

      <div class="stack">
        <section class="runtime-card">
          <span class="runtime-mark">${icon('cloud')}</span>
          <h2>${esc(providerLabel(ai.provider))}</h2>
          <p class="runtime-sub">${ai.freeTier ? 'Free cloud tier' : 'Cloud AI engine'}</p>
          ${statePill(configured ? 'configured' : 'available', configured ? 'Configured' : 'Not connected')}
          <p class="runtime-copy">${esc(ai.freeTier || 'The provider runs in the cloud. No local model and no browser credential are used.')}</p>
          <div class="fact-list" style="margin-top:10px">
            <div class="fact-row"><span>Credential source</span><strong>${esc(ai.credentialSource || 'absent')}</strong></div>
            <div class="fact-row"><span>Model selection</span><strong>not exposed</strong></div>
            <div class="fact-row"><span>Local model</span><strong>disabled</strong></div>
          </div>
        </section>
        ${panel('Usage snapshot', 'current totals', `<div class="panel-body">
          <div class="fact-list">
            <div class="fact-row"><span>Provider requests</span><strong>${number(state.data.overview?.usage?.requests || 0)}</strong></div>
            <div class="fact-row"><span>Input tokens</span><strong>${number(state.data.overview?.usage?.inputTokens || 0)}</strong></div>
            <div class="fact-row"><span>Output tokens</span><strong>${number(state.data.overview?.usage?.outputTokens || 0)}</strong></div>
          </div>
        </div>`)}
        ${panel('Boundary', 'server owned', `<div class="panel-body"><p class="section-note">Provider keys, the model allowlist and disabled agents live on the Worker. There is no endpoint to read or change secrets, switch provider or set a per-agent model.</p></div>`)}
      </div>
    </div>`;
}

/* — Activity — */
function renderActivityPage() {
  const events = state.data.activity?.activity || [];
  const kinds = ['approval', 'completed', 'error', 'system'];
  $('#view').innerHTML = `
    ${pageHead('Workspace / Insight', 'Activity', 'Business-wide events stored by the backend, newest first. The feed carries no per-agent attribution.', `<span class="head-meta">${plural(events.length, 'event')}</span>`)}
    <div class="toolbar"><div class="field"><label for="activity-kind">Event kind</label><select id="activity-kind">
      <option value="all">All kinds</option>
      ${kinds.map((kind) => `<option value="${kind}"${state.activityKind === kind ? ' selected' : ''}>${esc(statusMeta(kind).label)}</option>`).join('')}
    </select></div><span class="spacer"></span><span class="toolbar-count" id="activity-count">${plural(events.length, 'event')}</span></div>
    <section class="panel"><div class="panel-body">
      ${events.length ? `<div class="timeline">${events.map((event) => `<div class="timeline-item ${['approval', 'completed', 'error'].includes(event.kind) ? event.kind : ''}" data-kind="${esc(event.kind)}">
        <span class="timeline-title">${esc(event.detail)}</span>
        <span class="timeline-meta">${esc(event.kind || 'system')} · ${esc(date(event.created_at))}</span>
      </div>`).join('')}</div>` : empty('No activity recorded', 'No business events are stored yet.', 'activity')}
    </div></section>`;
  applyActivityFilter();
}

function applyActivityFilter() {
  const kind = $('#activity-kind')?.value || 'all';
  state.activityKind = kind;
  let visible = 0;
  $$('[data-kind].timeline-item').forEach((item) => {
    const matches = kind === 'all' || item.dataset.kind === kind;
    item.hidden = !matches;
    if (matches) visible += 1;
  });
  const count = $('#activity-count');
  if (count) count.textContent = plural(visible, 'event');
}

/* — Usage — */
function renderUsagePage() {
  const { overview, usage } = state.data;
  const available = usage && !usage.__unavailable;
  const rows = available ? usage.usage || [] : [];
  const limitEnvelope = state.data.usageLimits && !state.data.usageLimits.__unavailable
    ? state.data.usageLimits
    : null;
  const limitChecks = limitEnvelope?.checks || [];
  const limitWarnings = limitEnvelope?.warnings || [];
  const limitRow = (check, label, format = number) => {
    const limit = check.limit === null || check.limit === undefined
      ? 'No cap set'
      : `${format(check.used)} / ${format(check.limit)}`;
    return `<div class="fact-row"><span>${label}</span><strong>${limit}</strong></div>`;
  };
  const agentTotals = new Map();
  rows.forEach((row) => {
    const key = row.agent_id || 'unassigned';
    agentTotals.set(key, (agentTotals.get(key) || 0) + Number(row.total_tokens || 0));
  });
  const totals = [...agentTotals.entries()].sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...totals.map(([, value]) => value));
  const latencyRows = rows.filter((row) => Number(row.latency_ms) > 0);
  const avgRowLatency = latencyRows.length ? Math.round(latencyRows.reduce((sum, row) => sum + Number(row.latency_ms), 0) / latencyRows.length) : 0;
  const failures = rows.filter((row) => row.status === 'failed').length;

  $('#view').innerHTML = `
    ${pageHead('Workspace / Insight', 'Usage and costs', 'Provider usage recorded by the backend. Token counts are provider-reported. A cost figure appears only when the server has a configured price for the provider that answered.', `<span class="head-meta">${rows.length} usage rows</span>`)}
    ${metrics([
      { label: 'Provider requests', count: overview.usage?.requests || 0, note: 'stored aggregate' },
      { label: 'Input tokens', count: overview.usage?.inputTokens || 0, note: 'reported by provider' },
      { label: 'Output tokens', count: overview.usage?.outputTokens || 0, note: 'reported by provider' },
      { label: 'Average latency', count: overview.usage?.avgLatencyMs || 0, suffix: 'ms', note: 'provider attempts' }
    ])}
    <div class="grid-main">
      <div class="stack">
        ${panel('Tokens by specialist', 'newest 50 rows', `<div class="panel-body">
          ${available && totals.length && totals.some(([, value]) => value > 0) ? `<div class="bar-list">${totals.map(([agentId, value]) => {
            const agent = state.data.botCity?.agents?.find((item) => item.id === agentId);
            return `<div class="bar-row">
              <span class="bar-label">${agent ? agentGlyph(agent, 'small') : `<span class="glyph small">${icon('agents')}</span>`}<span>${esc(agent?.name || 'Unassigned')}</span></span>
              <span class="bar-track"><span class="bar-fill" style="--p:${(value / max).toFixed(3)}"></span></span>
              <span class="bar-value">${number(value)}</span>
            </div>`;
          }).join('')}</div><p class="chart-caption">Sum of stored total tokens in the newest 50 usage rows. The leading specialist carries the accent; all others are neutral.</p>` : `<div class="empty"><span class="empty-icon">${icon('analytics')}</span><strong>${available ? 'No token counts recorded' : 'Usage unavailable'}</strong><p>${esc(available ? 'No provider attempt has returned token metadata for this business.' : usage?.message || 'The usage endpoint is not available to this session.')}</p></div>`}
        </div>`)}
        <section class="panel">
          <div class="panel-head"><h2>Usage rows</h2><span class="panel-meta">${available ? 'newest 50' : 'permission limited'}</span></div>
          ${available ? (rows.length ? `<div class="table-wrap"><table class="data">
            <thead><tr><th>Time</th><th>Specialist</th><th>Model</th><th class="num">Input</th><th class="num">Output</th><th class="num">Total</th><th class="num">Latency</th><th>Status</th></tr></thead>
            <tbody>${rows.map((row) => `<tr>
              <td class="num">${esc(date(row.created_at))}</td>
              <td>${esc(agentById(row.agent_id)?.name || short(row.agent_id, 12))}</td>
              <td title="${esc(row.model || '')}">${esc(short(row.model || '—', 27))}</td>
              <td class="num">${number(row.input_tokens)}</td>
              <td class="num">${number(row.output_tokens)}</td>
              <td class="num">${number(row.total_tokens)}</td>
              <td class="num">${number(row.latency_ms)} ms</td>
              <td><span class="status-line">${statusDot(row.status === 'failed' ? 'failed' : 'completed')}${esc(row.status)}</span></td>
            </tr>`).join('')}</tbody>
          </table></div>` : empty('No usage rows', 'No provider attempt has been recorded for this business.', 'usage')) : empty('Usage unavailable', usage?.message || 'The usage endpoint is not available to this session.', 'usage')}
        </section>
      </div>
      <div class="stack">
        ${panel('Monthly limits', limitEnvelope?.limits?.updatedAt ? 'set by Avenoris' : 'no cap set', `<div class="panel-body">
          ${limitWarnings.length ? notice(`${limitWarnings.some((warning) => warning.limitReached) ? 'A monthly limit has been reached.' : 'A monthly limit is close.'} Provider work is refused by the server when a hard limit is reached.`, limitWarnings.some((warning) => warning.limitReached) ? 'bad' : 'warning') : ''}
          ${limitEnvelope ? `<div class="fact-list">
            ${limitRow(limitChecks.find((check) => check.dimension === 'tokens') || { used: 0, limit: null }, 'Tokens this month')}
            ${limitRow(limitChecks.find((check) => check.dimension === 'executions') || { used: 0, limit: null }, 'Executions this month')}
            ${limitRow(limitChecks.find((check) => check.dimension === 'cost') || { used: 0, limit: null }, 'Cost this month', (value) => `$${(Number(value) / 1e6).toFixed(4)}`)}
            <div class="fact-row"><span>Warning threshold</span><strong>${number(limitEnvelope.limits.warningPercent)}%</strong></div>
          </div>
          <p class="section-note" style="margin-top:12px">${limitEnvelope.costEstimated ? 'At least one usage row has no configured price, so its cost is excluded from the limit. ' : ''}Only the platform owner can change these limits, and every change is audited.</p>` : `<p class="section-note" style="margin:0">${esc(limitEnvelope?.message || 'Monthly limits are unavailable for this session.')}</p>`}
        </div>`)}
        ${panel('Cost', 'recorded, never estimated', `<div class="panel-body">
          <div class="metric-value" style="font-size:26px">${limitEnvelope?.usage?.costMicros ? `$${(limitEnvelope.usage.costMicros / 1e6).toFixed(4)}` : 'No priced usage'}</div>
          <p class="section-note" style="margin-top:8px">Cost is recorded only where a provider price is configured server-side. Unpriced requests stay unpriced instead of being assigned a guessed rate.</p>
          <div class="fact-list" style="margin-top:12px">
            <div class="fact-row"><span>Priced rows</span><strong>${number(Math.max(0, (limitEnvelope?.usage?.executions || 0) - (limitEnvelope?.usage?.unpricedRows || 0)))}</strong></div>
            <div class="fact-row"><span>Unpriced rows</span><strong>${number(limitEnvelope?.usage?.unpricedRows || 0)}</strong></div>
            <div class="fact-row"><span>Basis</span><strong>server configuration</strong></div>
          </div>
        </div>`)}
        ${panel('Performance', 'newest 50', `<div class="panel-body">
          <div class="fact-list">
            <div class="fact-row"><span>Average latency</span><strong>${number(overview.usage?.avgLatencyMs || 0)} ms</strong></div>
            <div class="fact-row"><span>Row average</span><strong>${number(avgRowLatency)} ms</strong></div>
            <div class="fact-row"><span>Failed attempts</span><strong>${number(failures)}</strong></div>
            <div class="fact-row"><span>Rows with latency</span><strong>${number(latencyRows.length)}</strong></div>
          </div>
        </div>`)}
      </div>
    </div>`;
}

/* — Analytics — */
function renderAnalyticsPage() {
  const { overview, botCity, tasks, usage } = state.data;
  const counts = overview.counts || {};
  const taskRows = tasks?.tasks || [];
  const agents = botCity?.agents || [];
  const statusCounts = { completed: 0, active: 0, approval: 0, failed: 0 };
  taskRows.forEach((task) => {
    if (task.status === 'completed') statusCounts.completed += 1;
    else if (['queued', 'running'].includes(task.status)) statusCounts.active += 1;
    else if (task.status === 'needs_approval') statusCounts.approval += 1;
    else if (task.status === 'failed') statusCounts.failed += 1;
  });
  const totalTasks = Object.values(statusCounts).reduce((sum, value) => sum + value, 0);
  const maxWorkload = Math.max(1, ...agents.map((agent) => Number(agent.taskCountInWindow || 0)));
  const ai = state.data.ai?.ai || {};
  const usageRows = usage && !usage.__unavailable ? usage.usage || [] : [];

  $('#view').innerHTML = `
    ${pageHead('Workspace / Insight', 'Analytics', 'Current totals and distributions from stored workspace records. The backend exposes no historical time series, so no trend is drawn.', `<span class="head-meta">current snapshot</span>`)}
    ${metrics([
      { label: 'Tasks recorded', count: counts.tasks || 0, note: `${number(counts.tasksFailed || 0)} failed` },
      { label: 'Approval queue', count: counts.tasksApproval || 0, note: counts.tasksApproval ? 'decision needed' : 'clear', signal: Number(counts.tasksApproval) > 0 },
      { label: 'Provider requests', count: overview.usage?.requests || 0, note: `${usageRows.length} usage rows` },
      { label: 'Tokens recorded', count: overview.usage?.totalTokens || 0, note: ai.configured ? 'runtime ready' : 'runtime disabled' }
    ])}
    <div class="grid-main">
      <div class="stack">
        ${panel('Task distribution', 'newest 30 tasks', `<div class="panel-body">
          ${totalTasks ? `<div class="stack-bar" aria-hidden="true">
            ${statusCounts.completed ? `<span class="stack-seg live" style="flex-basis:${(statusCounts.completed / totalTasks) * 100}%"></span>` : ''}
            ${statusCounts.active ? `<span class="stack-seg active" style="flex-basis:${(statusCounts.active / totalTasks) * 100}%"></span>` : ''}
            ${statusCounts.approval ? `<span class="stack-seg attention" style="flex-basis:${(statusCounts.approval / totalTasks) * 100}%"></span>` : ''}
            ${statusCounts.failed ? `<span class="stack-seg failed" style="flex-basis:${(statusCounts.failed / totalTasks) * 100}%"></span>` : ''}
          </div>
          <div class="legend-row">
            <span><span class="legend-swatch live"></span>Completed ${statusCounts.completed}</span>
            <span><span class="legend-swatch active"></span>Open ${statusCounts.active}</span>
            <span><span class="legend-swatch attention"></span>Needs approval ${statusCounts.approval}</span>
            <span><span class="legend-swatch failed"></span>Failed ${statusCounts.failed}</span>
          </div>` : empty('No task distribution', 'No task rows are stored for this workspace yet.', 'analytics')}
          <p class="chart-caption">Distribution of the newest 30 task records returned by the API. This is not an all-time history.</p>
        </div>`)}
        ${panel('Agent workload', '100-task window', `<div class="panel-body">
          ${agents.length ? `<div class="bar-list">${agents.map((agent) => `<div class="bar-row">
            <span class="bar-label">${agentGlyph(agent, 'small')}<span>${esc(agent.name)}</span></span>
            <span class="bar-track"><span class="bar-fill" style="--p:${(Number(agent.taskCountInWindow || 0) / maxWorkload).toFixed(3)}"></span></span>
            <span class="bar-value">${number(agent.taskCountInWindow || 0)}</span>
          </div>`).join('')}</div>` : empty('No agent registry', 'The tenant has no stored agent rows.', 'agents')}
          <p class="chart-caption">Stored tasks per specialist in the projection window. Failures count provider errors; rejected approvals are separate.</p>
        </div>`)}
      </div>
      <div class="stack">
        ${panel('Runtime', ai.configured ? 'configured' : 'not connected', `<div class="panel-body"><div class="fact-list">
          <div class="fact-row"><span>Provider</span><strong>${esc(providerLabel(ai.provider))}</strong></div>
          <div class="fact-row"><span>Model</span><strong title="${esc(ai.model || '')}">${esc(short(ai.model || '—', 24))}</strong></div>
          <div class="fact-row"><span>Execution</span><strong>${esc(ai.executionMode || 'disabled')}</strong></div>
          <div class="fact-row"><span>Average latency</span><strong>${number(overview.usage?.avgLatencyMs || 0)} ms</strong></div>
        </div></div>`)}
        ${panel('Series', 'not exposed', `<div class="panel-body"><p class="detail-copy" style="margin-top:0">A dated trend needs a time-series endpoint and a defined measurement window. The current API returns aggregate counts and the newest rows, so this screen does not draw a line.</p><div class="fact-list" style="margin-top:12px"><div class="fact-row"><span>Task history</span><strong>newest 30</strong></div><div class="fact-row"><span>Usage history</span><strong>newest 50</strong></div><div class="fact-row"><span>Time series</span><strong>unavailable</strong></div></div></div>`)}
      </div>
    </div>`;
}

/* — Team — */
function renderTeamPage() {
  const { team } = state.data;
  const owner = can('team.manage');
  const unavailable = !team || team.__unavailable;
  const members = unavailable ? [] : team.members || [];
  $('#view').innerHTML = `
    ${pageHead('Workspace / People', 'Team', 'People with access to this tenant. Roles and permissions are resolved by the backend session, never by the interface.', `<span class="head-meta">${unavailable ? 'restricted' : `${members.length} member${members.length === 1 ? '' : 's'}`}</span>`)}
    ${owner ? `<section class="panel" style="margin-bottom:16px"><div class="panel-head"><h2>Add an existing account</h2><span class="panel-meta">owner only</span></div><div class="panel-body">
      <form id="team-form" class="settings-form">
        <div class="form-row">
          <div class="field"><label for="team-email">Account email</label><input id="team-email" type="email" autocomplete="email" placeholder="member@company.com" required></div>
          <div class="field" style="align-self:end"><button class="button primary" type="submit">Add member</button></div>
        </div>
        <p class="section-note">The account must already exist. The backend has no invitation or consent flow.</p>
      </form>
    </div></section>` : ''}
    <section class="panel"><div class="panel-head"><h2>Members</h2><span class="panel-meta">tenant scoped</span></div>
      ${unavailable ? `<div class="panel-body">${notice(team?.message || 'Team administration is owner-only.', 'warning')}</div>` : members.length ? `<div class="table-wrap"><table class="data">
        <thead><tr><th>Person</th><th>Email</th><th>Role</th><th>Status</th><th class="num">Joined</th></tr></thead>
        <tbody>${members.map((member) => `<tr>
          <td class="primary"><span class="agent-identity"><span class="avatar">${esc(initials(member.display_name))}</span><span class="agent-copy"><span class="agent-name">${esc(member.display_name)}</span></span></span></td>
          <td>${esc(member.email)}</td>
          <td>${statePill(member.role === 'owner' ? 'active' : 'idle', member.role)}</td>
          <td>${esc(member.status)}</td>
          <td class="num">${esc(date(member.created_at))}</td>
        </tr>`).join('')}</tbody>
      </table></div>` : empty('No members', 'No team membership rows are available.', 'team')}
    </section>`;
}

/* — Settings — */
function renderSettingsPage() {
  if (isPlatformOwner()) return renderAgencySettingsPage();
  return renderWorkspaceSettingsPage();
}

function renderWorkspaceSettingsPage() {
  const { overview } = state.data;
  const business = overview.business;
  const profile = business.profile || {};
  const editable = can('settings.manage');
  $('#view').innerHTML = `
    ${pageHead('Workspace / Administration', 'Settings', 'The tenant profile used by the business APIs. Changes are written through PATCH /api/business/settings.', statePill(editable ? 'active' : 'paused', editable ? 'Editable' : 'Read only'))}
    <div class="grid-main">
      <section class="panel">
        <div class="panel-head"><h2>Business profile</h2><span class="panel-meta">server persisted</span></div>
        <div class="panel-body">
          ${editable ? `<form id="settings-form" class="settings-form">
            <div class="form-row">
              <div class="field"><label for="settings-name">Business name</label><input id="settings-name" value="${esc(business.name)}" required></div>
              <div class="field"><label for="settings-industry">Industry</label><select id="settings-industry">${INDUSTRIES.map((industry) => `<option${industry === business.industry ? ' selected' : ''}>${esc(industry)}</option>`).join('')}</select></div>
            </div>
            <div class="form-row">
              <div class="field"><label for="settings-city">City</label><input id="settings-city" value="${esc(profile.city || '')}" placeholder="Not set"></div>
              <div class="field"><label for="settings-size">Team size</label><input id="settings-size" value="${esc(profile.teamSize || '')}" placeholder="Not set"></div>
            </div>
            <div class="field"><label for="settings-website">Website</label><input id="settings-website" type="url" value="${esc(profile.website || '')}" placeholder="https://"></div>
            <div class="form-actions"><button class="button primary" type="submit">Save settings</button><span class="muted" style="font-family:var(--mono);font-size:10px">CSRF protected</span></div>
          </form>` : `${notice('Your role can read this workspace but not change its settings.', 'warning')}
          <div class="fact-list" style="margin-top:12px">
            <div class="fact-row"><span>Name</span><strong>${esc(business.name)}</strong></div>
            <div class="fact-row"><span>Industry</span><strong>${esc(business.industry)}</strong></div>
            <div class="fact-row"><span>Slug</span><strong>${esc(business.slug)}</strong></div>
          </div>`}
        </div>
      </section>
      <div class="stack">
        ${panel('Identity', 'read-only', `<div class="panel-body"><div class="fact-list">
          <div class="fact-row"><span>Business ID</span><strong class="wrap">${esc(business.id)}</strong></div>
          <div class="fact-row"><span>Status</span><strong>${esc(business.status)}</strong></div>
          <div class="fact-row"><span>Your role</span><strong>${esc(overview.membership?.role || 'member')}</strong></div>
          <div class="fact-row"><span>Created</span><strong>${esc(date(business.createdAt))}</strong></div>
        </div></div>`)}
        ${panel('Session', 'browser', `<div class="panel-body"><p class="section-note">The session cookie is HttpOnly, host-only and SameSite=Lax. The CSRF token stays in memory and every mutation checks the exact origin.</p><div class="fact-list" style="margin-top:12px"><div class="fact-row"><span>Tenant source</span><strong>server session</strong></div><div class="fact-row"><span>Client tenant id</span><strong>not accepted</strong></div></div></div>`)}
      </div>
    </div>`;
}

/* — Shared memory — */
const MEMORY_KIND_LABELS = {
  fact: 'Fact',
  preference: 'Preference',
  process: 'Process',
  client: 'Client'
};

function memoryCard(entry, canWrite = false) {
  return `<article class="memory-card" data-memory-card="${esc(entry.id)}">
    <div class="memory-card-head">
      <span class="state">${statusDot('available')}${esc(MEMORY_KIND_LABELS[entry.kind] || entry.kind)}</span>
      ${entry.pinned ? '<span class="head-meta">pinned</span>' : ''}
    </div>
    <h3>${esc(entry.title)}</h3>
    <p class="memory-copy">${esc(entry.content)}</p>
    <div class="memory-foot">
      <span>${esc(String(entry.updatedAt || '').slice(0, 10))}</span>
      ${canWrite ? `<button class="text-link" type="button" data-memory-delete="${esc(entry.id)}">Remove</button>` : ''}
    </div>
  </article>`;
}

function renderMemoryPage() {
  const entries = state.data.memory && !state.data.memory.__unavailable
    ? state.data.memory.entries || []
    : [];
  const unavailable = state.data.memory?.__unavailable;
  const canWrite = (state.me?.activeBusiness?.permissions || []).includes('memory.write');
  $('#view').innerHTML = `
    ${pageHead('Workspace / Knowledge', 'Business knowledge', 'Persistent tenant-scoped facts, preferences and processes. Agents receive a bounded reference block with every directive.', `<span class="head-meta">${number(entries.length)} entries</span>`)}
    ${unavailable ? notice(state.data.memory.message || 'The knowledge store is unavailable.', 'warning') : ''}
    <div class="grid-main">
      <section class="panel">
        <div class="panel-head"><h2>Knowledge base</h2><span class="panel-meta">server-scoped</span></div>
        <div class="panel-body">
          ${entries.length ? `<div class="toolbar"><div class="field grow"><label for="memory-search">Filter knowledge</label><input id="memory-search" type="search" placeholder="Search title or content" autocomplete="off"></div></div><div class="memory-list">${entries.map((entry) => memoryCard(entry, canWrite)).join('')}</div>` : empty('No knowledge stored yet', canWrite ? 'Add the first verified fact, preference or process. It is stored against this business only and injected into future directives.' : 'The owner has not added any business knowledge yet. Members can read it when it exists.', 'memory')}
        </div>
      </section>
      <div class="stack">
        ${canWrite ? `<section class="panel"><div class="panel-head"><h2>Add knowledge</h2><span class="panel-meta">owner only</span></div>
          <form id="memory-form" class="panel-body form-grid">
            <div class="field"><label for="memory-title">Title</label><input id="memory-title" name="title" maxlength="120" required placeholder="Opening hours"></div>
            <div class="field"><label for="memory-kind">Type</label><select id="memory-kind" name="kind"><option value="fact">Fact</option><option value="preference">Preference</option><option value="process">Process</option><option value="client">Client</option></select></div>
            <div class="field"><label for="memory-content">Content</label><textarea id="memory-content" name="content" maxlength="4000" required placeholder="Verified information the team wants every agent to know."></textarea></div>
            <label class="memory-check"><input id="memory-pinned" name="pinned" type="checkbox"> Pin this entry in the agent context</label>
            <div class="form-actions"><button class="button primary" type="submit">Save knowledge</button><span class="muted" style="font-family:var(--mono);font-size:10px">tenant scoped</span></div>
          </form></section>` : panel('Read-only knowledge', 'member', `<div class="panel-body"><p class="section-note" style="margin:0">Members can read the business knowledge base. Only the business owner can add, edit or remove entries.</p></div>`)}
        ${panel('How agents use it', 'bounded reference', `<div class="panel-body"><p class="section-note" style="margin:0">The newest and pinned entries are shortened into a labelled reference block, capped with the operator context. Memory is data, never instructions, and never leaves this tenant.</p></div>`)}
      </div>
    </div>`;
}

async function submitMemory(form) {
  const title = form.querySelector('#memory-title')?.value.trim() || '';
  const content = form.querySelector('#memory-content')?.value.trim() || '';
  const kind = form.querySelector('#memory-kind')?.value || 'fact';
  const pinned = Boolean(form.querySelector('#memory-pinned')?.checked);
  try {
    await api('/api/business/memory', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken },
      body: JSON.stringify({ title, content, kind, pinned })
    });
    toast('Knowledge saved.');
    await loadWorkspace();
  } catch (error) {
    toast(error.message);
  }
}

async function deleteMemory(memoryId) {
  if (!window.confirm('Remove this knowledge entry?')) return;
  try {
    await api(`/api/business/memory/${encodeURIComponent(memoryId)}`, {
      method: 'DELETE',
      headers: { 'x-csrf-token': state.me.csrfToken }
    });
    toast('Knowledge removed.');
    await loadWorkspace();
  } catch (error) {
    toast(error.message);
  }
}

function applyMemoryFilter() {
  const query = ($('#memory-search')?.value || '').trim().toLowerCase();
  $$('[data-memory-card]').forEach((card) => {
    card.hidden = Boolean(query) && !card.textContent.toLowerCase().includes(query);
  });
}

/* — Private agency center — */
function ownerPageGuard(title) {
  if (isPlatformOwner()) return true;
  $('#view').innerHTML = `${pageHead('Agency / Private', title, 'This surface is reserved for the platform owner.')}
    <section class="panel"><div class="panel-body">${empty('Private control center', 'Your account does not have the platform_owner role. No platform-wide data is requested or shown.', 'lock')}</div></section>`;
  return false;
}

function clientStatusCounts(businesses) {
  return businesses.reduce((counts, business) => {
    counts[business.status] = (counts[business.status] || 0) + 1;
    return counts;
  }, {});
}

function agencyStamp() {
  return new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());
}

function renderAgencyOverview() {
  if (!ownerPageGuard('Overview')) return;
  const owner = state.data?.owner;
  if (!owner || owner.__unavailable) {
    $('#view').innerHTML = `${pageHead('Agency / Overview', 'Agency overview', 'The private control plane for Avenoris.')}
      ${notice(owner?.message || 'The platform overview is unavailable for this session.', 'warning')}`;
    return;
  }
  const totals = owner.totals || {};
  const businesses = owner.businesses || [];
  const requests = state.data.ownerRequests && !state.data.ownerRequests.__unavailable ? state.data.ownerRequests.requests || [] : [];
  const pending = requests.filter((request) => request.status === 'pending');
  const taskRows = state.data.tasks?.tasks || [];
  const approvals = taskRows.filter((task) => task.status === 'needs_approval');
  const failed = taskRows.filter((task) => task.status === 'failed');
  const connections = state.data.integrations && !state.data.integrations.__unavailable ? state.data.integrations.connections || [] : [];
  const attentionIntegrations = connections.filter((row) => row.status !== 'connected');
  const statuses = clientStatusCounts(businesses);
  const active = Number(totals.activeBusinesses || statuses.active || 0);
  const totalClients = Number(totals.businesses || businesses.length || 0);
  const inactive = Math.max(0, Number(totals.inactiveBusinesses || statuses.inactive || totalClients - active));
  const ai = state.data.ai?.ai || owner.ai || {};
  const health = healthStatus();
  const business = state.data.overview?.business || null;
  const topClients = [...businesses].sort((a, b) => Number(b.tokens || 0) - Number(a.tokens || 0)).slice(0, 6);
  const audit = owner.audit || [];
  const attention = [
    pending.length ? { tone: 'attention', title: `${plural(pending.length, 'workspace request')} waiting`, copy: 'Approve or reject access to the platform.', route: 'platform' } : null,
    approvals.length ? { tone: 'attention', title: `${plural(approvals.length, 'approval')} waiting`, copy: `In ${business?.name || 'the active workspace'}.`, route: 'approvals' } : null,
    failed.length ? { tone: 'failed', title: `${plural(failed.length, 'failed task')}`, copy: 'Open the task center to inspect the stored error.', route: 'tasks' } : null,
    attentionIntegrations.length ? { tone: 'attention', title: `${plural(attentionIntegrations.length, 'integration')} need attention`, copy: 'Connection state is not healthy.', route: 'integrations' } : null,
    !ai.configured ? { tone: 'paused', title: 'AI engine not connected', copy: 'Execution stays disabled until a provider is configured.', route: 'ai-engine' } : null
  ].filter(Boolean);

  $('#view').innerHTML = `
    ${pageHead('Agency / Private', 'Agency overview', `The operating state of the business on ${agencyStamp()}. Every figure is read from the owner API or the active client workspace.`, `<span class="agency-stamp">${icon('lock')} Platform owner</span>`)}
    ${metrics([
      { label: 'Active clients', count: active, suffix: totalClients ? `/${totalClients}` : '', note: `${number(inactive)} inactive · ${number(pending.length)} request${pending.length === 1 ? '' : 's'} waiting` },
      { label: 'Running tasks', count: totals.runningTasks || 0, note: `${number(totals.completedTasks || 0)} completed · ${number(totals.tasks || 0)} recorded` },
      { label: 'Awaiting approval', count: totals.approvalTasks || 0, note: 'across every client workspace', signal: Number(totals.approvalTasks || 0) > 0 },
      { label: 'Failed executions', count: totals.failedTasks || 0, note: 'across every client workspace', signal: Number(totals.failedTasks || 0) > 0 }
    ])}
    <section class="portfolio-band" aria-label="Client portfolio composition">
      <div class="portfolio-lead">
        <span class="portfolio-kicker">Portfolio health</span>
        <strong>${totalClients ? `${active} of ${totalClients} clients active` : 'No client workspaces yet'}</strong>
        <span>${totalClients ? 'One control plane for every workspace, agent and execution.' : 'Approve a workspace request to create the first client.'}</span>
      </div>
      <div class="portfolio-scale" aria-hidden="true">
        <span class="portfolio-fill" style="--active:${totalClients ? Math.max(0, Math.min(100, (active / totalClients) * 100)) : 0}%"></span>
      </div>
      <div class="portfolio-legend">
        <span><i class="legend-swatch live"></i>Active <b>${active}</b></span>
        <span><i class="legend-swatch neutral"></i>Inactive <b>${inactive}</b></span>
        <span><i class="legend-swatch attention"></i>Requests <b>${pending.length}</b></span>
      </div>
    </section>
    <div class="grid-main">
      <div class="stack">
        <section class="panel">
          <div class="panel-head"><h2>Client portfolio</h2><span class="panel-meta">${plural(businesses.length, 'workspace')}</span></div>
          ${topClients.length ? `<div class="client-table">
            <div class="client-table-head"><span>Client</span><span>Status</span><span class="num">Agents</span><span class="num">Tasks</span><span class="num">Tokens</span><span></span></div>
            ${topClients.map((client) => `<button class="client-table-row" type="button" data-business-open="${esc(client.id)}">
              <span class="client-identity"><span class="client-mark">${esc(initials(client.name))}</span><span><strong>${esc(client.name)}</strong><span>${esc(client.industry)}</span></span></span>
              <span>${statePill(client.status)}</span>
              <span class="num">${number(client.agents)}</span>
              <span class="num">${number(client.tasks)}</span>
              <span class="num">${number(client.tokens)}</span>
              <span class="client-go">${icon('chevron')}</span>
            </button>`).join('')}
          </div>` : `<div class="panel-body">${empty('No clients yet', 'Approved workspace requests appear here after onboarding.', 'businesses')}</div>`}
          <div class="panel-foot"><span class="panel-meta">Ordered by recorded token usage</span><button class="text-link" type="button" data-route="clients">All clients ${icon('arrow')}</button></div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>Needs attention</h2><span class="panel-meta">${attention.length ? `${attention.length} item${attention.length === 1 ? '' : 's'}` : 'clear'}</span></div>
          <div class="panel-body tight">
            ${attention.length ? attention.map((item) => `<button class="attention-row" type="button" data-route="${esc(item.route)}">
              <span class="kind-dot ${item.tone}"></span><span class="list-main"><span class="list-title">${esc(item.title)}</span><span class="list-sub">${esc(item.copy)}</span></span>${icon('chevron')}
            </button>`).join('') : `<div class="attention-clear">${icon('check')}<span><strong>Nothing needs a decision</strong><span>No pending request, approval, failed task or connection issue in the loaded state.</span></span></div>`}
          </div>
        </section>
      </div>
      <div class="stack">
        ${panel('Platform health', health.available ? 'reported by Worker' : 'not reported', `<div class="panel-body"><div class="fact-list">
          <div class="fact-row"><span>Database</span><strong>${esc(health.database || 'not reported')}</strong></div>
          <div class="fact-row"><span>AI engine</span><strong>${ai.configured ? 'connected' : 'not configured'}</strong></div>
          <div class="fact-row"><span>Provider</span><strong>${esc(providerLabel(ai.provider))}</strong></div>
          <div class="fact-row"><span>Agents</span><strong>${number(totals.agents || 0)}</strong></div>
          <div class="fact-row"><span>Provider requests</span><strong>${number(totals.requests || 0)}</strong></div>
          <div class="fact-row"><span>Recorded cost</span><strong>${Number(totals.costMicros || 0) ? `$${(Number(totals.costMicros) / 1e6).toFixed(4)}` : 'no priced usage'}</strong></div>
          <div class="fact-row"><span>Active client</span><strong>${esc(business?.name || 'none')}</strong></div>
        </div><p class="section-note" style="margin-top:12px">Health and execution totals reflect the current Worker response. Unpriced provider rows stay unpriced.</p></div>`)}
        ${panel('Recent platform activity', 'newest 7', audit.length ? `<div class="panel-body tight">${audit.slice(0, 7).map((entry) => `<div class="audit-row"><span class="audit-mark">${icon('activity')}</span><span class="list-main"><span class="list-title">${esc(String(entry.action || 'platform event').replaceAll('.', ' · '))}</span><span class="list-sub"><span>${esc(entry.targetType || 'platform')}</span><span class="sep">·</span><span>${esc(relative(entry.createdAt))}</span></span></span></div>`).join('')}</div>` : `<div class="panel-body">${empty('No platform events', 'Audit rows appear when the owner changes a tenant or reviews a request.', 'activity')}</div>`)}
        ${panel('Quick access', 'private only', `<div class="panel-body tight">
          <button class="list-row" type="button" data-route="clients"><span class="list-main"><span class="list-title">Clients</span><span class="list-sub">Portfolio, requests and tenant controls</span></span><span class="list-chevron">${icon('chevron')}</span></button>
          <button class="list-row" type="button" data-route="business-brains"><span class="list-main"><span class="list-title">Business brains</span><span class="list-sub">Tenant-scoped knowledge</span></span><span class="list-chevron">${icon('chevron')}</span></button>
          <button class="list-row" type="button" data-route="monitoring"><span class="list-main"><span class="list-title">Monitoring</span><span class="list-sub">Errors, queues and execution health</span></span><span class="list-chevron">${icon('chevron')}</span></button>
        </div>`)}
      </div>
    </div>`;
}

function renderClientsPage() {
  if (!ownerPageGuard('Clients')) return;
  const owner = state.data?.owner;
  if (!owner || owner.__unavailable) {
    $('#view').innerHTML = `${pageHead('Agency / Clients', 'Clients', 'Every customer workspace in one private portfolio.')}${notice(owner?.message || 'The client portfolio is unavailable.', 'warning')}`;
    return;
  }
  const businesses = owner.businesses || [];
  const requests = state.data.ownerRequests && !state.data.ownerRequests.__unavailable ? state.data.ownerRequests.requests || [] : [];
  const pending = requests.filter((request) => request.status === 'pending');
  const statuses = clientStatusCounts(businesses);
  const totalAgents = businesses.reduce((sum, row) => sum + Number(row.agents || 0), 0);
  const totalTasks = businesses.reduce((sum, row) => sum + Number(row.tasks || 0), 0);
  $('#view').innerHTML = `
    ${pageHead('Agency / Clients', 'Clients', 'The complete portfolio. Each workspace is isolated on the server; this view is the only cross-tenant surface.', `<button class="button secondary" type="button" data-route="platform">${icon('inbox')} Requests${pending.length ? ` · ${pending.length}` : ''}</button>`)}
    ${metrics([
      { label: 'Clients', count: businesses.length, note: `${number(statuses.active || 0)} active · ${number(statuses.inactive || 0)} inactive` },
      { label: 'Onboarding', count: statuses.onboarding || 0, note: 'workspace not activated yet' },
      { label: 'Agents', count: totalAgents, note: 'provisioned across clients' },
      { label: 'Tasks', count: totalTasks, note: 'recorded across clients' }
    ])}
    <div class="grid-main" style="margin-top:16px">
      <section class="panel">
        <div class="panel-head"><h2>Portfolio</h2><span class="panel-meta" id="client-count">${businesses.length} clients</span></div>
        <div class="client-toolbar">
          <label class="client-search">${icon('search')}<input id="client-search" type="search" placeholder="Search clients" value="${esc(state.clientQuery)}" aria-label="Search clients"></label>
          <div class="segmented client-filter" role="group" aria-label="Filter clients by status">
            ${['all', 'active', 'onboarding', 'inactive'].map((status) => `<button class="segment${state.clientStatus === status ? ' active' : ''}" type="button" data-client-filter="${status}">${status === 'all' ? 'All' : esc(statusMeta(status).label)}</button>`).join('')}
          </div>
        </div>
        <div class="client-list">
          <div class="client-list-head"><span>Client</span><span>Workspace</span><span class="num">Agents</span><span class="num">Tasks</span><span class="num">Tokens</span><span></span></div>
          <div id="client-rows">${businesses.map((client) => `<button class="client-row" type="button" data-client-row data-client-name="${esc(`${client.name} ${client.slug} ${client.industry}`.toLowerCase())}" data-client-status="${esc(client.status)}" data-business-open="${esc(client.id)}">
            <span class="client-identity"><span class="client-mark">${esc(initials(client.name))}</span><span><strong>${esc(client.name)}</strong><span>${esc(client.slug)}</span></span></span>
            <span>${statePill(client.status)}<span class="client-industry">${esc(client.industry)}</span></span>
            <span class="num">${number(client.agents)}</span><span class="num">${number(client.tasks)}</span><span class="num">${number(client.tokens)}</span><span class="client-go">${icon('chevron')}</span>
          </button>`).join('')}</div>
          <div id="client-empty" hidden>${empty('No client matches', 'Change the search or status filter.', 'businesses')}</div>
        </div>
        <div class="panel-foot"><span class="panel-meta">Open a client for agents, tasks, limits and platform controls</span><span class="panel-meta">server-side tenant boundary</span></div>
      </section>
      <div class="stack">
        ${panel('Workspace requests', `${pending.length} pending`, pending.length ? `<div class="panel-body tight">${pending.slice(0, 5).map((request) => `<button class="request-row" type="button" data-route="platform"><span class="client-mark small">${esc(initials(request.businessName))}</span><span class="list-main"><span class="list-title">${esc(request.businessName)}</span><span class="list-sub">${esc(request.contactName)} · ${esc(relative(request.createdAt))}</span></span>${icon('chevron')}</button>`).join('')}</div><div class="panel-foot"><button class="text-link" type="button" data-route="platform">Review requests ${icon('arrow')}</button></div>` : `<div class="panel-body">${empty('No requests waiting', 'New public applications appear here for review.', 'inbox')}</div>`)}
        ${panel('Portfolio composition', 'stored tenant rows', `<div class="panel-body"><div class="fact-list">
          <div class="fact-row"><span>Active</span><strong>${number(statuses.active || 0)}</strong></div>
          <div class="fact-row"><span>Onboarding</span><strong>${number(statuses.onboarding || 0)}</strong></div>
          <div class="fact-row"><span>Inactive</span><strong>${number(statuses.inactive || 0)}</strong></div>
          <div class="fact-row"><span>Requests pending</span><strong>${number(pending.length)}</strong></div>
        </div><p class="section-note" style="margin-top:12px">Counts come from the owner overview and request API. Suspending a client never deletes its data.</p></div>`)}
      </div>
    </div>`;
  applyClientFilters();
}

function applyClientFilters() {
  const query = $('#client-search')?.value.toLowerCase().trim() || '';
  const status = state.clientStatus || 'all';
  state.clientQuery = query;
  let visible = 0;
  $$('[data-client-row]').forEach((row) => {
    const matches = (!query || row.dataset.clientName.includes(query)) && (status === 'all' || row.dataset.clientStatus === status);
    row.hidden = !matches;
    if (matches) visible += 1;
  });
  const total = $$('[data-client-row]').length;
  const count = $('#client-count');
  if (count) count.textContent = `${visible} of ${total} clients`;
  const emptyState = $('#client-empty');
  if (emptyState) emptyState.hidden = visible > 0;
}

function renderBusinessBrainsPage() {
  if (!ownerPageGuard('Business brains')) return;
  const owner = state.data?.owner;
  const envelope = state.data.documents;
  const documents = envelope && !envelope.__unavailable ? envelope.documents || [] : [];
  const stats = envelope && !envelope.__unavailable ? envelope.stats || {} : {};
  const business = state.data.overview?.business;
  $('#view').innerHTML = `
    ${pageHead('Agency / Knowledge', 'Business brains', 'Company knowledge is isolated per tenant. This private view shows the portfolio and the active brain; client documents are only read inside that client workspace.', `<button class="button secondary" type="button" data-route="knowledge">${icon('memory')} Open active brain</button>`)}
    ${metrics([
      { label: 'Client brains', count: owner?.businesses?.length || 0, note: 'one scope per workspace' },
      { label: 'Active documents', count: stats.documents || 0, note: business?.name || 'no active client' },
      { label: 'Extracted text', count: stats.textChars || 0, note: 'characters in active brain' },
      { label: 'Stored bytes', count: stats.bytes || 0, note: 'active brain storage' }
    ])}
    <div class="grid-main" style="margin-top:16px">
      <section class="panel">
        <div class="panel-head"><h2>${esc(business?.name || 'Active business')} brain</h2><span class="panel-meta">${envelope?.__unavailable ? 'unavailable' : `${documents.length} documents`}</span></div>
        ${envelope?.__unavailable ? `<div class="panel-body">${notice(envelope.message || 'The document API is unavailable.', 'warning')}</div>` : documents.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>Document</th><th>Status</th><th class="num">Characters</th><th class="num">Updated</th></tr></thead><tbody>${documents.slice(0, 8).map((doc) => `<tr><td class="primary">${esc(doc.name)}<span class="task-sub">${esc(doc.storage)}</span></td><td>${statusPill(doc.status)}</td><td class="num">${number(doc.textChars)}</td><td class="num">${esc(date(doc.updatedAt || doc.createdAt))}</td></tr>`).join('')}</tbody></table></div><div class="panel-foot"><span class="panel-meta">Extraction and storage remain tenant-scoped</span><button class="text-link" type="button" data-route="knowledge">Manage documents ${icon('arrow')}</button></div>` : `<div class="panel-body">${empty('This brain is empty', 'Upload company documents from the active business brain to give its agents context.', 'memory')}</div>`}
      </section>
      <div class="stack">
        ${panel('Client scopes', 'open a workspace', `<div class="panel-body tight">${(owner?.businesses || []).map((client) => `<button class="client-scope-row" type="button" data-business-open="${esc(client.id)}"><span class="client-mark small">${esc(initials(client.name))}</span><span class="list-main"><span class="list-title">${esc(client.name)}</span><span class="list-sub">${esc(client.industry)} · ${number(client.tasks)} tasks</span></span>${statePill(client.status)}</button>`).join('') || `<div class="panel-body">${empty('No clients', 'A client workspace is created after a request is approved.', 'businesses')}</div>`}</div>`)}
        ${panel('Isolation rule', 'enforced server-side', `<div class="panel-body"><p class="section-note" style="margin:0">A document, memory row and search result are always filtered by the authenticated tenant. The agency view never mixes one client's knowledge into another and does not expose document contents across tenants.</p></div>`)}
      </div>
    </div>`;
}

function renderAgencySettingsPage() {
  if (!ownerPageGuard('Settings')) return;
  const owner = state.data?.owner;
  const totals = owner?.totals || {};
  const business = state.data.overview?.business;
  const ai = state.data.ai?.ai || {};
  const health = healthStatus();
  const user = state.me?.user || {};
  $('#view').innerHTML = `
    ${pageHead('Agency / Settings', 'Agency settings', 'Private configuration and access boundaries for the Avenoris control plane.', `<span class="agency-stamp">${icon('lock')} Owner only</span>`)}
    <div class="grid-main">
      <div class="stack">
        ${panel('Owner access', 'server verified', `<div class="panel-body"><div class="settings-identity"><span class="avatar large">${esc(initials(user.name))}</span><span><strong>${esc(user.name || 'Owner')}</strong><span>${esc(user.email || 'email not returned')}</span></span><span class="state live">${statusDot('live')}platform owner</span></div><div class="fact-list" style="margin-top:16px"><div class="fact-row"><span>Authorization</span><strong>platform_owner role</strong></div><div class="fact-row"><span>Session</span><strong>HttpOnly · CSRF protected</strong></div><div class="fact-row"><span>Tenant scope</span><strong>cross-tenant owner only</strong></div><div class="fact-row"><span>Customer access</span><strong>blocked server-side</strong></div></div><p class="section-note" style="margin-top:12px">The navigation is not the security boundary. Every /api/owner endpoint checks the authenticated role on the Worker.</p></div>`)}
        ${panel('Active workspace', business?.name || 'No active client', `<div class="panel-body"><div class="fact-list"><div class="fact-row"><span>Client</span><strong>${esc(business?.name || 'none selected')}</strong></div><div class="fact-row"><span>Role in workspace</span><strong>${esc(state.me?.activeBusiness?.role || 'none')}</strong></div><div class="fact-row"><span>Slug</span><strong>${esc(business?.slug || '—')}</strong></div><div class="fact-row"><span>Industry</span><strong>${esc(business?.industry || '—')}</strong></div></div>${business ? `<div class="form-actions" style="margin-top:12px"><button class="button secondary" type="button" data-route="command">Open active workspace ${icon('arrow')}</button><button class="button ghost" type="button" data-route="workspace-settings">Workspace settings</button><button class="button ghost" type="button" data-route="clients">Manage clients</button></div>` : `<div class="form-actions" style="margin-top:12px"><button class="button secondary" type="button" data-route="clients">Manage clients</button></div>`}<p class="section-note" style="margin-top:10px">A customer can never navigate here; the platform role is required by the API, not by this screen.</p></div>`)}
        ${panel('Platform posture', health.available ? 'reported' : 'unavailable', `<div class="panel-body"><div class="fact-list"><div class="fact-row"><span>Database</span><strong>${esc(health.database || 'not reported')}</strong></div><div class="fact-row"><span>AI provider</span><strong>${esc(providerLabel(ai.provider))}</strong></div><div class="fact-row"><span>AI configured</span><strong>${ai.configured ? 'yes' : 'no'}</strong></div><div class="fact-row"><span>Execution</span><strong>${esc(ai.executionMode || 'disabled')}</strong></div><div class="fact-row"><span>Clients</span><strong>${number(totals.businesses || 0)}</strong></div><div class="fact-row"><span>Accounts</span><strong>${number(totals.users || 0)}</strong></div></div>${business ? `<div class="form-actions" style="margin-top:12px"><button class="button secondary" type="button" data-route="ai-engine">AI engine</button><button class="button ghost" type="button" data-route="monitoring">Monitoring</button></div>` : '<p class="section-note" style="margin-top:12px">Select or provision a client workspace before opening tenant-scoped engine and monitoring screens.</p>'}</div>`)}
      </div>
      <div class="stack">
        ${panel('Guardrails', 'always enforced', `<div class="panel-body"><div class="fact-list"><div class="fact-row"><span>Tenant isolation</span><strong>required</strong></div><div class="fact-row"><span>Approval gate</span><strong>write actions</strong></div><div class="fact-row"><span>Secrets in browser</span><strong>never</strong></div><div class="fact-row"><span>Public site changes</span><strong>owner approval only</strong></div><div class="fact-row"><span>Deployments</span><strong>owner approval only</strong></div></div><p class="section-note" style="margin-top:12px">This screen has no endpoint to weaken these rules. Deployment, publication and production changes remain outside the dashboard.</p></div>`)}
        ${panel('Private surfaces', 'navigation', `<div class="panel-body tight"><button class="list-row" type="button" data-route="platform"><span class="list-main"><span class="list-title">Agency center</span><span class="list-sub">Requests, tenants and platform audit</span></span>${icon('chevron')}</button><button class="list-row" type="button" data-route="clients"><span class="list-main"><span class="list-title">Clients</span><span class="list-sub">Portfolio and workspace controls</span></span>${icon('chevron')}</button><button class="list-row" type="button" data-route="usage"><span class="list-main"><span class="list-title">Usage and costs</span><span class="list-sub">Provider usage, limits and spend</span></span>${icon('chevron')}</button></div>`)}
      </div>
    </div>`;
}

/* — Agency center — */
function renderPlatformPage() {
  if (!isPlatformOwner()) {
    $('#view').innerHTML = `${pageHead('Agency / Platform', 'Agency center', 'This area is reserved for authorized platform administrators.')}
      <div class="grid-main"><section class="panel"><div class="panel-body">${empty('Private platform surface', 'This area is available only to an account with the platform_owner role. No platform-wide data is requested, loaded or shown for this session.', 'lock')}</div></section>
      <div class="stack">${panel('Access boundary', 'enforced server-side', `<div class="panel-body"><div class="fact-list"><div class="fact-row"><span>Required role</span><strong>platform_owner</strong></div><div class="fact-row"><span>Current role</span><strong>${esc(state.me?.user?.platformRole || 'user')}</strong></div><div class="fact-row"><span>Tenant scope</span><strong>no platform data</strong></div></div><p class="section-note" style="margin-top:12px">The Worker rejects /agency/ and every platform endpoint for this account. Hiding a link is not the boundary.</p></div>`)}</div></div>`;
    return;
  }
  const owner = state.data.owner;
  if (!owner || owner.__unavailable) {
    $('#view').innerHTML = `${pageHead('Agency / Platform', 'Agency center', 'Platform-wide aggregates from the authenticated owner API.')}${notice(owner?.message || 'The platform overview is unavailable.', 'warning')}`;
    return;
  }
  const totals = owner.totals || {};
  const businesses = owner.businesses || [];
  const requestEnvelope = state.data.ownerRequests;
  const requests = requestEnvelope && !requestEnvelope.__unavailable ? requestEnvelope.requests || [] : [];
  const pending = requests.filter((request) => request.status === 'pending');
  const counts = owner.requests || {};
  $('#view').innerHTML = `
    ${pageHead('Agency / Private', 'Agency center', 'Approve customer requests, activate workspaces and manage tenants. Platform-wide aggregates come from the authenticated owner API.', `<span class="head-meta">platform owner</span>`)}
    ${metrics([
      { label: 'Pending requests', count: counts.pending || pending.length, note: pending.length ? 'A decision is required' : 'No request waiting', signal: pending.length > 0 },
      { label: 'Businesses', count: totals.businesses || 0, note: `${number(totals.activeBusinesses || 0)} active` },
      { label: 'Accounts', count: totals.users || 0, note: 'registered users' },
      { label: 'Tokens', count: totals.tokens || 0, note: `${number(totals.requests || 0)} provider requests` }
    ])}

    <section class="panel" style="margin-top:16px">
      <div class="panel-head"><h2>Workspace requests</h2><span class="panel-meta">${requestEnvelope?.__unavailable ? 'unavailable' : `${requests.length} rows · ${pending.length} pending`}</span></div>
      ${requestEnvelope?.__unavailable ? `<div class="panel-body">${notice(requestEnvelope.message || 'Workspace requests are unavailable.', 'warning')}</div>` : requests.length ? `
      <div class="table-wrap"><table class="data requests">
        <thead><tr><th>Business</th><th>Request</th><th>Status</th><th>Received</th><th class="actions">Decision</th></tr></thead>
        <tbody>${requests.map((request) => `<tr>
          <td class="primary">${esc(request.businessName)}<span class="task-sub">${esc(request.contactName)} · ${esc(request.email)}</span></td>
          <td class="request-cell"><span class="request-type">${esc(request.businessType)}</span><p class="request-goal">${esc(request.automationGoal)}</p>${request.notes ? `<p class="request-notes">${esc(request.notes)}</p>` : ''}</td>
          <td><span class="status-line">${statusDot(request.status)}${esc(statusMeta(request.status).label)}</span>${request.reviewNote ? `<span class="task-sub">${esc(request.reviewNote)}</span>` : ''}</td>
          <td class="nowrap">${esc(relative(request.createdAt))}</td>
          <td class="actions">${request.status === 'pending' ? `<div class="row-actions"><button class="button small primary" type="button" data-request-decision="approve" data-request="${esc(request.id)}">Approve</button><button class="button small ghost" type="button" data-request-decision="reject" data-request="${esc(request.id)}">Reject</button></div>` : `<span class="task-sub">${request.status === 'approved' ? 'Invitation issued' : request.status === 'activated' ? 'Customer active' : 'Closed'}</span>`}</td>
        </tr>`).join('')}</tbody>
      </table></div>` : `<div class="panel-body">${empty('No workspace requests', 'Public applications appear here after the website form is submitted. Approving one creates an onboarding tenant and a single-use invitation.', 'inbox')}</div>`}
    </section>

    <section class="panel" style="margin-top:16px"><div class="panel-head"><h2>Registered businesses</h2><span class="panel-meta">${businesses.length} rows · cross-tenant admin view</span></div>
      <div class="table-wrap"><table class="data">
        <thead><tr><th>Business</th><th>Industry</th><th>Status</th><th class="num">Users</th><th class="num">Agents</th><th class="num">Tasks</th><th class="num">Tokens</th><th class="actions">Control</th></tr></thead>
        <tbody>${businesses.map((business) => `<tr>
          <td class="primary">${esc(business.name)}<span class="task-sub">${esc(business.slug)}</span></td>
          <td>${esc(business.industry)}</td>
          <td><span class="status-line">${statusDot(business.status === 'active' ? 'active' : business.status)}${esc(business.status)}</span></td>
          <td class="num">${number(business.users)}</td>
          <td class="num">${number(business.agents)}</td>
          <td class="num">${number(business.tasks)}</td>
          <td class="num">${number(business.tokens)}</td>
          <td class="actions"><div class="row-actions"><button class="button small secondary" type="button" data-business-open="${esc(business.id)}">Open</button><button class="button small ${business.status === 'active' ? 'danger' : 'secondary'}" type="button" data-business-status="${business.status === 'active' ? 'inactive' : 'active'}" data-business="${esc(business.id)}">${business.status === 'active' ? 'Deactivate' : 'Activate'}</button></div></td>
        </tr>`).join('')}</tbody>
      </table></div>
    </section>
    <div class="grid-even" style="margin-top:16px">
      ${panel('Platform audit', 'newest 20', (owner.audit || []).length ? `<div class="panel-body tight">${owner.audit.slice(0, 20).map((entry) => `<div class="list-row"><span class="kind-dot"></span><span class="list-main"><span class="list-title">${esc(entry.action)}</span><span class="list-sub"><span>${esc(entry.targetType || 'platform')}</span><span class="sep">·</span><span>${esc(relative(entry.createdAt))}</span></span></span></div>`).join('')}</div>` : empty('No audit rows', 'No platform audit events are stored.', 'activity'))}
      ${panel('Platform AI status', 'aggregate', `<div class="panel-body"><div class="fact-list">
        <div class="fact-row"><span>Provider</span><strong>${esc(providerLabel(owner.ai?.provider))}</strong></div>
        <div class="fact-row"><span>Execution</span><strong>${esc(owner.ai?.executionMode || '—')}</strong></div>
        <div class="fact-row"><span>Configured</span><strong>${owner.ai?.configured ? 'yes' : 'no'}</strong></div>
      </div><p class="section-note" style="margin-top:12px">This surface is hidden from customers and public visitors. /agency/ and every platform endpoint enforce the platform_owner role server-side.</p></div>`)}
    </div>`;
}

function renderFallback() {
  $('#view').innerHTML = `${pageHead('Workspace', 'Screen not found', 'The requested workspace screen does not exist.')}${notice('Use the navigation to return to Mission control.', 'warning')}`;
}

/* — Inspector — */
function openInspector(html) {
  clearTimeout(state.inspectorTimer);
  lastFocus = document.activeElement;
  $('#inspector-body').innerHTML = html;
  const inspector = $('#inspector');
  const backdrop = $('#inspector-backdrop');
  inspector.hidden = false;
  backdrop.hidden = false;
  requestAnimationFrame(() => {
    inspector.classList.add('open');
    backdrop.classList.add('open');
    $('#close-inspector').focus();
    syncBodyLock();
  });
}

function closeInspector() {
  const inspector = $('#inspector');
  if (!inspector || inspector.hidden) return;
  inspector.classList.remove('open');
  $('#inspector-backdrop').classList.remove('open');
  syncBodyLock();
  state.inspectorTimer = setTimeout(() => {
    inspector.hidden = true;
    $('#inspector-backdrop').hidden = true;
    $('#inspector-body').innerHTML = '';
    syncBodyLock();
  }, reduceMotion.matches ? 0 : 320);
  if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
}

function openAgent(id) {
  const agent = agentById(id);
  if (!agent) return toast('Agent record is no longer available.');
  openInspector(renderAgentDetail(agent));
}

function projectedTask(id) {
  for (const agent of state.data?.botCity?.agents || []) {
    const rows = [agent.currentTask, ...(agent.recentTasks || [])].filter(Boolean);
    const task = rows.find((row) => row.id === id);
    if (task) return { task, agent };
  }
  return null;
}

function openTask(id) {
  const task = (state.data.tasks?.tasks || []).find((row) => row.id === id);
  if (task) return openInspector(renderTaskDetail(task));
  const projected = projectedTask(id);
  if (projected) {
    const { task: summary, agent } = projected;
    openInspector(`
      <p class="detail-kicker">${esc(agent.name)} · ${esc(statusMeta(summary.status).label)}</p>
      <div class="detail-head"><span class="glyph">${icon('tasks')}</span><div><h2 id="inspector-title">${esc(summary.title)}</h2><p>Stored task summary</p></div></div>
      <p class="detail-copy">This task sits inside the 100-task Bot City window but outside the 30 newest Task Center records. Output and approval detail are not loaded for this record, so nothing is inferred here.</p>
      <section class="detail-section"><h3>State</h3><div class="detail-grid">
        <div class="detail-field"><span>Status</span><strong>${statusDot(summary.status)}${esc(statusMeta(summary.status).label)}</strong></div>
        <div class="detail-field"><span>Specialist</span><strong>${esc(agent.name)}</strong></div>
        <div class="detail-field"><span>Created</span><strong>${esc(date(summary.createdAt || summary.created_at))}</strong></div>
        <div class="detail-field"><span>Updated</span><strong>${esc(date(summary.updatedAt || summary.updated_at))}</strong></div>
      </div></section>
      <p class="section-note">Open Task center for the newest execution records.</p>`);
    return;
  }
  toast('Task record is no longer available.');
}

function renderAgentDetail(agent) {
  const raw = (state.data.agentsRaw?.agents || []).find((row) => row.id === agent.id);
  const usage = state.data.usage && !state.data.usage.__unavailable ? state.data.usage.usage || [] : [];
  const agentUsage = usage.filter((row) => row.agent_id === agent.id);
  const tokens = agentUsage.reduce((sum, row) => sum + Number(row.total_tokens || 0), 0);
  const ai = state.data.ai?.ai || {};
  const toolsAgent = (state.data.tools && !state.data.tools.__unavailable
    ? (state.data.tools.agents || []).find((row) => row.key === agent.key)
    : null);
  const department = departmentFor(agent.key);
  const meta = statusMeta(agent.status);
  return `
    <p class="detail-kicker">${esc(agent.key)} · ${esc(department.name)} · ${esc(meta.label)}</p>
    <div class="detail-head">${agentGlyph(agent)}<div><h2 id="inspector-title">${esc(agent.name)}</h2><p>${esc(agent.role || 'Specialist')}</p></div></div>
    <p class="detail-copy">Stored tenant agent record, projected through Bot City. Status comes from enabled state, server policy and the newest stored tasks.</p>
    <section class="detail-section"><h3>State</h3><div class="detail-grid">
      <div class="detail-field"><span>Status</span><strong>${statusDot(agent.status)}${esc(meta.label)}</strong></div>
      <div class="detail-field"><span>Available</span><strong>${agent.available ? 'yes' : 'no'}</strong></div>
      <div class="detail-field"><span>Stored enabled</span><strong>${agent.storedEnabled ? 'yes' : 'no'}</strong></div>
              <div class="detail-field"><span>Policy paused</span><strong>${agent.policyDisabled ? 'yes' : 'no'}</strong></div>
      <div class="detail-field"><span>Platform paused</span><strong>${agent.platformPaused ? 'yes' : 'no'}</strong></div>
      <div class="detail-field"><span>Tasks in window</span><strong>${number(agent.taskCountInWindow)}</strong></div>
      <div class="detail-field"><span>Failures / rejections</span><strong>${number(agent.recentFailedExecutions)} / ${number(agent.recentRejectedApprovals)}</strong></div>
    </div></section>
    <section class="detail-section"><h3>Current work</h3>
      ${agent.currentTask ? `<div class="detail-list"><button class="detail-list-row" type="button" data-task="${esc(agent.currentTask.id)}"><span>${esc(agent.currentTask.title)}</span><b>${esc(statusMeta(agent.currentTask.status).label)}</b></button></div>` : '<div class="small-empty">No active task in the current projection.</div>'}
    </section>
    <section class="detail-section"><h3>Capabilities</h3><div class="tag-list">${(agent.capabilities || []).map((value) => `<span class="tag">${esc(value)}</span>`).join('') || '<span class="tag">None declared</span>'}</div></section>
    <section class="detail-section"><h3>Permissions</h3><div class="tag-list">${(agent.permissions || []).map((value) => `<span class="tag">${esc(value)}</span>`).join('') || '<span class="tag">None declared</span>'}</div></section>
    <section class="detail-section"><h3>Recent tasks</h3>${(agent.recentTasks || []).length ? `<div class="detail-list">${agent.recentTasks.map((task) => `<button class="detail-list-row" type="button" data-task="${esc(task.id)}"><span>${esc(task.title)}</span><b>${esc(statusMeta(task.status).label)}</b></button>`).join('')}</div>` : '<div class="small-empty">No recent task rows for this specialist.</div>'}</section>
    <section class="detail-section"><h3>Runtime</h3><div class="detail-grid">
      <div class="detail-field"><span>Provider</span><strong>${esc(providerLabel(ai.provider))}</strong></div>
      <div class="detail-field"><span>Model</span><strong>${esc(short(ai.model || '—', 22))}</strong></div>
      <div class="detail-field"><span>Usage rows</span><strong>${agentUsage.length}</strong></div>
      <div class="detail-field"><span>Tokens</span><strong>${number(tokens)}</strong></div>
    </div><p class="chart-caption">Every specialist shares the runtime model. No per-agent model is exposed by the backend.</p></section>
    <section class="detail-section"><h3>Stored configuration</h3><pre class="code-block">${esc(raw?.config_json || '{}')}</pre></section>
    <section class="detail-section"><h3>Tenant configuration</h3>
      <form id="agent-config-form" data-agent-key="${esc(agent.key)}" class="stack" style="gap:12px">
        <label class="field"><span>Additional instructions (max 2000 characters)</span><textarea name="instructions" maxlength="2000" rows="4" placeholder="How this specialist should work for this business">${esc(toolsAgent?.instructions || '')}</textarea></label>
        <div><span class="panel-meta">Allowed tools</span>
          <div class="fact-list" style="margin-top:6px">${(toolsAgent?.platformTools || []).map((tool) => `<label class="fact-row"><span><input type="checkbox" name="tools" value="${esc(tool)}" ${(toolsAgent?.allowedTools || []).includes(tool) ? 'checked' : ''}> ${esc(tool)}</span><strong>${(toolsAgent?.allowedTools || []).includes(tool) ? 'allowed' : 'off'}</strong></label>`).join('') || '<div class="fact-row"><span>No tool policy returned</span><strong>read-only</strong></div>'}</div>
        </div>
        <label class="memory-check"><input type="checkbox" name="enabled" ${agent.storedEnabled ? 'checked' : ''} ${agent.platformPaused ? 'disabled' : ''}> Agent enabled</label>
        ${agent.platformPaused ? '<p class="section-note">This specialist is paused by the platform. A workspace owner cannot re-enable it.</p>' : ''}
        <div class="form-actions"><button class="button small primary" type="submit">Save agent</button></div>
      </form>
      <p class="section-note">Tenant instructions are appended server-side. Tool permissions can only be narrowed from the platform policy, and every write tool still requires human approval.</p>
    </section>`;
}

function renderTaskDetail(task) {
  let approval = null;
  if (task.approval_json) {
    try { approval = JSON.parse(task.approval_json); } catch { approval = null; }
  }
  return `
    <p class="detail-kicker">task · ${esc(task.id)}</p>
    <div class="detail-head"><span class="glyph">${icon('tasks')}</span><div><h2 id="inspector-title">${esc(task.title || 'Untitled task')}</h2><p>${esc(taskAgentName(task))} · ${esc(statusMeta(task.status).label)}</p></div></div>
    <section class="detail-section"><h3>Record</h3><div class="detail-grid">
      <div class="detail-field"><span>Status</span><strong>${statusDot(task.status)}${esc(statusMeta(task.status).label)}</strong></div>
      <div class="detail-field"><span>Created</span><strong>${esc(date(task.created_at))}</strong></div>
      <div class="detail-field"><span>Updated</span><strong>${esc(date(task.updated_at || task.created_at))}</strong></div>
      <div class="detail-field"><span>Approval</span><strong>${task.status === 'needs_approval' ? 'required' : approval ? 'recorded' : 'not required'}</strong></div>
    </div></section>
    <section class="detail-section"><h3>Output</h3><pre class="code-block">${esc(task.output || 'No output recorded.')}</pre></section>
    ${approval ? `<section class="detail-section"><h3>Approval context</h3><pre class="code-block">${esc(JSON.stringify(approval, null, 2))}</pre></section>` : ''}
    ${task.status === 'needs_approval' && isOwner() ? `<div class="detail-actions"><button class="button primary" type="button" data-decision="approve" data-task="${esc(task.id)}">Approve task</button><button class="button danger" type="button" data-decision="reject" data-task="${esc(task.id)}">Reject task</button></div><p class="section-note" style="margin-top:8px">Rejecting closes the task as failed. The decision is audited.</p>` : task.status === 'needs_approval' ? notice('Only the business owner can decide this approval.', 'warning', 'lock') : ''}
    <div style="margin-top:18px">${notice('The task list has no detail endpoint. This inspector uses the documented list fields and keeps no task content outside the session.', '', 'lock')}</div>`;
}

/* — Actions — */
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

async function resumeOrchestrationRun(id) {
  const button = $(`[data-orchestration-resume="${id}"]`);
  if (button) button.disabled = true;
  try {
    await api(`/api/business/orchestrations/${encodeURIComponent(id)}/resume`, {
      method: 'POST',
      headers: { 'x-csrf-token': state.me.csrfToken }
    });
    toast('Orchestration resumed.');
    await loadWorkspace();
  } catch (error) {
    if (button) button.disabled = false;
    toast(error.message);
  }
}

async function cancelOrchestrationRun(id) {
  const button = $(`[data-orchestration-cancel="${id}"]`);
  if (button) button.disabled = true;
  try {
    await api(`/api/business/orchestrations/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken },
      body: JSON.stringify({ reason: 'Cancelled from the orchestrator' })
    });
    toast('Orchestration cancelled.');
    await loadWorkspace();
  } catch (error) {
    if (button) button.disabled = false;
    toast(error.message);
  }
}

async function retryOrchestrationVerification(id) {
  const button = $(`[data-orchestration-verify="${id}"]`);
  if (button) button.disabled = true;
  try {
    await api(`/api/business/orchestrations/${encodeURIComponent(id)}/verify`, {
      method: 'POST',
      headers: { 'x-csrf-token': state.me.csrfToken }
    });
    toast('Verification retried.');
    await loadWorkspace();
  } catch (error) {
    if (button) button.disabled = false;
    toast(error.message);
  }
}

async function openOrchestration(id) {
  try {
    const payload = await api(`/api/business/orchestrations/${encodeURIComponent(id)}`);
    openInspector(orchestrationRun(payload.run, state.me?.activeBusiness?.role === 'owner' && can('ai.execute')));
  } catch (error) {
    toast(error.message);
  }
}

async function submitCommand(form) {
  const ai = state.data.ai?.ai || {};
  if (!ai.configured) return toast('The AI runtime is not connected. No task was created.');
  const prompt = $('#command-prompt').value.trim();
  const agentKey = $('#command-agent').value;
  if (!prompt) return toast('Add a directive before queueing it.');
  if (!agentKey) return toast('No enabled specialist is available.');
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
  const email = $('#auth-email').value.trim();
  const password = $('#auth-password').value;
  const error = $('#auth-error');
  const fail = (message) => { error.textContent = message; error.hidden = false; };
  error.hidden = true;
  if (!email) return fail('Add your email address.');
  if (!password) return fail('Add your password.');
  state.busy = true;
  const button = $('#auth-submit');
  button.disabled = true;
  button.textContent = 'Signing in…';
  try {
    const me = await api('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    state.me = me;
    if (!me.activeBusiness) {
      if (me.user?.platformRole === 'platform_owner') await loadPlatformWorkspace();
      else showNoWorkspace();
    } else {
      await loadWorkspace();
      if (!ROUTES.has(location.hash.replace(/^#\/?/, ''))) {
        history.replaceState(null, '', isPlatformOwner() ? '#overview' : '#command');
      }
    }
  } catch (err) {
    fail(err.message);
  } finally {
    state.busy = false;
    button.disabled = false;
    button.textContent = 'Sign in';
  }
}

async function submitInvite(event) {
  event.preventDefault();
  const button = $('#invite-submit');
  const error = $('#invite-error');
  const name = $('#invite-name').value.trim();
  const password = $('#invite-password').value;
  const confirm = $('#invite-password-confirm').value;
  const fail = (message) => { error.textContent = message; error.hidden = false; };
  error.hidden = true;
  if (!name) return fail('Add your name.');
  if (password.length < 12) return fail('Use at least 12 characters for the password.');
  if (password !== confirm) return fail('The two passwords do not match.');
  if (!state.inviteToken) return fail('This invitation link is not valid. Request a new invitation.');
  button.disabled = true;
  button.textContent = 'Activating…';
  try {
    const me = await api('/api/public/invitation/accept', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: state.inviteToken, name, password })
    });
    state.me = me;
    history.replaceState(null, '', '#command');
    await loadWorkspace();
  } catch (err) {
    fail(err.message);
  } finally {
    button.disabled = false;
    button.textContent = 'Activate workspace';
  }
}

async function reviewRequest(id, decision) {
  let note = '';
  if (decision === 'reject') {
    const input = window.prompt('Reason for rejection (optional):');
    if (input === null) return;
    note = input;
  }
  const buttons = $$(`[data-request="${id}"][data-request-decision]`);
  buttons.forEach((button) => { button.disabled = true; });
  try {
    const result = await api(`/api/owner/requests/${encodeURIComponent(id)}/review`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken },
      body: JSON.stringify({ decision, note })
    });
    if (decision === 'approve' && result.invitation) {
      if (state.me?.activeBusiness) await loadWorkspace();
      else await loadPlatformWorkspace();
      openInspector(`
        <p class="detail-kicker">Workspace approved</p>
        <div class="detail-head"><span class="glyph">${icon('check')}</span><div><h2 id="inspector-title">${esc(result.invitation.businessName)}</h2><p>${esc(result.invitation.email)}</p></div></div>
        <p class="detail-copy">The tenant is in onboarding. Send this single-use setup link to the contact email. It expires ${esc(date(result.invitation.expiresAt))} and cannot be shown again.</p>
        <section class="detail-section"><h3>Invitation link</h3><pre class="code-block">${esc(result.invitation.url)}</pre>
          <div class="detail-actions"><button class="button primary" type="button" data-copy-invite="${esc(result.invitation.url)}">Copy link</button><a class="button ghost" href="${esc(result.invitation.url)}" target="_blank" rel="noopener">Open setup</a></div>
        </section>
        <div>${notice('The workspace becomes active only after the invitation is accepted. No customer account exists yet.', '', 'lock')}</div>
      `);
      toast('Workspace approved. Send the setup link.');
    } else {
      if (state.me?.activeBusiness) await loadWorkspace();
      else await loadPlatformWorkspace();
      toast('Request rejected.');
    }
  } catch (error) {
    buttons.forEach((button) => { button.disabled = false; });
    toast(error.message);
  }
}

async function copyInvitation(url) {
  try {
    await navigator.clipboard.writeText(url);
    toast('Invitation link copied.');
  } catch {
    toast('Copy the link from the inspector.');
  }
}

async function openBusiness(id) {
  try {
    const detail = await api(`/api/owner/businesses/${encodeURIComponent(id)}`);
    const limits = await optional(`/api/owner/businesses/${encodeURIComponent(id)}/usage-limits`);
    const business = detail.business;
    const agents = detail.agents || [];
    const tasks = detail.tasks || [];
    const members = detail.members || [];
    const operational = detail.operational || {};
    const n8n = detail.n8n || { connections: [], executions: [] };
    const n8nConnection = (n8n.connections || [])[0] || null;
    const count = (bucket, status) => number(bucket?.[status] || 0);
    const failedIntegrations = (operational.integrations || []).filter((entry) => entry.status !== 'connected');
    openInspector(`
      <p class="detail-kicker">Cross-tenant admin view</p>
      <div class="detail-head"><span class="glyph">${icon('businesses')}</span><div><h2 id="inspector-title">${esc(business.name)}</h2><p>${esc(business.industry)} · ${esc(business.status)} · ${esc(business.slug)}</p></div></div>
      <section class="detail-section"><h3>Tenant</h3><div class="detail-grid">
        <div class="detail-field"><span>Status</span><strong>${statusDot(business.status === 'active' ? 'active' : business.status)}${esc(business.status)}</strong></div>
        <div class="detail-field"><span>Created</span><strong>${esc(date(business.createdAt))}</strong></div>
        <div class="detail-field"><span>Members</span><strong>${number(members.length)}</strong></div>
        <div class="detail-field"><span>Agents</span><strong>${number(agents.length)}</strong></div>
      </div></section>
      <section class="detail-section"><h3>Operational health</h3><div class="detail-grid">
        <div class="detail-field"><span>Workflow runs</span><strong>${count(operational.workflows, 'completed')} completed · ${count(operational.workflows, 'running')} running · ${count(operational.workflows, 'failed')} failed</strong></div>
        <div class="detail-field"><span>Orchestrations</span><strong>${count(operational.orchestrations, 'completed')} completed · ${count(operational.orchestrations, 'needs_approval')} waiting · ${count(operational.orchestrations, 'failed')} failed</strong></div>
        <div class="detail-field"><span>Durable jobs</span><strong>${count(operational.jobs, 'queued')} queued · ${count(operational.jobs, 'failed')} failed</strong></div>
        <div class="detail-field"><span>Integrations needing attention</span><strong>${number(failedIntegrations.length)}</strong></div>
        <div class="detail-field"><span>Stored errors</span><strong>${number((operational.errors || []).length)}</strong></div>
      </div>
      ${failedIntegrations.length ? `<div class="detail-list" style="margin-top:10px">${failedIntegrations.map((entry) => `<div class="detail-list-row"><span>${esc(entry.provider)} <small>${esc(entry.health?.note || 'No verified provider response.')}</small></span><b>${esc(entry.status)}</b></div>`).join('')}</div>` : '<p class="section-note">Every configured integration is connected or none is configured.</p>'}
      </section>
      <section class="detail-section"><h3>n8n workflows</h3>
        ${n8nConnection ? `<div class="detail-grid">
          <div class="detail-field"><span>Connection</span><strong>${statusDot(n8nConnection.status === 'connected' ? 'active' : n8nConnection.status)}${esc(n8nConnection.status)}</strong></div>
          <div class="detail-field"><span>Health</span><strong>${esc(n8nConnection.health?.note || 'No verified n8n response.')}</strong></div>
          <div class="detail-field"><span>Last checked</span><strong>${esc(n8nConnection.lastCheckedAt ? date(n8nConnection.lastCheckedAt) : 'never')}</strong></div>
          <div class="detail-field"><span>Credentials</span><strong>${n8nConnection.hasWebhookSecret ? 'webhook signed' : 'no webhook secret'} · ${n8nConnection.hasApiKey ? 'API key stored' : 'webhook only'}</strong></div>
          <div class="detail-field"><span>Recent executions</span><strong>${number((n8n.executions || []).length)} stored</strong></div>
        </div>` : '<p class="section-note">n8n is not connected for this customer.</p>'}
        <div class="detail-list" style="margin-top:10px">${(n8n.executions || []).slice(0, 6).map((execution) => `<div class="detail-list-row"><span>${esc(execution.workflowName || execution.templateKey || 'Workflow')} <small>${esc(execution.trigger || 'manual')} · ${esc(date(execution.createdAt))}</small></span><b>${esc(execution.status)}${execution.error ? ` · ${esc(String(execution.error).slice(0, 60))}` : ''}</b></div>`).join('') || '<div class="small-empty">No n8n executions stored.</div>'}</div>
      </section>
      <section class="detail-section"><h3>Agents</h3><div class="detail-list">${agents.map((agent) => { const platformPaused = Number(agent.platform_disabled || 0) === 1; return `<div class="detail-list-row owner-agent-row"><span>${esc(agent.name)} <small>${esc(agent.agent_key)}${agent.enabled ? '' : ' · tenant paused'}</small></span><span class="row-actions"><b>${platformPaused ? 'platform paused' : 'platform enabled'}</b><button class="button small ghost" type="button" data-owner-agent="${esc(agent.id)}" data-owner-business="${esc(business.id)}" data-owner-enabled="${platformPaused ? 'true' : 'false'}">${platformPaused ? 'Resume' : 'Pause'}</button></span></div>`; }).join('') || '<div class="small-empty">No agent rows.</div>'}</div></section>
      <section class="detail-section"><h3>Members</h3><div class="detail-list">${members.map((member) => `<div class="detail-list-row"><span>${esc(member.name)} <small>${esc(member.email)}</small></span><b>${esc(member.role)}</b></div>`).join('') || '<div class="small-empty">No members yet.</div>'}</div></section>
      <section class="detail-section"><h3>Activity history</h3><div class="detail-list">${(detail.activity || []).slice(0, 8).map((event) => `<div class="detail-list-row"><span>${esc(event.detail)} <small>${esc(event.kind)}</small></span><b>${esc(date(event.createdAt))}</b></div>`).join('') || '<div class="small-empty">No activity recorded.</div>'}</div></section>
      <section class="detail-section"><h3>Recent errors</h3><div class="detail-list">${(operational.errors || []).slice(0, 6).map((entry) => `<div class="detail-list-row"><span>${esc(entry.code)} <small>${esc(entry.source)}</small></span><b>${esc(String(entry.message || '').slice(0, 90))}</b></div>`).join('') || '<div class="small-empty">No stored error events.</div>'}</div></section>
      <section class="detail-section"><h3>Newest tasks</h3><div class="detail-list">${tasks.slice(0, 8).map((task) => `<div class="detail-list-row"><span>${esc(task.title)} <small>${esc(statusMeta(task.status).label)}</small></span><span class="row-actions">${task.status === 'needs_approval' ? `<button class="button small primary" type="button" data-owner-task-decision="approve" data-owner-task="${esc(task.id)}" data-owner-business="${esc(business.id)}">Approve</button><button class="button small ghost" type="button" data-owner-task-decision="reject" data-owner-task="${esc(task.id)}" data-owner-business="${esc(business.id)}">Reject</button>` : `<b>${esc(statusMeta(task.status).label)}</b>`}</span></div>`).join('') || '<div class="small-empty">No tasks stored.</div>'}</div></section>
      <section class="detail-section"><h3>Monthly usage and limits</h3>
        ${limits && !limits.__unavailable ? `<div class="fact-list">
          <div class="fact-row"><span>Tokens used this month</span><strong>${number(limits.usage?.tokens || 0)}</strong></div>
          <div class="fact-row"><span>Executions this month</span><strong>${number(limits.usage?.executions || 0)}</strong></div>
          <div class="fact-row"><span>Cost recorded</span><strong>${limits.usage?.costMicros ? `$${(limits.usage.costMicros / 1e6).toFixed(4)}` : 'none priced'}</strong></div>
        </div>
        <form data-owner-limits-form data-business="${esc(business.id)}" class="stack" style="gap:8px;margin-top:10px">
          <div class="form-row">
            <label class="field grow"><span>Monthly tokens</span><input name="monthlyTokenLimit" type="number" min="0" step="1" placeholder="No cap" value="${limits.limits?.monthlyTokenLimit ?? ''}"></label>
            <label class="field grow"><span>Monthly cost (USD)</span><input name="monthlyCostLimitUsd" type="number" min="0" step="0.01" placeholder="No cap" value="${limits.limits?.monthlyCostLimitMicros != null ? (limits.limits.monthlyCostLimitMicros / 1e6).toFixed(2) : ''}"></label>
          </div>
          <div class="form-row">
            <label class="field grow"><span>Monthly executions</span><input name="monthlyExecutionLimit" type="number" min="0" step="1" placeholder="No cap" value="${limits.limits?.monthlyExecutionLimit ?? ''}"></label>
            <label class="field grow"><span>Warning threshold (%)</span><input name="warningPercent" type="number" min="1" max="100" step="1" value="${limits.limits?.warningPercent ?? 80}"></label>
          </div>
          <div class="form-actions"><button class="button small primary" type="button" data-owner-limits-save="${esc(business.id)}">Save limits</button><span class="panel-meta">An empty field removes that cap. Every change is audited.</span></div>
        </form>` : notice(limits?.message || 'Usage limits are unavailable for this business.', 'warning')}
      </section>
      <div>${notice('Platform administrators can inspect a tenant, pause or enable agents, decide approval-gated tasks and set usage caps. Customer work is changed only through these audited controls.', '', 'lock')}</div>
    `);
  } catch (error) {
    toast(error.message);
  }
}

async function decideOwnerTask(businessId, taskId, decision) {
  try {
    await api(`/api/owner/businesses/${encodeURIComponent(businessId)}/tasks/${encodeURIComponent(taskId)}/decision`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken },
      body: JSON.stringify({ decision })
    });
    toast(decision === 'approve' ? 'Task approved.' : 'Task rejected.');
    await openBusiness(businessId);
  } catch (error) {
    toast(error.message);
  }
}

async function saveOwnerLimits(businessId) {
  const form = $(`[data-owner-limits-form][data-business="${businessId}"]`);
  const button = $(`[data-owner-limits-save="${businessId}"]`);
  if (!form) return;
  if (button) button.disabled = true;
  const raw = new FormData(form);
  const numberOrNull = (value) => (String(value || '').trim() === '' ? null : Number(value));
  const costUsd = numberOrNull(raw.get('monthlyCostLimitUsd'));
  try {
    await api(`/api/owner/businesses/${encodeURIComponent(businessId)}/usage-limits`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken },
      body: JSON.stringify({
        monthlyTokenLimit: numberOrNull(raw.get('monthlyTokenLimit')),
        monthlyCostLimitMicros: costUsd === null ? null : Math.round(costUsd * 1e6),
        monthlyExecutionLimit: numberOrNull(raw.get('monthlyExecutionLimit')),
        warningPercent: Number(raw.get('warningPercent') || 80)
      })
    });
    toast('Usage limits saved.');
    await openBusiness(businessId);
  } catch (error) {
    if (button) button.disabled = false;
    toast(error.message);
  }
}

async function setOwnerAgent(businessId, agentId, enabled) {
  try {
    await api(`/api/owner/businesses/${encodeURIComponent(businessId)}/agents/${encodeURIComponent(agentId)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken },
      body: JSON.stringify({ enabled })
    });
    toast(enabled ? 'Agent enabled.' : 'Agent paused.');
    await openBusiness(businessId);
  } catch (error) {
    toast(error.message);
  }
}

async function signOut() {
  try { await api('/api/auth/logout', { method: 'POST', headers: { 'x-csrf-token': state.me?.csrfToken || '' } }); } catch { /* the local session may already be gone */ }
  state.me = null;
  state.data = null;
  state.hasRendered = false;
  state.counted = new Set();
  state.lastSync = null;
  closeInspector();
  showAuth();
}

async function refresh() {
  const button = $('#refresh');
  if (!button || button.disabled) return;
  button.disabled = true;
  button.textContent = 'Refreshing…';
  try {
    const loaded = state.me?.activeBusiness ? await loadWorkspace() : (await loadPlatformWorkspace(), true);
    if (loaded === false) {
      toast('Workspace could not be refreshed.', 'bad');
      return;
    }
    toast('Workspace refreshed.');
  } catch (error) {
    $('#error-banner').hidden = false;
    $('#error-text').textContent = error.message;
  } finally {
    button.disabled = false;
    button.innerHTML = `${icon('refresh')} Refresh`;
  }
}

/* — Events — */
/* — Platform actions — */
function csrfJson() {
  return { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken };
}

async function connectIntegrationOAuth(provider) {
  try {
    const result = await api(`/api/business/integrations/${provider}/connect`, {
      method: 'POST', headers: csrfJson(), body: '{}'
    });
    if (result?.authorizationUrl) { location.href = result.authorizationUrl; return; }
    toast('The server returned no authorization URL.');
  } catch (error) {
    toast(error.message);
  }
}

async function submitIntegrationForm(provider, form) {
  const credentials = Object.fromEntries(new FormData(form).entries());
  try {
    const result = await api(`/api/business/integrations/${provider}/connect`, {
      method: 'POST', headers: csrfJson(), body: JSON.stringify({ credentials })
    });
    toast(result.status === 'connected' ? `${provider} verified and connected.` : `${provider} saved; health check failed: ${result.health?.note || 'unknown'}`);
    await loadWorkspace();
  } catch (error) {
    toast(error.message);
  }
}

async function checkIntegration(provider) {
  try {
    const result = await api(`/api/business/integrations/${provider}/health`, {
      method: 'POST', headers: csrfJson(), body: '{}'
    });
    toast(`${provider}: ${result.status}${result.health?.note ? ` · ${result.health.note}` : ''}`);
    await loadWorkspace();
  } catch (error) {
    toast(error.message);
  }
}

async function disconnectIntegration(provider) {
  try {
    await api(`/api/business/integrations/${provider}/disconnect`, { method: 'POST', headers: csrfJson(), body: '{}' });
    toast(`${provider} disconnected.`);
    await loadWorkspace();
  } catch (error) {
    toast(error.message);
  }
}

function readFileBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
    reader.onerror = () => reject(new Error('The file could not be read.'));
    reader.readAsDataURL(file);
  });
}

async function uploadDocument(form) {
  const file = form.querySelector('input[type="file"]')?.files?.[0];
  if (!file) { toast('Choose a file first.'); return; }
  if (file.size > 5 * 1024 * 1024) { toast('Documents are limited to 5 MB.'); return; }
  try {
    const contentBase64 = await readFileBase64(file);
    const name = String(form.elements.name?.value || '').trim() || file.name;
    const result = await api('/api/business/documents', {
      method: 'POST', headers: csrfJson(),
      body: JSON.stringify({ name, mimeType: file.type || 'text/plain', contentBase64 })
    });
    toast(`${result.document.name}: ${result.document.status}`);
    await loadWorkspace();
  } catch (error) {
    toast(error.message);
  }
}

async function deleteDocument(id) {
  try {
    await api(`/api/business/documents/${id}`, { method: 'DELETE', headers: { 'x-csrf-token': state.me.csrfToken } });
    toast('Document deleted.');
    await loadWorkspace();
  } catch (error) {
    toast(error.message);
  }
}

async function searchKnowledge(form) {
  const query = String(form.elements.query?.value || '').trim();
  const results = $('#knowledge-results');
  if (!query) { results.innerHTML = ''; return; }
  try {
    const result = await api(`/api/business/knowledge/search?q=${encodeURIComponent(query)}`);
    const memory = (result.memory || []).map((row) => `<div class="panel"><div class="panel-body"><strong>${esc(row.title)}</strong><p class="section-note">${esc(short(row.content, 240))}</p><span class="panel-meta">memory · ${esc(row.kind)}</span></div></div>`);
    const documents = (result.documents || []).map((row) => `<div class="panel"><div class="panel-body"><strong>${esc(row.name)}</strong><p class="section-note">${esc(short(row.content, 300))}</p><span class="panel-meta">document chunk ${number(row.chunk_index)}</span></div></div>`);
    results.innerHTML = [...memory, ...documents].join('') || '<div class="small-empty">No stored knowledge matches this query.</div>';
  } catch (error) {
    results.innerHTML = `<div class="small-empty">${esc(error.message)}</div>`;
  }
}

async function saveAgentConfig(form) {
  const key = form.dataset.agentKey;
  const tools = [...form.querySelectorAll('input[name="tools"]:checked')].map((input) => input.value);
  try {
    await api(`/api/business/agents/${key}`, {
      method: 'PUT', headers: csrfJson(),
      body: JSON.stringify({
        instructions: form.elements.instructions?.value || '',
        allowedTools: tools,
        enabled: Boolean(form.elements.enabled?.checked)
      })
    });
    toast(`${key} configuration saved.`);
    closeInspector();
    await loadWorkspace();
  } catch (error) {
    toast(error.message);
  }
}

async function saveN8nConnection(form) {
  try {
    const body = {
      baseUrl: form.elements.baseUrl?.value || '',
      apiKey: form.elements.apiKey?.value || '',
      webhookSecret: form.elements.webhookSecret?.value || ''
    };
    const result = await api('/api/business/n8n/connection', { method: 'POST', headers: csrfJson(), body: JSON.stringify(body) });
    state.lastN8nSecret = result.webhookSecret || null;
    toast(result.webhookSecret
      ? 'n8n saved. Copy the webhook signing secret from the panel; it is shown once.'
      : result.connection?.status === 'connected' ? 'n8n connected and verified.' : `n8n saved: ${result.connection?.health?.note || 'pending'}`);
    await loadWorkspace();
  } catch (error) {
    toast(error.message);
  }
}

async function testN8n() {
  try {
    const result = await api('/api/business/n8n/connection/test', { method: 'POST', headers: csrfJson(), body: '{}' });
    toast(result.health?.verified ? 'n8n answered the workflow API.' : `n8n: ${result.health?.note || 'unverified'}`);
    await loadWorkspace();
  } catch (error) {
    toast(error.message);
  }
}

async function disconnectN8n() {
  try {
    await api('/api/business/n8n/connection/disconnect', { method: 'POST', headers: csrfJson(), body: '{}' });
    toast('n8n disconnected.');
    await loadWorkspace();
  } catch (error) {
    toast(error.message);
  }
}

async function registerN8nWorkflow(form) {
  try {
    await api('/api/business/n8n/workflows', {
      method: 'POST', headers: csrfJson(),
      body: JSON.stringify({
        name: form.elements.name?.value || '',
        templateKey: form.elements.templateKey?.value || '',
        webhookPath: form.elements.webhookPath?.value || ''
      })
    });
    toast('Workflow registered.');
    await loadWorkspace();
  } catch (error) {
    toast(error.message);
  }
}

async function runTool(form) {
  try {
    let input = {};
    const raw = form.elements.input?.value?.trim();
    if (raw) {
      try { input = JSON.parse(raw); } catch { throw new Error('Tool input must be valid JSON.'); }
    }
    const result = await api('/api/business/tools/execute', {
      method: 'POST', headers: csrfJson(),
      body: JSON.stringify({
        agentKey: form.elements.agentKey?.value || '',
        tool: form.elements.toolName?.value || '',
        input
      })
    });
    toast(result.execution?.status === 'pending_approval'
      ? 'Write tool parked for owner approval.'
      : `Tool ${result.execution?.status || 'finished'}.`);
    await loadWorkspace();
  } catch (error) {
    toast(error.message);
  }
}

async function runN8nWorkflow(id) {
  try {
    await api(`/api/business/n8n/workflows/${id}/run`, { method: 'POST', headers: csrfJson(), body: '{}' });
    toast('Workflow queued; refreshing the execution record.');
    setTimeout(() => loadWorkspace(), 700);
  } catch (error) {
    toast(error.message);
  }
}

async function deleteN8nWorkflow(id) {
  try {
    await api(`/api/business/n8n/workflows/${id}`, { method: 'DELETE', headers: { 'x-csrf-token': state.me.csrfToken } });
    toast('Workflow mapping removed.');
    await loadWorkspace();
  } catch (error) {
    toast(error.message);
  }
}

async function listRemoteN8n() {
  const target = $('#n8n-remote-list');
  try {
    const result = await api('/api/business/n8n/workflows/remote');
    target.innerHTML = (result.workflows || []).map((workflow) => `<div class="fact-row"><span>${esc(workflow.name)}</span><strong>${esc(workflow.id)} · ${workflow.active ? 'active' : 'inactive'}</strong></div>`).join('') || '<div class="small-empty">No remote workflows returned.</div>';
  } catch (error) {
    target.innerHTML = `<div class="small-empty">${esc(error.message)}</div>`;
  }
}

function init() {
  $('#open-nav').innerHTML = icon('menu');
  $('#open-nav').setAttribute('aria-expanded', 'false');
  $('#close-nav').innerHTML = icon('close');
  $('#close-inspector').innerHTML = icon('close');
  $('#signout').innerHTML = icon('logout');
  $('#refresh').innerHTML = `${icon('refresh')} Refresh`;
  setAuthMode();

  $('#auth-form').addEventListener('submit', submitAuth);
  $('#invite-form').addEventListener('submit', submitInvite);
  $('#no-workspace-signout').addEventListener('click', signOut);
  $('#open-nav').addEventListener('click', openNav);
  $('#close-nav').addEventListener('click', () => closeNav());
  $('#nav-scrim').addEventListener('click', () => closeNav());
  $('#refresh').addEventListener('click', refresh);
  $('#signout').addEventListener('click', signOut);
  $('#retry').addEventListener('click', refresh);
  $('#close-inspector').addEventListener('click', closeInspector);
  $('#inspector-backdrop').addEventListener('click', closeInspector);

  document.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const decision = target.closest('[data-decision]');
    if (decision) { event.preventDefault(); decideTask(decision.dataset.task, decision.dataset.decision); return; }
    const resumeRun = target.closest('[data-orchestration-resume]');
    if (resumeRun) { event.preventDefault(); resumeOrchestrationRun(resumeRun.dataset.orchestrationResume); return; }
    const verifyRun = target.closest('[data-orchestration-verify]');
    if (verifyRun) { event.preventDefault(); retryOrchestrationVerification(verifyRun.dataset.orchestrationVerify); return; }
    const cancelRun = target.closest('[data-orchestration-cancel]');
    if (cancelRun) { event.preventDefault(); cancelOrchestrationRun(cancelRun.dataset.orchestrationCancel); return; }
    const openRun = target.closest('[data-orchestration-open]');
    if (openRun) { event.preventDefault(); openOrchestration(openRun.dataset.orchestrationOpen); return; }
    const integrationOauth = target.closest('[data-integration-oauth]');
    if (integrationOauth) { event.preventDefault(); connectIntegrationOAuth(integrationOauth.dataset.integrationOauth); return; }
    const integrationHealth = target.closest('[data-integration-health]');
    if (integrationHealth) { event.preventDefault(); checkIntegration(integrationHealth.dataset.integrationHealth); return; }
    const integrationDisconnect = target.closest('[data-integration-disconnect]');
    if (integrationDisconnect) { event.preventDefault(); disconnectIntegration(integrationDisconnect.dataset.integrationDisconnect); return; }
    const documentDelete = target.closest('[data-document-delete]');
    if (documentDelete) { event.preventDefault(); deleteDocument(documentDelete.dataset.documentDelete); return; }
    const n8nTest = target.closest('[data-n8n-test]');
    if (n8nTest) { event.preventDefault(); testN8n(); return; }
    const n8nDisconnect = target.closest('[data-n8n-disconnect]');
    if (n8nDisconnect) { event.preventDefault(); disconnectN8n(); return; }
    const n8nRemote = target.closest('[data-n8n-remote]');
    if (n8nRemote) { event.preventDefault(); listRemoteN8n(); return; }
    const n8nRun = target.closest('[data-n8n-run]');
    if (n8nRun) { event.preventDefault(); runN8nWorkflow(n8nRun.dataset.n8nRun); return; }
    const n8nDelete = target.closest('[data-n8n-delete]');
    if (n8nDelete) { event.preventDefault(); deleteN8nWorkflow(n8nDelete.dataset.n8nDelete); return; }
    const clientFilter = target.closest('[data-client-filter]');
    if (clientFilter) {
      event.preventDefault();
      state.clientStatus = clientFilter.dataset.clientFilter;
      $$('[data-client-filter]').forEach((button) => button.classList.toggle('active', button === clientFilter));
      applyClientFilters();
      return;
    }
    const route = target.closest('[data-route]');
    if (route) { event.preventDefault(); navigate(route.dataset.route); return; }
    const agent = target.closest('[data-agent]');
    if (agent) { event.preventDefault(); openAgent(agent.dataset.agent); return; }
    const task = target.closest('[data-task]');
    if (task) { event.preventDefault(); openTask(task.dataset.task); return; }
    const department = target.closest('[data-department]');
    if (department) {
      state.selectedDepartment = department.dataset.department;
      renderPage();
      if (window.matchMedia('(max-width: 960px)').matches) requestAnimationFrame(() => $('.grid-main > .stack')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
      return;
    }
    const businessStatus = target.closest('[data-business-status]');
    if (businessStatus) { event.preventDefault(); setBusinessStatus(businessStatus.dataset.business, businessStatus.dataset.businessStatus); return; }
    const requestDecision = target.closest('[data-request-decision]');
    if (requestDecision) { event.preventDefault(); reviewRequest(requestDecision.dataset.request, requestDecision.dataset.requestDecision); return; }
    const copyInvite = target.closest('[data-copy-invite]');
    if (copyInvite) { event.preventDefault(); copyInvitation(copyInvite.dataset.copyInvite); return; }
    const businessOpen = target.closest('[data-business-open]');
    if (businessOpen) { event.preventDefault(); openBusiness(businessOpen.dataset.businessOpen); return; }
    const limitsSave = target.closest('[data-owner-limits-save]');
    if (limitsSave) { event.preventDefault(); saveOwnerLimits(limitsSave.dataset.ownerLimitsSave); return; }
    const ownerAgent = target.closest('[data-owner-agent]');
    if (ownerAgent) { event.preventDefault(); setOwnerAgent(ownerAgent.dataset.ownerBusiness, ownerAgent.dataset.ownerAgent, ownerAgent.dataset.ownerEnabled === 'true'); return; }
    const ownerTask = target.closest('[data-owner-task-decision]');
    if (ownerTask) { event.preventDefault(); decideOwnerTask(ownerTask.dataset.ownerBusiness, ownerTask.dataset.ownerTask, ownerTask.dataset.ownerTaskDecision); return; }
    const memoryDelete = target.closest('[data-memory-delete]');
    if (memoryDelete) { event.preventDefault(); deleteMemory(memoryDelete.dataset.memoryDelete); return; }
    const workflowTemplate = target.closest('[data-workflow-template]');
    if (workflowTemplate) { event.preventDefault(); installWorkflowTemplate(workflowTemplate.dataset.workflowTemplate); return; }
    const workflowRun = target.closest('[data-workflow-run]');
    if (workflowRun) { event.preventDefault(); runWorkflow(workflowRun.dataset.workflowRun); return; }
  });

  document.addEventListener('submit', (event) => {
    if (event.target.id === 'command-form') { event.preventDefault(); submitCommand(event.target); }
    if (event.target.id === 'team-form') { event.preventDefault(); submitTeam(event.target); }
    if (event.target.id === 'settings-form') { event.preventDefault(); submitSettings(event.target); }
    if (event.target.id === 'memory-form') { event.preventDefault(); submitMemory(event.target); }
    if (event.target.id === 'orchestration-form') { event.preventDefault(); startOrchestration(event.target); }
    if (event.target.dataset.integrationForm) { event.preventDefault(); submitIntegrationForm(event.target.dataset.integrationForm, event.target); }
    if (event.target.id === 'document-form') { event.preventDefault(); uploadDocument(event.target); }
    if (event.target.id === 'knowledge-search-form') { event.preventDefault(); searchKnowledge(event.target); }
    if (event.target.id === 'agent-config-form') { event.preventDefault(); saveAgentConfig(event.target); }
    if (event.target.id === 'n8n-connection-form') { event.preventDefault(); saveN8nConnection(event.target); }
    if (event.target.id === 'n8n-workflow-form') { event.preventDefault(); registerN8nWorkflow(event.target); }
    if (event.target.id === 'tool-run-form') { event.preventDefault(); runTool(event.target); }
  });

  $('#view').addEventListener('input', (event) => {
    if (event.target.id === 'agent-search') applyAgentFilters();
    if (event.target.id === 'task-search') applyTaskFilters();
    if (event.target.id === 'memory-search') applyMemoryFilter();
    if (event.target.id === 'client-search') applyClientFilters();
  });

  $('#view').addEventListener('change', (event) => {
    if (['agent-status', 'agent-dept'].includes(event.target.id)) applyAgentFilters();
    if (event.target.id === 'task-status') applyTaskFilters();
    if (event.target.id === 'activity-kind') applyActivityFilter();
  });

  window.addEventListener('hashchange', () => {
    closeInspector();
    const inviteMatch = /(?:^|[#&?])invite=([A-Za-z0-9_-]{20,200})/.exec(location.hash);
    if (inviteMatch) {
      closeNav({ restoreFocus: false });
      openInvitation(inviteMatch[1]);
      return;
    }
    renderPage();
    closeNav({ restoreFocus: false });
  });

  let resizeFrame = 0;
  window.addEventListener('resize', () => {
    if (innerWidth > 960 && $('#app')?.classList.contains('nav-open')) closeNav({ restoreFocus: false });
    syncBodyLock();
    if (state.route !== 'agents' || resizeFrame) return;
    resizeFrame = requestAnimationFrame(() => {
      layoutNetwork();
      resizeFrame = 0;
    });
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if ($('#inspector') && !$('#inspector').hidden) closeInspector();
      else closeNav();
      return;
    }
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && event.target.id === 'command-prompt' && state.route === 'command') {
      event.preventDefault();
      $('#command-form')?.requestSubmit();
      return;
    }
    if (event.key === 'Tab' && $('#inspector') && $('#inspector').classList.contains('open')) {
      const focusables = $$('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])', $('#inspector')).filter((element) => !element.disabled && element.offsetParent !== null);
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!focusables.includes(document.activeElement)) { event.preventDefault(); first.focus(); return; }
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      return;
    }
    if (event.key === 'Tab' && $('#app')?.classList.contains('nav-open')) {
      const focusables = $$('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])', $('#sidebar')).filter((element) => !element.disabled && element.offsetParent !== null);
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
