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
  arrowUp: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  pause: '<path d="M9 5v14M15 5v14"/>',
  play: '<path d="m8 5 11 7-11 7V5Z"/>',
  send: '<path d="m22 2-7 20-4-9-9-4 20-7Z"/><path d="M22 2 11 13"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>'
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
      { id: 'bot-city', label: 'Agent City', icon: 'city' },
      { id: 'departments', label: 'Departments', icon: 'departments' }
    ]
  },
  {
    label: 'Work',
    items: [
      { id: 'tasks', label: 'Tasks', icon: 'tasks', count: 'tasks' },
      { id: 'approvals', label: 'Approvals', icon: 'approvals', count: 'approvals' },
      { id: 'leads', label: 'Potential customers', icon: 'search', count: 'leads' },
      { id: 'notifications', label: 'Notifications', icon: 'inbox', count: 'unread' },
      { id: 'automations', label: 'Automations', icon: 'workflows' },
      { id: 'workflows', label: 'Workflows', icon: 'workflows' },
      { id: 'orchestrator', label: 'Orchestrator', icon: 'orchestra' }
    ]
  },
  {
    label: 'Connections',
    items: [
      { id: 'ai-engine', label: 'AI engine', icon: 'ai' },
      { id: 'integrations', label: 'Integrations', icon: 'integrations' },
      { id: 'google-connection', label: 'Google connection', icon: 'integrations' },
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
      { id: 'customers', label: 'Customers', icon: 'team', count: 'customers' },
      { id: 'platform', label: 'Agency center', icon: 'departments' }
    ]
  },
  {
    label: 'Workforce',
    items: [
      { id: 'agents', label: 'Agents', icon: 'agents' },
      { id: 'bot-city', label: 'Agent City', icon: 'city' },
      { id: 'tasks', label: 'Tasks', icon: 'tasks', count: 'tasks' },
      { id: 'approvals', label: 'Approvals', icon: 'approvals', count: 'approvals' },
      { id: 'leads', label: 'Potential customers', icon: 'search', count: 'leads' },
      { id: 'notifications', label: 'Notifications', icon: 'inbox', count: 'unread' },
      { id: 'automations', label: 'Automations', icon: 'workflows' },
      { id: 'workflows', label: 'Workflows', icon: 'workflows' },
      { id: 'orchestrator', label: 'Orchestrator', icon: 'orchestra' }
    ]
  },
  {
    label: 'Knowledge and connections',
    items: [
      { id: 'business-brains', label: 'Business brains', icon: 'memory' },
      { id: 'integrations', label: 'Integrations', icon: 'integrations' },
      { id: 'google-connection', label: 'Google connection', icon: 'integrations' },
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
const OWNER_ROUTES = new Set(['overview', 'clients', 'customers', 'business-brains', 'platform']);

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
  customerDetail: null,
  customerDetailId: null,
  customerRemote: null,
  customerLink: null,
  customerLinkId: null,
  customerExecutionSecret: null,
  activityKind: 'all',
  hasRendered: false,
  counted: new Set(),
  lastSync: null,
  inspectorTimer: 0,
  agentFeedCursor: null,
  agentPollTimer: 0,
  pointerHeld: false,
  pointerReleasedAt: 0,
  lastN8nSecret: null,
  n8nWorkflowPayload: null,
  n8nExecutionPayload: null,
  automationDetail: null,
  n8nCenterDetail: null,
  n8nExecutionDetail: null,
  metricsSecret: null,
  schedulerSecret: null,
  pushBusy: false,
  leadStatus: 'all',
  leadQuery: '',
  selectedLeadId: null,
  leadDetail: null,
  leadDetailId: null,
  leadDetailLoading: false,
  leadDetailRequest: 0,
  leadsBusy: false,
  notificationsBusy: false,
  notificationsLoaded: false,
  notificationPollTimer: 0,
  lastUnread: null,
  pushSyncedAt: 0
};
let lastFocus = null;

class ApiError extends Error {
  constructor(message, status, code, detail = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

async function api(path, options = {}) {
  let response;
  try {
    response = await fetch(path, {
      credentials: 'include',
      ...options,
      headers: { ...(options.headers || {}) }
    });
  } catch (error) {
    throw new ApiError('Cannot reach the Avenoris API. Check your connection, reload the page and try again.', 0, 'NETWORK_ERROR');
  }
  const type = response.headers.get('content-type') || '';
  const payload = type.includes('application/json') ? await response.json().catch(() => null) : null;
  if (!response.ok) {
    if (response.status === 401 && state.me) {
      state.me = null;
      state.data = null;
      showAuth();
    }
    throw new ApiError(payload?.error?.message || payload?.message || `Request failed (${response.status})`, response.status, payload?.error?.code || payload?.code, payload?.error?.detail || null);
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
  tested: { label: 'Validated', tone: 'idle', pulse: false },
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
  return centerAgentById(id) || state.data?.botCity?.agents?.find((agent) => agent.id === id) || null;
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
    anthropic: 'Claude (Anthropic-compatible)',
    pollinations: 'Pollinations (free)',
    claude: 'Claude',
    omniroute: 'OmniRoute',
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
  clearInterval(state.notificationPollTimer);
  state.notificationPollTimer = 0;
  state.lastUnread = null;
  const inspector = $('#inspector');
  const backdrop = $('#inspector-backdrop');
  inspector.classList.remove('open');
  backdrop.classList.remove('open');
  inspector.hidden = true;
  backdrop.hidden = true;
  $('#inspector-body').innerHTML = '';
  closeNav({ restoreFocus: false });
  $('#boot').hidden = true;
  $('#app').hidden = true;
  $('#invite-view').hidden = true;
  $('#setup-view').hidden = true;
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
  $('#setup-view').hidden = true;
  $('#app').hidden = true;
  $('#no-workspace-view').hidden = false;
  document.title = 'No workspace · Avenoris';
  setTimeout(() => $('#no-workspace-title')?.focus?.(), 60);
}

function showInvite(preview, token) {
  $('#boot').hidden = true;
  $('#auth-view').hidden = true;
  $('#setup-view').hidden = true;
  $('#no-workspace-view').hidden = true;
  $('#app').hidden = true;
  $('#invite-view').hidden = false;
  state.inviteToken = token;
  state.invitePreview = preview;
  $('#invite-form').hidden = false;
  $('#invite-error').hidden = true;
  $('#invite-copy').textContent = `${preview.businessName} · ${preview.email}. Enter your name and password. If this email already has an Avenoris account, use that account's existing password.`;
  $('#invite-name').value = preview.contactName || '';
  $('#invite-submit').textContent = preview.role === 'member' ? 'Join workspace' : 'Activate workspace';
  document.title = `${preview.role === 'member' ? 'Join workspace' : 'Activate workspace'} · Avenoris`;
  setTimeout(() => $('#invite-password')?.focus(), 80);
}

async function openInvitation(token) {
  clearTimeout(state.inspectorTimer);
  const inspector = $('#inspector');
  const backdrop = $('#inspector-backdrop');
  inspector.classList.remove('open');
  backdrop.classList.remove('open');
  inspector.hidden = true;
  backdrop.hidden = true;
  $('#inspector-body').innerHTML = '';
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
    if (error.status === 401) {
      const setup = await optional('/api/setup/status').catch(() => null);
      if (setup?.needsOwner) showSetup();
      else showAuth();
    } else showBootError(error.message);
  }
}

function showSetup() {
  $('#boot').hidden = true;
  $('#auth-view').hidden = true;
  $('#invite-view').hidden = true;
  $('#no-workspace-view').hidden = true;
  $('#app').hidden = true;
  $('#setup-view').hidden = false;
  document.title = 'First owner setup · Avenoris';
  setTimeout(() => $('#setup-name')?.focus(), 80);
}

async function submitSetup(event) {
  event.preventDefault();
  const form = event.target;
  const errorBox = $('#setup-error');
  const button = $('#setup-submit');
  errorBox.hidden = true;
  const payload = {
    name: form.elements.name?.value.trim() || '',
    email: form.elements.email?.value.trim() || '',
    businessName: form.elements.businessName?.value.trim() || 'Avenoris',
    password: form.elements.password?.value || '',
    setupToken: form.elements.setupToken?.value.trim() || ''
  };
  if (payload.password.length < 12) {
    errorBox.textContent = 'Use a password of at least 12 characters.';
    errorBox.hidden = false;
    return;
  }
  button.disabled = true;
  try {
    state.me = await api('/api/setup/owner', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload)
    });
    form.reset();
    await loadWorkspace();
  } catch (error) {
    errorBox.textContent = error.message;
    errorBox.hidden = false;
    button.disabled = false;
  }
}

async function loadWorkspace() {
  if (!state.me?.activeBusiness) {
    if (isPlatformOwner()) return loadPlatformWorkspace();
    return showNoWorkspace();
  }
  try {
    const [overview, botCity, agentsRaw, tasks, activity, ai, health, agentCenter, assistantHistory] = await Promise.all([
      api('/api/business/overview'),
      api('/api/business/bot-city'),
      api('/api/business/agents'),
      api('/api/business/tasks'),
      api('/api/business/activity'),
      api('/api/business/ai/status'),
      optional('/api/health'),
      optional('/api/business/agent-center'),
      optional('/api/business/assistant/history')
    ]);
    const [usage, usageLimits, team, memory, workflows, orchestrations, integrations, documents, tools, toolExecutions, monitoring, computerSessions, n8n, n8nDiagnostics, automations, n8nCenter, vpsMetrics, errors, owner, ownerAudit, ownerRequests, ownerProposals, proposals, leadsData, notificationsData, budgetData] = await Promise.all([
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
      optional('/api/business/automations'),
      optional('/api/business/n8n/overview'),
      optional('/api/business/vps/metrics'),
      optional('/api/business/errors'),
      isPlatformOwner() ? optional('/api/owner/overview') : Promise.resolve(null),
      isPlatformOwner() ? optional('/api/owner/audit') : Promise.resolve(null),
      isPlatformOwner() ? optional('/api/owner/requests') : Promise.resolve(null),
      isPlatformOwner() ? optional('/api/owner/proposals') : Promise.resolve(null),
      optional('/api/business/proposals'),
      optional('/api/business/leads'),
      optional('/api/business/notifications'),
      optional('/api/business/ai-budget')
    ]);
    if (owner && ownerAudit && !ownerAudit.__unavailable) owner.audit = ownerAudit.audit || [];
    state.data = { overview, botCity, agentsRaw, tasks, activity, ai, health, agentCenter, assistantHistory, usage, usageLimits, team, memory, workflows, orchestrations, integrations, documents, tools, toolExecutions, monitoring, computerSessions, n8n, n8nDiagnostics, automations, n8nCenter, vpsMetrics, errors, owner, ownerRequests, ownerProposals, proposals, leads: leadsData, notifications: notificationsData, aiBudget: budgetData };
    state.lastSync = new Date();
    $('#error-banner').hidden = true;
    showApp();
    renderNav();
    renderPage();
    handleNotificationQuery();
    startNotificationPolling();
    syncPushDevice();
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

/* The OAuth callback returns to #google-connection?connected=... or ?error=... .
   Show the real result once, then remove the query so a refresh is clean. */
function showOAuthResult() {
  const raw = String(location.hash || '');
  const mark = raw.indexOf('?');
  if (mark < 0) return;
  const params = new URLSearchParams(raw.slice(mark + 1));
  const connected = params.get('connected');
  const error = params.get('error');
  if (!connected && !error) return;
  history.replaceState(null, '', `${location.pathname}${location.search}#google-connection`);
  const label = (value) => String(value || '').replaceAll('_', ' ');
  if (connected) {
    toast(`${label(connected)} connected. The provider health check must still pass before it is shown as healthy.`);
  } else if (error === 'integration_unverified') {
    toast(`${label(params.get('provider'))} token was stored, but the provider test did not pass. Nothing is shown as connected.`);
  } else if (error === 'oauth_incomplete') {
    toast('The sign-in did not return a state and code. Start the connection again.');
  } else if (error === 'oauth_state_unbound') {
    toast('This browser did not start that Google connection, or the state expired. Start it again from this browser.');
  } else if (error === 'oauth_denied') {
    toast('Google access was cancelled. No connection was created.');
  } else {
    toast(`The connection failed: ${label(error)}.`);
  }
  renderPage();
}

function showApp() {
  $('#boot').hidden = true;
  $('#auth-view').hidden = true;
  $('#invite-view').hidden = true;
  $('#setup-view').hidden = true;
  $('#no-workspace-view').hidden = true;
  $('#app').hidden = false;
  const keysButton = $('#keys-button');
  if (keysButton) keysButton.hidden = !(isPlatformOwner() || isOwner());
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
  showOAuthResult();
}

async function loadPlatformWorkspace() {
  state.data = { overview: null, botCity: null, agentsRaw: null, tasks: null, activity: null, ai: null, health: null, agentCenter: null, assistantHistory: null, usage: null, usageLimits: null, team: null, owner: null, ownerRequests: null, customers: null, agents: null, automations: null, aiBudget: null };
  showApp();
  renderNav();
  try {
    const [owner, audit, requests, proposals, customers, health, automations] = await Promise.all([
      optional('/api/owner/overview'),
      optional('/api/owner/audit'),
      optional('/api/owner/requests'),
      optional('/api/owner/proposals'),
      optional('/api/owner/customers'),
      optional('/api/health'),
      state.me?.activeBusiness ? optional('/api/business/automations') : Promise.resolve(null)
    ]);
    state.data.owner = owner;
    state.data.automations = automations;
    state.data.ownerRequests = requests;
    state.data.ownerProposals = proposals;
    state.data.customers = customers;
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
    if (item.count === 'customers') return Number(state.data?.customers?.total || 0);
    if (item.count === 'leads') return Number((state.data?.leads?.counts?.new || 0) + (state.data?.leads?.counts?.qualified || 0));
    if (item.count === 'unread') return Number(state.data?.notifications?.unread || 0);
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
  renderMobileNav();
}

function renderMobileNav() {
  const tabs = $$('[data-mobile-route]');
  if (!tabs.length) return;
  const leadCount = Number((state.data?.leads?.counts?.new || 0) + (state.data?.leads?.counts?.qualified || 0));
  const unread = Number(state.data?.notifications?.unread || 0);
  tabs.forEach((tab) => {
    const active = tab.dataset.mobileRoute === state.route;
    tab.classList.toggle('active', active);
    if (active) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  });
  const leadBadge = document.getElementById('mobile-lead-badge');
  if (leadBadge) { leadBadge.textContent = leadCount > 99 ? '99+' : String(leadCount); leadBadge.hidden = leadCount === 0; }
  const notificationBadge = document.getElementById('mobile-notification-badge');
  if (notificationBadge) { notificationBadge.textContent = unread > 99 ? '99+' : String(unread); notificationBadge.hidden = unread === 0; }
  const bellBadge = document.getElementById('bell-badge');
  if (bellBadge) { bellBadge.textContent = unread > 99 ? '99+' : String(unread); bellBadge.hidden = unread === 0; }
  const bellButton = document.getElementById('bell-button');
  if (bellButton) {
    bellButton.classList.toggle('has-unread', unread > 0);
    bellButton.setAttribute('aria-label', unread ? `Open notifications, ${unread} unread` : 'Open notifications');
  }
  state.lastUnread = unread;
}

function openLead(id) {
  if (!/^[A-Za-z0-9-]{1,64}$/.test(String(id || ''))) return;
  closeInspector();
  closeNav();
  location.hash = `leads/${id}`;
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
  const [rawRoute, rawDetail] = raw.split('/');
  let route = ROUTES.has(rawRoute) ? rawRoute : (isPlatformOwner() ? 'overview' : 'command');
  if (!state.me.activeBusiness && !OWNER_ROUTES.has(route) && route !== 'settings') route = 'overview';
  if (route === 'leads') {
    state.selectedLeadId = rawDetail && /^[A-Za-z0-9-]{1,64}$/.test(rawDetail) ? rawDetail : null;
  } else {
    state.selectedLeadId = null;
  }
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
  renderMobileNav();

  const pages = {
    overview: renderAgencyOverview,
    clients: renderClientsPage,
    customers: renderCustomersPage,
    'business-brains': renderBusinessBrainsPage,
    command: renderCommand,
    agents: renderAgentCenter,
    'bot-city': renderCityPage,
    departments: renderDepartmentsPage,
    tasks: renderTasksPage,
    approvals: renderApprovalsPage,
    leads: renderLeadsPage,
    notifications: renderNotificationsPage,
    automations: renderAutomationsPage,
    workflows: renderWorkflowsPage,
    orchestrator: renderOrchestratorPage,
    integrations: renderIntegrationsPage,
    'google-connection': renderGoogleConnectionPage,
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
    if (state.city) {
      state.city.destroy();
      state.city = null;
    }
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
  if (route === 'agents' || route === 'bot-city') startAgentPolling();
  else stopAgentPolling();
  if (route === 'leads' && state.selectedLeadId && state.leadDetailId !== state.selectedLeadId && !state.leadDetailLoading) {
    loadLeadDetail(state.selectedLeadId);
  }
  if (route === 'notifications' && !state.notificationsLoaded) {
    state.notificationsLoaded = true;
    refreshNotifications();
  } else if (route !== 'notifications') {
    state.notificationsLoaded = false;
  }
}

function afterRender() {
  updateSyncState();
  animateCounters($('#view'));
  if (state.route === 'agents') {
    layoutNetwork();
    bindNetwork();
    startAgentPolling();
  }
  if (state.route === 'bot-city') mountCity();
  if (state.route === 'leads') applyLeadFilters();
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
function walletMoney(value) {
  return `$${Number(value || 0).toFixed(2)}`;
}

function walletPanel() {
  return `<section class="panel wallet-panel" aria-live="polite">
    <div class="panel-head"><h2>Claude credit</h2><span class="panel-meta">Kunavo</span></div>
    <div class="panel-body" id="wallet-body"><p class="section-note">Reading the Kunavo balance…</p></div>
  </section>`;
}

function walletAlert(data) {
  if (!data?.ok || !data.low) return '';
  return `<div class="wallet-alert">${notice(`Claude needs credit: ${walletMoney(data.availableUsd)} USD left. New requests can fail when it reaches $0.`, 'warning', 'lock')}<a class="text-link" href="https://kunavo.com/app/billing" target="_blank" rel="noopener">Add credit in Kunavo ${icon('arrow')}</a></div>`;
}

function renderWallet() {
  const body = document.getElementById('wallet-body');
  if (!body) return;
  const data = state.wallet;
  if (!data) {
    body.innerHTML = '<p class="section-note">Reading the Kunavo balance…</p>';
    return;
  }
  const alertBox = document.getElementById('wallet-alert');
  /* A failed refresh must never leave an old low-credit warning on screen. */
  if (alertBox) alertBox.innerHTML = '';
  if (!data.ok) {
    body.innerHTML = `${notice(data.reason || 'The Kunavo balance is unavailable.', 'warning')}<button class="button secondary wide" style="margin-top:10px" type="button" data-wallet-refresh>Try again</button>`;
    return;
  }
  const spent = Number(data.usage?.monthCostUsd || 0);
  const available = Number(data.availableUsd || 0);
  const total = spent + available;
  const spentPct = total > 0 ? Math.min(100, Math.max(0, (spent / total) * 100)) : 0;
  body.innerHTML = `<div class="wallet-figure"><strong>${walletMoney(available)}</strong><span>available · ${esc(data.currency || 'USD')}</span></div>
    <div class="wallet-meter" role="img" aria-label="${walletMoney(spent)} spent this month and ${walletMoney(available)} available"><span style="width:${spentPct.toFixed(1)}%"></span></div>
    <div class="wallet-legend"><span>Spent this month <strong>${walletMoney(spent)}</strong></span><span>Alert at ${walletMoney(data.thresholdUsd)}</span></div>
    <div class="fact-list" style="margin-top:12px">
      ${data.usage?.usageAvailable === false
        ? `<div class="fact-row"><span>Usage</span><strong>Unavailable from Kunavo</strong></div>`
        : `<div class="fact-row"><span>Today</span><strong>${number(data.usage?.todayTokens || 0)} tokens · ${walletMoney(data.usage?.todayCostUsd)}</strong></div>
           <div class="fact-row"><span>This month</span><strong>${number(data.usage?.monthTokens || 0)} tokens · ${number(data.usage?.monthRequests || 0)} calls</strong></div>`}
      <div class="fact-row"><span>Auto-recharge</span><strong>${esc(data.autoRecharge || 'off')}</strong></div>
    </div>
    <p class="section-note" style="margin-top:10px">Read from Kunavo for this key, in USD. Updated ${esc(relative(data.fetchedAt))}.</p>
    <button class="button secondary wide" style="margin-top:10px" type="button" data-wallet-refresh>Refresh balance</button>`;
  if (alertBox) alertBox.innerHTML = walletAlert(data);
}

let walletRequest = null;
async function loadWallet(force = false) {
  if (walletRequest) return walletRequest;
  walletRequest = api(`/api/business/claude-wallet${force ? '?refresh=1' : ''}`)
    .then((data) => {
      state.wallet = data;
      renderWallet();
      return data;
    })
    .catch((error) => {
      state.wallet = { ok: false, reason: error.message };
      renderWallet();
      return state.wallet;
    })
    .finally(() => {
      walletRequest = null;
    });
  return walletRequest;
}

async function runFreeAgentCheck(agentId) {
  const button = document.querySelector(`[data-agent-free-check="${CSS.escape(agentId)}"]`);
  if (button) {
    button.disabled = true;
    button.textContent = 'Checking…';
  }
  try {
    const result = await api('/api/business/agents/free-check', {
      method: 'POST',
      headers: csrfJson(),
      body: JSON.stringify({ agentId }),
    });
    openInspector(`<p class="detail-kicker">Free check · no AI tokens</p>
      <div class="detail-head"><h2 id="inspector-title">${esc(result.agent?.name || 'Agent')}</h2></div>
      <p class="detail-copy">Stored state and workspace data were read. No provider was called and no tokens were used.</p>
      <section class="detail-section"><h3>Checks</h3><div class="detail-list">${(result.checks || []).map((check) => `<div class="detail-list-row"><span>${esc(check.label)}<small>${esc(check.detail)}</small></span><b>${check.ok ? 'OK' : 'Fix'}</b></div>`).join('')}</div></section>
      <p class="panel-meta">Checked ${esc(relative(result.checkedAt))} · 0 tokens</p>`);
    toast('Free check done. No provider tokens used.');
    await refreshAgentCenter({ render: false });
  } catch (error) {
    toast(error.message);
    if (button?.isConnected) {
      button.disabled = false;
      button.textContent = 'Run free check';
    }
  }
}

function assistantComposer({ label, placeholder, button, note }) {
  return `<form id="assistant-form" class="command-form">
    <div class="command-attachments" id="command-attachments" hidden></div>
    <label class="field"><span>${esc(label)}</span><textarea name="instruction" maxlength="2000" rows="2" placeholder="${esc(placeholder)}" required></textarea></label>
    <div class="form-actions command-actions">
      <button class="button secondary command-attach" id="assistant-attach" type="button">${icon('plus')} Add photo or file</button>
      <input id="assistant-files" type="file" multiple hidden accept="image/png,image/jpeg,image/webp,application/pdf,text/plain,text/markdown,text/csv,application/json">
      <button class="button primary" type="submit">${icon('send')} ${esc(button)}</button>
      <span class="panel-meta">${esc(note)}</span>
    </div>
  </form>`;
}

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
  const showWallet = state.me?.user?.platformRole === 'platform_owner';
  const chatMessages = assistantMessages().slice(-40);
  const chatUnavailable = state.data?.assistantHistory?.__unavailable;
  /* The assistant route needs the owner role, not only ai.execute. Use the
     same predicate as the agents page so a member never gets a dead form. */
  const chatReady = assistantAvailable();
  const chatPanel = panel(
    'Avenoris chat',
    chatReady ? `${esc(providerLabel(ai.provider))} · ${esc(ai.model || 'answer, delegate or plan')}` : 'inactive',
    `<div class="panel-body">
      <div class="command-thread" id="command-thread">
        ${chatUnavailable
          ? notice(state.data.assistantHistory.message || 'Conversation history is unavailable.', 'warning')
          : chatMessages.length
            ? chatMessages.map(assistantMessageRow).join('')
            : `<div class="small-empty">${esc(ai.configured
                ? 'Ask what the agents are doing, or give one instruction. The configured assistant answers from the stored workspace data and can hand the work to an agent.'
                : 'The AI engine is not connected yet. Add a provider key in Keys, then reload.')}</div>`}
      </div>
      ${chatReady
        ? assistantComposer({
            label: 'Message',
            placeholder: 'Ask what the agents do, tell one agent what to do, or add a photo.',
            button: 'Send',
            note: 'One model request per message. Up to 3 photos or files. No tool runs without your approval.',
          })
        : notice(!ai.configured
            ? 'The AI engine is not connected. Add a provider key in Keys. Nothing is sent to a provider.'
            : !can('ai.execute')
              ? 'This role cannot send instructions.'
              : 'No agent is available by server policy.', 'warning', 'lock')}
    </div>`
  );

  $('#view').innerHTML = `
    ${pageHead(`Workspace / ${business.name}`, 'Mission control', `${business.industry} · ${overview.membership?.role || 'member'} workspace · ${business.slug}`, `
      <button class="button secondary" type="button" data-route="agents">${icon('agents')} Agent center ${icon('arrow', 'arrow')}</button>
    `)}
    ${showWallet ? '<div id="wallet-alert"></div>' : ''}
    ${metrics([
      { label: 'Agents available', count: enabled.length, suffix: `/${agents.length}`, note: `${activeAgents.length} active or awaiting a decision` },
      { label: 'Open tasks', count: openTasks.length, note: `${number(counts.tasks || 0)} recorded · ${number(counts.tasksFailed || 0)} failed` },
      { label: 'Awaiting approval', count: approvalTasks.length, note: approvalTasks.length ? 'A human decision is required' : 'Approval queue clear', signal: approvalTasks.length > 0 },
      { label: 'Tokens recorded', count: overview.usage?.totalTokens || 0, note: `${number(overview.usage?.requests || 0)} provider requests` }
    ])}
    <div class="grid-main">
      <div class="stack">
        ${chatPanel}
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
        ${panel('New potential customers', leadCountLabel(), `<div class="panel-body tight">${homeLeadRows()}</div><div class="panel-foot"><button class="text-link" type="button" data-route="leads">Open potential customers ${icon('arrow')}</button><span class="panel-meta">${esc(leadSourceLabel())}</span></div>`)}
      </div>

      <div class="stack">
        ${showWallet ? walletPanel() : ''}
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
        ${panel('Notifications', notificationCountLabel(), `<div class="panel-body tight">${homeNotificationRows()}</div><div class="panel-foot"><button class="text-link" type="button" data-route="notifications">Open notifications ${icon('arrow')}</button><span class="panel-meta">${esc(notificationDeliveryLabel())}</span></div>`)}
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
  if (showWallet) {
    renderWallet();
    loadWallet();
  }
}

function connectedIntegrationCount() {
  return Number(state.data?.overview?.counts?.integrationsConnected || 0);
}

/* — Agent center — */
function agentCenterData() {
  const center = state.data?.agentCenter;
  return center && !center.__unavailable ? center : null;
}

function agentCenterAgents() {
  return agentCenterData()?.agents || [];
}

function centerAgentById(id) {
  return agentCenterAgents().find((agent) => agent.id === id) || null;
}

function centerAgentByKey(key) {
  return agentCenterAgents().find((agent) => agent.key === key) || null;
}

function assistantMessages() {
  const envelope = state.data?.assistantHistory;
  return envelope && !envelope.__unavailable ? envelope.messages || [] : [];
}

function assistantAvailable() {
  const ai = state.data?.ai?.ai || {};
  /* The chat can answer and plan without a single enabled specialist. Requiring
     an enabled agent hid the chat whenever the Agent Center was unavailable or
     every agent was paused. Delegation to a paused agent still fails honestly. */
  return Boolean(ai.configured) && isOwner() && can('ai.execute');
}

function stageLabel(stage) {
  return String(stage || 'event').replaceAll('.', ' · ').replaceAll('_', ' ');
}

function feedRow(event) {
  const agent = centerAgentByKey(event.agentKey);
  const meta = statusMeta(event.status === 'waiting' ? 'queued' : event.status);
  return `<div class="feed-row">
    <span class="feed-time mono">${esc(timeFormat.format(new Date(event.createdAt)))}</span>
    <span class="feed-mark"><span class="status-dot ${meta.tone}" aria-hidden="true"></span></span>
    <span class="feed-main">
      <span class="feed-head"><strong>${esc(agent?.name || event.agentKey || 'Agent')}</strong><span class="feed-stage">${esc(stageLabel(event.stage))}</span></span>
      <span class="feed-detail">${esc(event.detail || 'No detail recorded.')}</span>
    </span>
    ${event.taskId ? `<button class="text-link feed-task" type="button" data-task="${esc(event.taskId)}">Task ${icon('chevron')}</button>` : ''}
  </div>`;
}

function agentRosterRow(agent) {
  const meta = statusMeta(agent.status);
  const model = agent.model?.name || 'Platform default';
  const today = agent.maxDailyTasks ? `${number(agent.dailyTaskCount)} / ${number(agent.maxDailyTasks)}` : number(agent.dailyTaskCount);
  return `<button class="agent-row" type="button" data-agent="${esc(agent.id)}" data-name="${esc(`${agent.name} ${agent.role || ''} ${agent.key} ${agent.permissionLabel || ''}`.toLowerCase())}" data-status="${esc(agent.status)}">
    <span class="agent-row-identity">${agentGlyph(agent)}<span class="agent-row-copy"><strong>${esc(agent.name)}</strong><span>${esc(agent.role || 'Specialist')}${agent.custom ? ' · custom' : ' · platform'}</span></span></span>
    <span class="agent-row-state"><span class="status-line">${statusDot(agent.status)}${esc(meta.label)}</span><span>${esc(agent.currentTask?.stage ? stageLabel(agent.currentTask.stage) : agent.enabled ? 'Ready for work' : 'Not available')}</span></span>
    <span class="agent-row-task">${esc(agent.currentTask?.title || 'No active task')}</span>
    <span class="agent-row-meta">${esc(agent.permissionLabel)}</span>
    <span class="agent-row-meta mono" title="${esc(agent.model?.name || 'Provider default')}">${esc(short(model, 24))}</span>
    <span class="agent-row-today mono">${esc(today)}</span>
    <span class="list-chevron">${icon('chevron')}</span>
  </button>`;
}

function assistantMessageRow(message) {
  const isUser = message.role === 'user';
  const raw = String(message.content || '');
  const match = /\n\nAttachments: ([^\n]+)$/.exec(raw);
  const content = match ? raw.slice(0, match.index) : raw;
  const files = match ? match[1].split(', ').slice(0, 3) : [];
  return `<div class="command-message ${isUser ? 'user' : 'assistant'}${message.pending ? ' is-pending' : ''}">
    <span class="command-role">${esc(isUser ? 'Operator' : 'Avenoris')}${message.mode && !isUser ? ` · ${esc(message.mode)}` : ''}${message.status === 'failed' ? ' · failed' : ''}</span>
    <p>${esc(content)}</p>
    ${files.length ? `<span class="command-attachment-list">${files.map((name) => `<span class="command-attachment-chip">${esc(name)}</span>`).join('')}</span>` : ''}
    <span class="command-meta">${esc(relative(message.createdAt))}${message.agentKey ? ` · ${esc(message.agentKey)}` : ''}${message.taskId ? ' · task created' : ''}</span>
    ${message.taskId ? `<button class="text-link" type="button" data-task="${esc(message.taskId)}">Inspect task ${icon('chevron')}</button>` : ''}
  </div>`;
}

function chatFiles() {
  if (!Array.isArray(state.chatFiles)) state.chatFiles = [];
  return state.chatFiles;
}

function fileSizeLabel(bytes) {
  const size = Number(bytes) || 0;
  return size >= 1048576 ? `${(size / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(size / 1024))} KB`;
}

function renderChatFiles() {
  const box = document.getElementById('command-attachments');
  if (!box) return;
  const files = chatFiles();
  box.hidden = files.length === 0;
  box.innerHTML = files
    .map((file, index) => `<span class="command-attachment">
      ${file.preview && file.preview.startsWith('data:image/jpeg;base64,') ? `<img src="${esc(file.preview)}" alt="">` : ''}
      <span class="command-attachment-copy"><strong>${esc(file.name)}</strong><span>${esc(fileSizeLabel(file.bytes))}${file.kind === 'image' ? ' · photo' : ''}</span></span>
      <button class="command-attachment-remove" type="button" data-remove-attachment="${index}" aria-label="Remove ${esc(file.name)}">×</button>
    </span>`)
    .join('');
}

function readChatFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`${file.name} could not be read.`));
    reader.readAsDataURL(file);
  });
}

async function compressChatImage(file) {
  if (file.size > 15 * 1024 * 1024) throw new Error('This photo is larger than 15 MB.');
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new Error(`${file.name} is not a readable photo.`);
  const max = 1200;
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  if (typeof bitmap.close === 'function') bitmap.close();
  let dataUrl = canvas.toDataURL('image/jpeg', 0.82);
  if (dataUrl.length > 760000) dataUrl = canvas.toDataURL('image/jpeg', 0.6);
  return dataUrl;
}

async function prepareChatFile(file) {
  const name = String(file.name || 'attachment').slice(0, 120);
  const mime = String(file.type || '').toLowerCase();
  if (['image/png', 'image/jpeg', 'image/webp'].includes(mime)) {
    const dataUrl = await compressChatImage(file);
    const data = dataUrl.split(',')[1] || '';
    if (data.length > 820000) throw new Error(`${name} is too large after compression.`);
    return { name, mimeType: 'image/jpeg', kind: 'image', bytes: Math.round(data.length * 0.75), data, preview: dataUrl };
  }
  const extension = (/\.([a-z0-9]+)$/i.exec(name) || [])[1]?.toLowerCase() || '';
  const mimeByExtension = { pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json' };
  const mimeType = mimeByExtension[extension] || mime;
  if (!Object.values(mimeByExtension).includes(mimeType)) {
    throw new Error(`${name}: add a photo, PDF, TXT, MD, CSV or JSON file.`);
  }
  if (file.size > 1.2 * 1024 * 1024) throw new Error(`${name} is larger than 1.2 MB.`);
  const dataUrl = await readChatFile(file);
  return { name, mimeType, kind: mimeType === 'application/pdf' ? 'file' : 'text', bytes: file.size, data: dataUrl.split(',')[1] || '', preview: '' };
}

async function addChatFiles(list) {
  const selected = Array.from(list || []);
  if (!selected.length) return;
  const files = chatFiles();
  if (files.length + selected.length > 3) return toast('Add at most 3 photos or files to one message.');
  for (const file of selected) {
    try {
      const prepared = await prepareChatFile(file);
      if (prepared.kind === 'image' && files.filter((entry) => entry.kind === 'image').length >= 2) {
        toast('Add at most 2 photos to one message.');
        continue;
      }
      files.push(prepared);
    } catch (error) {
      toast(error.message);
    }
  }
  renderChatFiles();
}

function appendChatMessage(message) {
  const thread = document.getElementById('command-thread');
  if (!thread) return null;
  thread.querySelector('.small-empty')?.remove();
  const holder = document.createElement('div');
  holder.innerHTML = assistantMessageRow(message);
  const node = holder.firstElementChild;
  thread.append(node);
  thread.scrollTop = thread.scrollHeight;
  return node;
}

function rememberChatMessage(message) {
  const envelope = state.data?.assistantHistory;
  if (!envelope || envelope.__unavailable) return;
  envelope.messages = Array.isArray(envelope.messages) ? envelope.messages : [];
  envelope.messages.push(message);
  if (envelope.messages.length > 60) envelope.messages = envelope.messages.slice(-60);
}

async function uploadChatFiles() {
  const files = chatFiles();
  const results = await Promise.all(
    files.map((file) =>
      api('/api/business/assistant/attachments', {
        method: 'POST',
        headers: csrfJson(),
        body: JSON.stringify({ name: file.name, mimeType: file.mimeType, data: file.data }),
      }),
    ),
  );
  const ids = results.map((result) => result?.attachment?.id).filter(Boolean);
  if (ids.length !== files.length) throw new Error('An attachment was not stored. Add it again.');
  return ids;
}

function renderAgentCenter() {
  const center = agentCenterData();
  if (!center) {
    const envelope = state.data?.agentCenter;
    $('#view').innerHTML = `${pageHead('Workspace / AI agents', 'Agent center', 'Stored agent profiles, execution events and task controls.')}
      ${notice(envelope?.message || 'The Agent Center API is unavailable for this workspace. Apply migration 0010 and reload.', 'warning')}`;
    return;
  }
  const agents = center.agents || [];
  const active = agents.filter((agent) => agent.status === 'working');
  const waiting = agents.filter((agent) => agent.status === 'attention');
  const enabled = agents.filter((agent) => agent.enabled);
  const paused = agents.filter((agent) => !agent.enabled);
  const custom = agents.filter((agent) => agent.custom);
  const tasksToday = agents.reduce((sum, agent) => sum + Number(agent.dailyTaskCount || 0), 0);
  const ai = state.data?.ai?.ai || {};
  const canManage = isOwner();
  const ready = assistantAvailable();
  const recentEvents = center.recentEvents || [];
  if (!state.agentFeedCursor && recentEvents.length) state.agentFeedCursor = recentEvents[0].cursor || recentEvents[0].createdAt;
  const historyUnavailable = state.data?.assistantHistory?.__unavailable;
  const messages = assistantMessages().slice(-8);
  $('#view').innerHTML = `
    ${pageHead('Workspace / AI agents', 'Agent center', 'Create, configure and run the tenant workforce. Every status, event and result below comes from a stored row; no activity is simulated.', `
      ${canManage ? `<button class="button secondary" type="button" data-agent-new>${icon('plus')} New agent</button>` : ''}
      <span class="head-meta">${enabled.length} of ${agents.length} available</span>
    `)}
    ${workforceSwitch(center)}
    ${metrics([
      { label: 'On duty', count: enabled.length, suffix: `/${agents.length}`, note: `${custom.length} custom · ${paused.length} paused` },
      { label: 'Running now', count: active.length, note: active.length ? active.map((agent) => agent.name).join(', ') : 'No stored task is running', signal: active.length > 0 },
      { label: 'Awaiting a decision', count: waiting.length, note: waiting.length ? 'Approval or platform policy' : 'No approval waiting', signal: waiting.length > 0 },
      { label: 'Tasks today', count: tasksToday, note: 'Across every agent in this tenant' }
    ])}
    <div class="grid-main">
      <div class="stack">
        ${panel('Avenoris command', ready ? 'one instruction, one classified plan' : 'inactive', `<div class="panel-body">
          <div class="command-thread" id="command-thread">
            ${historyUnavailable ? notice(state.data.assistantHistory.message || 'Conversation history is unavailable.', 'warning') : messages.length ? messages.map(assistantMessageRow).join('') : `<div class="small-empty">${esc(ai.configured ? 'No instruction has been stored yet. The command layer can answer, delegate to one specialist or ask the orchestrator for a plan.' : 'The AI engine is not connected. No instruction can be classified and no work will start.')}</div>`}
          </div>
          ${ready ? assistantComposer({
            label: 'Instruction',
            placeholder: 'Describe the outcome, or add a photo or file for context.',
            button: 'Send instruction',
            note: 'One classified request. Up to 3 photos or files. No external action runs without approval.',
          }) : `<div class="command-disabled">${notice(!ai.configured ? 'The AI engine is not connected. Nothing will be sent to a provider.' : !isOwner() ? 'Only the business owner can give instructions.' : !can('ai.execute') ? 'This role cannot execute AI work.' : 'The command layer is unavailable.', 'warning', 'lock')}</div>`}
          ${active.length || waiting.length ? `<p class="section-note">${active.length ? `${plural(active.length, 'agent')} working.` : ''} ${waiting.length ? `${plural(waiting.length, 'agent')} waiting for a human decision.` : ''}</p>` : ''}
        </div>`) }
        <section class="panel">
          <div class="panel-head"><h2>Agent roster</h2><span class="panel-meta">${agents.length} agents · stored profiles</span></div>
          <div class="agent-toolbar">
            <label class="agent-search">${icon('search')}<input id="agent-search" type="search" placeholder="Search agents" value="${esc(state.agentQuery)}" aria-label="Search agents"></label>
            <select id="agent-status" class="agent-status-select" aria-label="Filter agents by status">
              <option value="all">All statuses</option>
              ${['working', 'attention', 'idle', 'paused'].map((value) => `<option value="${value}"${state.agentStatus === value ? ' selected' : ''}>${esc(statusMeta(value).label)}</option>`).join('')}
            </select>
            <span class="toolbar-count" id="agent-count">${agents.length} agents</span>
          </div>
          <div class="agent-table-head" aria-hidden="true"><span>Agent</span><span>State</span><span>Current task</span><span>Permission</span><span>Model</span><span>Today</span><span></span></div>
          <div class="agent-table" id="agent-grid">${agents.map(agentRosterRow).join('')}</div>
          <div id="agent-empty" hidden>${empty('No agent matches', 'Change the search or status filter.', 'search')}</div>
          <div class="panel-foot"><span class="panel-meta">Open an agent for instructions, tools, limits and task history</span><span class="panel-meta">Platform policy always wins</span></div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>Execution feed</h2><span class="panel-meta" id="agent-feed-state">polling stored events</span></div>
          <div class="feed" id="agent-feed">${recentEvents.length ? recentEvents.slice(0, 20).map(feedRow).join('') : `<div class="panel-body">${empty('No execution event yet', 'Events appear only when an agent receives or runs a real task.', 'activity')}</div>`}</div>
        </section>
      </div>
      <div class="stack">
        ${panel('Workforce', 'server policy', `<div class="panel-body"><div class="fact-list">
          <div class="fact-row"><span>Provisioned</span><strong>${number(agents.length)} / ${number(center.limits?.maxAgents || 24)}</strong></div>
          <div class="fact-row"><span>Custom agents</span><strong>${number(custom.length)} / ${number(center.limits?.maxCustomAgents || 12)}</strong></div>
          <div class="fact-row"><span>Available</span><strong>${number(enabled.length)}</strong></div>
          <div class="fact-row"><span>Paused</span><strong>${number(paused.length)}</strong></div>
          <div class="fact-row"><span>Events stored</span><strong>${number(recentEvents.length)}</strong></div>
        </div></div>`)}
        ${panel('Runtime', ai.configured ? 'configured' : 'not connected', `<div class="panel-body"><div class="fact-list">
          <div class="fact-row"><span>Provider</span><strong>${esc(providerLabel(ai.provider))}</strong></div>
          <div class="fact-row"><span>Model</span><strong title="${esc(ai.model || '')}">${esc(short(ai.model || '—', 28))}</strong></div>
          <div class="fact-row"><span>Execution</span><strong>${esc(ai.executionMode || 'disabled')}</strong></div>
          <div class="fact-row"><span>Credential</span><strong>${esc(ai.credentialSource || 'absent')}</strong></div>
        </div>${notice(ai.configured ? 'An agent task uses this server-side provider. Per-agent model overrides apply only when allowlisted.' : 'No provider credential is present. Assigning a task is disabled, so no credits can be spent.', ai.configured ? '' : 'warning')}</div>`)}
        ${panel('Execution boundary', 'enforced server-side', `<div class="panel-body"><p class="section-note" style="margin:0">Agents work inside a permission ceiling and a fixed tool catalog. Write actions park for owner approval. Cancellation of a running provider call takes effect at the next execution boundary; the interface never claims an immediate stop.</p></div>`)}
      </div>
    </div>`;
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
  state.agentQuery = query;
  state.agentStatus = status;
  let visible = 0;
  $$('#agent-grid .agent-row').forEach((row) => {
    const matches = (!query || row.dataset.name.includes(query)) && (status === 'all' || row.dataset.status === status);
    row.hidden = !matches;
    if (matches) visible += 1;
  });
  const total = $$('#agent-grid .agent-row').length;
  const count = $('#agent-count');
  if (count) count.textContent = `${visible} of ${total} agents`;
  const emptyState = $('#agent-empty');
  if (emptyState) emptyState.hidden = visible > 0;
}

/* — Agent City — */
const CITY_TONES = {
  command: { top: '#c9895c', left: '#966141', right: '#825236' },
  intelligence: { top: '#7fa293', left: '#59776b', right: '#4a655a' },
  growth: { top: '#c2a074', left: '#93764e', right: '#7e6443' },
  operations: { top: '#9c9b8d', left: '#727269', right: '#62625a' },
  customer: { top: '#8ba1b5', left: '#647c90', right: '#556b7e' },
  technology: { top: '#a091b2', left: '#746a85', right: '#645b73' },
  custom: { top: '#ab9f8d', left: '#7b7162', right: '#6a6154' }
};

function cityDepartment(agent) {
  return DEPARTMENTS.find((department) => department.keys.includes(agent.key)) || null;
}

function cityTone(agent) {
  return CITY_TONES[cityDepartment(agent)?.id || 'custom'] || CITY_TONES.custom;
}

/* Isometric projection. A stored agent gets a fixed plot; nothing moves on its
   own. The lamp is the only animated part and it is lit only by a real status. */
function cityPoint(u, v) {
  return [(u - v) * 30, (u + v) * 15];
}

function cityPolygon(points) {
  return points.map(([x, y]) => `${Math.round(x)},${Math.round(y)}`).join(' ');
}

function cityWindows(cx, baseY, hw, hd, height, lit) {
  const windows = [];
  const fill = lit ? '#f0c18c' : '#2b2620';
  for (let row = 0; row < 3; row += 1) {
    const lift = height * (0.14 + row * 0.2);
    const tall = Math.max(4, height * 0.09);
    for (let column = 0; column < 3; column += 1) {
      const t0 = 0.16 + column * 0.25;
      const t1 = t0 + 0.12;
      const x0 = cx + hw * t1;
      const y0 = baseY + hd * (1 - t1) - lift;
      const x1 = cx + hw * t0;
      const y1 = baseY + hd * (1 - t0) - lift;
      windows.push(`<polygon points="${cityPolygon([[x1, y1], [x0, y0], [x0, y0 - tall], [x1, y1 - tall]])}" fill="${fill}" opacity="${lit ? 0.92 : 0.8}"/>`);
    }
    for (let column = 0; column < 2; column += 1) {
      const t0 = 0.18 + column * 0.34;
      const t1 = t0 + 0.16;
      const x0 = cx - hw + hw * t0;
      const y0 = baseY + hd * t0 - lift;
      const x1 = cx - hw + hw * t1;
      const y1 = baseY + hd * t1 - lift;
      windows.push(`<polygon points="${cityPolygon([[x0, y0], [x1, y1], [x1, y1 - tall], [x0, y0 - tall]])}" fill="${fill}" opacity="${lit ? 0.8 : 0.7}"/>`);
    }
  }
  return windows.join('');
}

function cityHeight(agent, slot) {
  return 50 + ((slot * 13) % 34) + (agent.key === 'assistant' ? 26 : 0);
}

function cityBuilding(agent, slot) {
  const columns = 4;
  const column = slot % columns;
  const row = Math.floor(slot / columns);
  const [cx, baseY] = cityPoint(column * 3, row * 3);
  const tone = cityTone(agent);
  const hw = 26;
  const hd = 13;
  const height = cityHeight(agent, slot);
  const top = baseY - height;
  const running = agent.status === 'working';
  const attention = agent.status === 'attention';
  const lit = running || attention;
  const paused = !agent.enabled;
  const name = esc(agent.name || agent.key || 'Agent');
  const status = esc(statusMeta(agent.status).label);
  const task = agent.currentTask?.title ? esc(short(agent.currentTask.title, 22)) : '';
  const caption = task ? `${status} · ${task}` : status;
  const lamp = running ? ' live' : attention ? ' attention' : '';
  return `<g class="city-building${paused ? ' is-paused' : ''}${running ? ' is-running' : ''}" tabindex="0" role="button" data-agent="${esc(agent.id)}" aria-label="${name}, ${status}">
    <ellipse cx="${cx}" cy="${baseY + hd + 2}" rx="${hw + 6}" ry="${hd + 3}" fill="rgba(0,0,0,.3)"/>
    <polygon points="${cityPolygon([[cx - hw, baseY], [cx, baseY + hd], [cx, top + hd], [cx - hw, top]])}" fill="${tone.left}" stroke="rgba(0,0,0,.22)" stroke-width="1"/>
    <polygon points="${cityPolygon([[cx, baseY + hd], [cx + hw, baseY], [cx + hw, top], [cx, top + hd]])}" fill="${tone.right}" stroke="rgba(0,0,0,.22)" stroke-width="1"/>
    <polygon class="city-roof" points="${cityPolygon([[cx, top - hd], [cx + hw, top], [cx, top + hd], [cx - hw, top]])}" fill="${tone.top}" stroke="rgba(0,0,0,.22)" stroke-width="1"/>
    ${cityWindows(cx, baseY, hw, hd, height, lit)}
    <circle class="city-lamp${lamp}" cx="${cx}" cy="${top - 1}" r="4.5"/>
    ${lit ? `<circle class="city-lamp-glow" cx="${cx}" cy="${top - 1}" r="10"/>` : ''}
    ${agent.key === 'assistant' ? `<line x1="${cx}" y1="${top - hd}" x2="${cx}" y2="${top - hd - 16}" stroke="#b7a894" stroke-width="1.5"/><text class="city-mark" x="${cx}" y="${top - hd - 20}" text-anchor="middle">A</text>` : ''}
  </g>`;
}

/* Every label is drawn after every building, on a plate, so a front building
   can never cover the name of the agent behind it. */
function cityLabel(agent, slot) {
  const columns = 4;
  const column = slot % columns;
  const row = Math.floor(slot / columns);
  const [cx, baseY] = cityPoint(column * 3, row * 3);
  const name = agent.name || agent.key || 'Agent';
  const status = statusMeta(agent.status).label;
  const task = agent.currentTask?.title ? short(agent.currentTask.title, 20) : '';
  const caption = task ? `${status} · ${task}` : status;
  const top = baseY - cityHeight(agent, slot);
  const plateY = top - 13 - 46 - (agent.key === 'assistant' ? 24 : 0);
  const width = Math.max(74, Math.min(170, Math.max(name.length, caption.length) * 5.8 + 18));
  return `<g class="city-labels" aria-hidden="true">
    <rect x="${Math.round(cx - width / 2)}" y="${plateY}" width="${Math.round(width)}" height="30" rx="5" fill="#141210" fill-opacity=".86" stroke="#2f2a24"/>
    <text class="city-label" x="${cx}" y="${plateY + 14}" text-anchor="middle">${esc(name)}</text>
    <text class="city-sub" x="${cx}" y="${plateY + 26}" text-anchor="middle">${esc(caption)}</text>
  </g>`;
}

function cityTree(u, v, scale = 1) {
  const [x, y] = cityPoint(u, v);
  return `<g class="city-tree" aria-hidden="true">
    <ellipse cx="${x}" cy="${y + 2}" rx="${9 * scale}" ry="${4 * scale}" fill="rgba(0,0,0,.28)"/>
    <rect x="${x - 1}" y="${y - 12 * scale}" width="2" height="${12 * scale}" fill="#5b5044"/>
    <circle cx="${x}" cy="${y - 17 * scale}" r="${7 * scale}" fill="#5d7a62"/>
    <circle cx="${x - 4 * scale}" cy="${y - 13 * scale}" r="${4 * scale}" fill="#6f8d73"/>
  </g>`;
}

function cityScene(agents) {
  const columns = 4;
  const rows = Math.max(1, Math.ceil(Math.max(agents.length, 1) / columns));
  const minU = -1.1;
  const minV = -1.1;
  const maxU = (columns - 1) * 3 + 3.2;
  const maxV = (rows - 1) * 3 + 3.2;
  const corners = [cityPoint(minU, minV), cityPoint(maxU, minV), cityPoint(maxU, maxV), cityPoint(minU, maxV)];
  const xs = corners.map((point) => point[0]);
  const ys = corners.map((point) => point[1]);
  let minX = Math.min(...xs) - 16;
  let maxX = Math.max(...xs) + 16;
  let minY = Math.min(...ys) - 16;
  let maxY = Math.max(...ys) + 16;
  agents.forEach((agent, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const [cx, baseY] = cityPoint(column * 3, row * 3);
    const top = baseY - cityHeight(agent, index);
    minX = Math.min(minX, cx - 34);
    maxX = Math.max(maxX, cx + 34);
    minY = Math.min(minY, top - (agent.key === 'assistant' ? 92 : 68));
    maxY = Math.max(maxY, baseY + 22);
  });
  const roadAcross = [cityPoint(minU, 1.45), cityPoint(maxU, 1.45)];
  const roadDown = [cityPoint(1.45, minV), cityPoint(1.45, maxV)];
  return `<svg class="city-map" viewBox="${Math.round(minX)} ${Math.round(minY)} ${Math.round(maxX - minX)} ${Math.round(maxY - minY)}" role="group" aria-label="Isometric Agent City. Each building is one agent. Open a building to inspect that agent.">
    <polygon points="${cityPolygon(corners)}" fill="#181512" stroke="#2b2620" stroke-width="1.5"/>
    <line x1="${roadAcross[0][0]}" y1="${roadAcross[0][1]}" x2="${roadAcross[1][0]}" y2="${roadAcross[1][1]}" stroke="#332d26" stroke-width="7" stroke-linecap="round"/>
    <line x1="${roadDown[0][0]}" y1="${roadDown[0][1]}" x2="${roadDown[1][0]}" y2="${roadDown[1][1]}" stroke="#332d26" stroke-width="7" stroke-linecap="round"/>
    <line x1="${roadAcross[0][0]}" y1="${roadAcross[0][1]}" x2="${roadAcross[1][0]}" y2="${roadAcross[1][1]}" stroke="#4a4036" stroke-width="1.2" stroke-dasharray="7 9"/>
    <line x1="${roadDown[0][0]}" y1="${roadDown[0][1]}" x2="${roadDown[1][0]}" y2="${roadDown[1][1]}" stroke="#4a4036" stroke-width="1.2" stroke-dasharray="7 9"/>
    ${cityTree(minU + 0.35, maxV - 0.2, 0.9)}
    ${cityTree(maxU - 0.25, minV + 0.35, 1.05)}
    ${cityTree(maxU - 0.45, maxV - 0.25, 0.95)}
    ${agents.map((agent, index) => cityBuilding(agent, index)).join('')}
    ${agents.map((agent, index) => cityLabel(agent, index)).join('')}
  </svg>`;
}

function workforceSwitch(center) {
  const workspace = center?.workspace;
  const canManage = isOwner();
  if (!workspace) {
    return `<section class="workforce-switch" aria-label="Agent workforce switch">
      <div class="workforce-copy">
        <span class="workforce-title">${icon('agents')} Agent workforce</span>
        <p>The Agent Center API is unavailable, so the switch cannot report or change the stored agents.</p>
      </div>
    </section>`;
  }
  const on = workspace.state === 'on';
  const switchable = Number(workspace.agentsSwitchable || 0);
  const onCount = Number(workspace.agentsOn || 0);
  return `<section class="workforce-switch${on ? ' is-on' : ''}" aria-label="Agent workforce switch">
    <div class="workforce-copy">
      <span class="workforce-title">${icon('agents')} Agent workforce</span>
      <p>${workspace.state === 'unavailable'
        ? 'No agent can be switched on. Every stored agent is paused by platform policy.'
        : on
          ? `${number(onCount)} of ${number(switchable)} agents can take work. Runs already in flight keep their own snapshot.`
          : 'No agent can take work while the switch is off. The chat still answers questions.'}</p>
    </div>
    <button class="power-switch" type="button" role="switch" aria-checked="${on}" data-workforce-toggle data-enabled="${on ? 'false' : 'true'}" ${canManage && switchable ? '' : 'disabled'} ${canManage ? '' : 'title="Only the business owner can switch the workforce"'}>
      <span class="power-track" aria-hidden="true"><span class="power-thumb"></span></span>
      <span class="power-text">${on ? 'Turn all off' : 'Turn all on'}</span>
    </button>
  </section>`;
}

function citySignature(agents) {
  return (agents || []).map((agent) => `${agent.key}:${agent.status}:${agent.enabled ? 1 : 0}:${agent.currentTask?.id || ''}`).join('|');
}

function cityRosterRow(agent) {
  const meta = statusMeta(agent.status);
  return `<div class="city-roster-row">
    <span class="city-roster-name">${agentGlyph(agent)}<span><strong>${esc(agent.name)}</strong><span>${esc(agent.role || cityDepartment(agent)?.name || 'Specialist')}</span></span></span>
    <span class="city-roster-task">${esc(agent.currentTask?.title || (agent.enabled ? 'Ready for work' : 'Not available'))}</span>
    <span class="status-line">${statusDot(agent.status)}${esc(meta.label)}</span>
    <button class="switch-mini${agent.enabled ? ' is-on' : ''}" type="button" role="switch" aria-checked="${agent.enabled}" data-agent-toggle="${esc(agent.key)}" data-agent-action="${agent.enabled ? 'pause' : 'resume'}" ${agent.platformPaused || !isOwner() ? 'disabled' : ''} aria-label="Switch ${esc(agent.name)} ${agent.enabled ? 'off' : 'on'}">
      <span class="switch-mini-track" aria-hidden="true"><span class="switch-mini-thumb"></span></span>
      <span class="switch-mini-text">${agent.enabled ? 'On' : 'Off'}</span>
    </button>
    <button class="text-link" type="button" data-agent="${esc(agent.id)}" aria-label="Open ${esc(agent.name)}">Open ${icon('chevron')}</button>
  </div>`;
}

function renderCityPage() {
  const { activity, botCity } = state.data;
  const center = agentCenterData();
  const agents = agentCenterAgents().length ? agentCenterAgents() : (botCity?.agents || []);
  const enabled = agents.filter((agent) => agent.enabled);
  const running = agents.filter((agent) => agent.status === 'working');
  state.citySignature = citySignature(agents);
  $('#view').innerHTML = `
    ${pageHead('Workspace / Agent City', 'Agent City', 'Every building is one stored agent. A lamp shows a stored working or needs-approval status. Select a building to configure the agent or give it work.', `
      <span class="head-meta">${enabled.length} of ${agents.length} on</span>
    `)}
    ${workforceSwitch(center)}
    <section class="city-panel" aria-labelledby="city-title">
      <div class="city-head">
        <div><h2 id="city-title">The city</h2><p>${running.length ? `${plural(running.length, 'agent')} working right now` : 'No agent has a running task'} · Drag to orbit · pinch to zoom</p></div>
        <div class="network-legend">
          <span><span class="status-dot live" aria-hidden="true"></span>Running</span>
          <span><span class="status-dot attention" aria-hidden="true"></span>Needs approval</span>
          <span>${statusDot('idle')}Idle</span>
          <span>${statusDot('paused')}Paused</span>
        </div>
      </div>
      <div class="city-stage">
        ${agents.length ? `<div class="city3d">
          <canvas class="city3d-canvas" tabindex="0" role="group" aria-label="Three-dimensional Agent City with ${agents.length} buildings. Drag to orbit, scroll or pinch to zoom. The agent list below opens an agent from the keyboard." data-city-canvas></canvas>
          <div class="city3d-toolbar">
            <div class="city3d-group">
              <button class="city3d-button" type="button" data-city-action="in" aria-label="Zoom in">+</button>
              <button class="city3d-button" type="button" data-city-action="out" aria-label="Zoom out">−</button>
              <button class="city3d-button wide" type="button" data-city-action="reset">Reset view</button>
            </div>
            <div class="city3d-group">
              <button class="city3d-button wide" type="button" data-city-action="quality" aria-pressed="false">Quality: High</button>
              <button class="city3d-button wide" type="button" data-city-action="motion" aria-pressed="false">Motion: On</button>
            </div>
          </div>
          <p class="city3d-live" data-city-live>Drag to orbit · pinch or scroll to zoom</p>
        </div>` : empty('The city is empty', 'Add an agent in the Agent center, then switch it on here.', 'agents')}
      </div>
      <div class="city-note"><span>Plots and heights are fixed; they are not activity</span><span>Status and current task come from stored rows</span></div>
    </section>
    <section class="panel" style="margin-top:16px">
      <div class="panel-head"><h2>Workforce control</h2><span class="panel-meta">${agents.length} agents · ${enabled.length} on</span></div>
      <div class="city-roster">${agents.length ? agents.map(cityRosterRow).join('') : empty('No agent stored', 'Provision an agent in the Agent center first.', 'agents')}</div>
      <p class="city-roster-note">Switching the whole workforce on resumes every agent that platform policy allows, including agents you paused one by one. A platform pause always stays.</p>
    </section>
    <div class="grid-even" style="margin-top:16px">
      ${panel('Recent activity', plural((activity?.activity || []).length, 'event'), `<div class="panel-body tight">${activityList(activity?.activity || [], 5)}</div>`)}
      ${panel('What the switch does', 'enforced server-side', `<div class="panel-body">
        <div class="fact-list">
          <div class="fact-row"><span>Switch on</span><strong>Agents accept tasks</strong></div>
          <div class="fact-row"><span>Switch off</span><strong>Every agent pauses</strong></div>
          <div class="fact-row"><span>Platform pause</span><strong>Cannot be overridden</strong></div>
          <div class="fact-row"><span>Task progress</span><strong>Not measured</strong></div>
        </div>
        <p class="section-note" style="margin-top:12px">The switch writes the same enable flag the executor reads, so a switched-off agent cannot run work even when a task is posted directly. Each change is audited and stored in the agent timeline.</p>
      </div>`)}
    </div>`;
}

/* Mount the 3D city after the page is in the document. The scene is destroyed
   on the next render, so no animation frame runs on another page. */
function mountCity() {
  const canvas = $('[data-city-canvas]');
  if (!canvas || !window.AvenorisCity) return;
  if (state.city) {
    state.city.destroy();
    state.city = null;
  }
  const source = agentCenterAgents().length ? agentCenterAgents() : (state.data?.botCity?.agents || []);
  const agents = source.map((agent) => ({ ...agent, tone: cityTone(agent) }));
  state.city = window.AvenorisCity.mount({
    canvas,
    stage: canvas.closest('.city3d'),
    agents,
    onOpenAgent: openAgent
  });
}

/* — Installable app — */
function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
}

function passwordPanel() {
  return panel('Change password', 'owner session', `<form id="password-form" class="panel-body settings-form">
    <p class="section-note" style="margin-top:0">Change the password you signed in with. The server verifies the current password, hashes the new one and ends every other session.</p>
    <div class="form-row">
      <div class="field"><label for="password-current">Current password</label><input id="password-current" name="currentPassword" type="password" autocomplete="current-password" required></div>
      <div class="field"><label for="password-next">New password</label><input id="password-next" name="newPassword" type="password" autocomplete="new-password" minlength="12" maxlength="128" required></div>
    </div>
    <div class="field"><label for="password-confirm">Confirm new password</label><input id="password-confirm" name="confirmPassword" type="password" autocomplete="new-password" minlength="12" maxlength="128" required></div>
    <div class="form-actions"><button class="button primary" type="submit">Update password</button><span class="panel-meta">12 to 128 characters · other sessions end</span></div>
  </form>`);
}

async function changePassword(form) {
  const currentPassword = form.elements.currentPassword?.value || '';
  const newPassword = form.elements.newPassword?.value || '';
  const confirmPassword = form.elements.confirmPassword?.value || '';
  if (newPassword !== confirmPassword) return toast('The new passwords do not match.');
  if (newPassword.length < 12) return toast('Use at least 12 characters for the new password.');
  const button = form.querySelector('button[type="submit"]');
  if (button) button.disabled = true;
  try {
    const result = await api('/api/auth/password', {
      method: 'POST',
      headers: csrfJson(),
      body: JSON.stringify({ currentPassword, newPassword })
    });
    form.reset();
    toast(`Password updated. ${number(result.otherSessionsRevoked || 0)} other session${Number(result.otherSessionsRevoked || 0) === 1 ? '' : 's'} revoked.`);
  } catch (error) {
    toast(error.message);
  } finally {
    if (button?.isConnected) button.disabled = false;
  }
}

function installPanel() {
  if (isStandalone()) {
    return panel('Install Avenoris', 'running as an app', `<div class="panel-body">
      <div class="fact-list">
        <div class="fact-row"><span>Mode</span><strong>standalone window</strong></div>
        <div class="fact-row"><span>Shell</span><strong>cached for offline opening</strong></div>
        <div class="fact-row"><span>Private data</span><strong>never cached</strong></div>
      </div>
      <p class="section-note" style="margin-top:12px">This is the same authenticated application in its own window. It is a web app, not an App Store or Microsoft Store package.</p>
    </div>`);
  }
  const promptReady = Boolean(state.installPrompt);
  return panel('Install Avenoris', 'phone and Windows', `<div class="panel-body">
    <div class="install-steps">
      <div>
        <span class="eyebrow">iPhone · Safari</span>
        <ol>
          <li>Open this address in Safari.</li>
          <li>Tap Share, then Add to Home Screen.</li>
          <li>Tap Add. Avenoris opens without browser bars.</li>
        </ol>
      </div>
      <div>
        <span class="eyebrow">Windows · Edge or Chrome</span>
        <ol>
          <li>Open this address in Edge or Chrome.</li>
          <li>Select Install in the address bar or the browser menu.</li>
          <li>Start Avenoris from the Start menu.</li>
        </ol>
      </div>
    </div>
    <div class="form-actions" style="margin-top:14px">
      <button class="button secondary" type="button" data-install-app ${promptReady ? '' : 'disabled'}>Install on this device</button>
      <span class="panel-meta">${promptReady ? 'The browser asks for confirmation.' : 'Use the browser menu when this button is unavailable.'}</span>
    </div>
    <p class="section-note" style="margin-top:10px">The installed app caches only the interface. API answers, credentials and business data stay network-only. There is no native Windows installer: this build has no Rust toolchain and no code-signing certificate.</p>
  </div>`);
}

function registerPwa() {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    state.installPrompt = event;
    const button = $('[data-install-app]');
    if (button) button.disabled = false;
  });
  window.addEventListener('appinstalled', () => {
    state.installPrompt = null;
    toast('Avenoris is installed. Open it from the home screen or Start menu.');
    renderPage();
  });
  window.addEventListener('offline', () => {
    toast('You are offline. The app shell stays available; API calls will fail until the connection returns.');
  });
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('/os/sw.js', { scope: '/os/' })
        .then((registration) => registration.update().catch(() => undefined))
        .catch(() => {
          /* An unregistered worker only removes the offline shell. */
        });
    });
  }
}

async function installApp() {
  if (!state.installPrompt) {
    toast('Use the browser menu: Install Avenoris, or Add to Home Screen on iPhone.');
    return;
  }
  state.installPrompt.prompt();
  const choice = await state.installPrompt.userChoice.catch(() => null);
  state.installPrompt = null;
  toast(choice?.outcome === 'accepted' ? 'Avenoris is installing.' : 'Installation was dismissed. You can install it later from this page.');
  renderPage();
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
function workflowCard(workflow, canManage, trigger) {
  const steps = workflow.steps || [];
  const secret = state.triggerSecret?.workflowId === workflow.id ? state.triggerSecret : null;
  const tools = steps.filter((step) => step.tool?.name);
  const requiredFields = Array.isArray(workflow.inputSchema?.required) ? workflow.inputSchema.required : [];
  const examplePayload = Object.fromEntries(requiredFields.map((key) => [
    key,
    key === 'email' ? 'customer@example.com'
      : key === 'start' ? '2026-12-18T10:00:00+01:00'
        : key === 'end' ? '2026-12-18T11:00:00+01:00'
        : key === 'customerName' ? 'Customer name'
          : key === 'service' ? 'Service'
            : 'value'
  ]));
  return `<article class="workflow-card">
    <div class="workflow-card-head"><div><h3>${esc(workflow.name)}</h3><span class="workflow-meta">v${number(workflow.version || 1)} · ${plural(steps.length, 'step')} · ${plural(workflow.runs || 0, 'run')} · ${plural(tools.length, 'tool binding')}</span></div>${statePill(workflow.status === 'active' ? 'configured' : 'paused', workflow.status)}</div>
    ${workflow.description ? `<p class="workflow-meta">${esc(workflow.description)}</p>` : ''}
    <ol class="workflow-step-list">${steps.map((step) => `<li><span>${esc(step.title)}</span><b>${esc(step.agentKey)}${step.tool?.name ? ` · ${esc(step.tool.name)} · ${esc(step.tool.risk || 'write')} risk` : ''}</b></li>`).join('')}</ol>
    <div class="workflow-trigger-box">
      <div class="workflow-card-head"><div><strong>Incoming trigger</strong><span class="workflow-meta">${trigger ? `${esc(trigger.status)} · secret ${esc(trigger.secretHint)}… · ${plural(trigger.events?.length || 0, 'event')}` : 'not created'}</span></div>${trigger ? statePill(trigger.status) : ''}</div>
      ${trigger ? `<code class="workflow-url">${esc(trigger.url)}</code><span class="workflow-meta">Send POST JSON with the <code>x-avenoris-trigger-key</code> and <code>Idempotency-Key</code> headers.</span>${requiredFields.length ? `<span class="workflow-meta">Required fields: ${requiredFields.map((key) => `<code>${esc(key)}</code>`).join(', ')}</span><pre class="code-block">${esc(JSON.stringify(examplePayload, null, 2))}</pre>` : ''}${trigger.lastError ? `<p class="workflow-error">${esc(trigger.lastError)}</p>` : ''}` : '<span class="workflow-meta">Create a paused trigger, give its one-time secret to the customer, then activate explicitly.</span>'}
      ${secret ? `<div class="notice warning"><strong>Copy this secret now</strong><p>It is shown once and cannot be read again.</p><code class="workflow-url">${esc(secret.secret)}</code><button class="button small ghost" type="button" data-copy-trigger-secret>Copy secret</button></div>` : ''}
      ${canManage ? `<div class="workflow-actions">
        ${trigger ? `<button class="button small ghost" type="button" data-workflow-rotate="${esc(workflow.id)}">Rotate secret</button>` : `<button class="button small secondary" type="button" data-workflow-trigger="${esc(workflow.id)}">Create trigger</button>`}
        ${trigger && trigger.status !== 'active' && (!workflow.sourceProposalId || isPlatformOwner()) ? `<button class="button small primary" type="button" data-workflow-activate="${esc(workflow.id)}">Activate workflow</button>` : ''}
        ${workflow.status === 'active' ? `<button class="button small ghost" type="button" data-workflow-pause="${esc(workflow.id)}">Pause workflow</button>` : ''}
        <button class="button small ghost" type="button" data-workflow-versions="${esc(workflow.id)}">Versions</button>
      </div>` : ''}
    </div>
    ${canManage ? `<div class="workflow-actions"><input class="workflow-input" data-workflow-input="${esc(workflow.id)}" maxlength="1000" placeholder="Optional test context for a manual run" aria-label="Context for ${esc(workflow.name)}"><button class="button small primary" type="button" data-workflow-run="${esc(workflow.id)}">Run a test</button><span class="workflow-meta">manual runs still pause at every write approval</span></div>` : '<span class="workflow-meta">Owner approval is required to run.</span>'}
  </article>`;
}

function proposalCard(proposal) {
  const meta = statusMeta(proposal.status);
  return `<article class="workflow-card">
    <div class="workflow-card-head"><div><h3>${esc(proposal.title)}</h3><span class="workflow-meta">${esc(relative(proposal.createdAt))}${proposal.businessName ? ` · ${esc(proposal.businessName)}` : ''}</span></div><span class="state ${esc(meta.tone)}">${statusDot(proposal.status)}${esc(meta.label)}</span></div>
    <p class="section-note" style="margin:0">${esc(proposal.problem)}</p>
    <details class="workflow-detail"><summary>What Avenoris proposes</summary>
      <p>${esc(proposal.solution || 'No solution text stored.')}</p>
      <div class="workflow-card-head"><strong>Trigger</strong><span class="workflow-meta">${esc(proposal.trigger?.type || 'owner-defined')}</span></div>
      <ol class="workflow-step-list">${(proposal.steps || []).map((step) => `<li><span>${esc(step.title)}</span><b>${esc(step.agentKey || step.agent || 'step')}${step.tool?.name ? ` · ${esc(step.tool.name)}` : ''}</b></li>`).join('')}</ol>
      <div class="fact-list">
        <div class="fact-row"><span>Required integrations</span><strong>${esc((proposal.integrations || []).join(', ') || 'none declared')}</strong></div>
        <div class="fact-row"><span>Approvals</span><strong>${esc((proposal.approvals || []).length)} gate${(proposal.approvals || []).length === 1 ? '' : 's'}</strong></div>
        <div class="fact-row"><span>Known limitations</span><strong>${esc(proposal.limitations || 'none recorded')}</strong></div>
      </div>
      ${proposal.reviewNote ? `<p class="workflow-meta">Owner note: ${esc(proposal.reviewNote)}</p>` : ''}
    </details>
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
  const triggers = envelope && !unavailable ? envelope.triggers || [] : [];
  const events = envelope && !unavailable ? envelope.triggerEvents || [] : [];
  const proposalEnvelope = state.data.proposals;
  const proposals = proposalEnvelope && !proposalEnvelope.__unavailable ? proposalEnvelope.proposals || [] : [];
  const canManage = state.me?.activeBusiness?.role === 'owner';
  const triggerFor = (workflowId) => triggers.find((trigger) => trigger.workflowId === workflowId);
  $('#view').innerHTML = `
    ${pageHead('Workspace / Automation', 'Automations', 'Request an automation, follow its proposal, then monitor the real workflow and every incoming trigger event.', `<span class="head-meta">${plural(workflows.length, 'workflow')} · ${plural(proposals.length, 'proposal')}</span>`)}
    ${unavailable ? notice(envelope.message || 'The workflow service is unavailable.', 'warning') : ''}
    <section class="panel">
      <div class="panel-head workflow-panel-head"><h2>Automation proposals</h2><span class="panel-meta">request → owner review → implementation → activation</span></div>
      <div class="panel-body">
        ${canManage ? `<form id="proposal-form" class="orchestration-form">
          <div class="form-row">
            <label class="field grow"><span>What should the automation do?</span><input name="title" maxlength="120" placeholder="Appointment booking for Noordside Barber"></label>
            <label class="field"><span>Starting point</span><select name="preset"><option value="appointment_booking">Appointment booking</option><option value="general">General request</option></select></label>
          </div>
          <div class="field"><label for="proposal-problem">Business problem and exact requirements</label><textarea id="proposal-problem" name="problem" rows="3" maxlength="2000" required placeholder="Describe the trigger, the information you receive, the actions you need and what must never happen without approval."></textarea></div>
          <label class="check-row"><input type="checkbox" name="analyze" value="true"> Ask an agent to analyze the request before the owner reviews it</label>
          <div class="form-actions"><button class="button primary" type="submit">Submit proposal request</button><span class="workflow-meta">Nothing is implemented or activated by this request.</span></div>
        </form>` : notice('The workspace owner can request a new automation. You can still follow the stored proposal below.', 'warning')}
        ${proposals.length ? `<div class="workflow-list" style="margin-top:14px">${proposals.map(proposalCard).join('')}</div>` : '<p class="section-note" style="margin:10px 0 0">No automation proposal yet. A request is stored, reviewed by the agency owner and only then implemented.</p>'}
      </div>
    </section>
    <div class="grid-main" style="margin-top:16px">
      <section class="panel">
        <div class="panel-head"><h2>Your workflows</h2><span class="panel-meta">tenant scoped · Orchestrator execution</span></div>
        <div class="panel-body">
          ${workflows.length ? `<div class="workflow-list">${workflows.map((workflow) => workflowCard(workflow, canManage, triggerFor(workflow.id))).join('')}</div>` : empty('No workflows yet', canManage ? 'A workflow appears after the agency owner implements an approved proposal. A paused workflow can be tested by its owner but cannot receive trigger events.' : 'The business owner has not installed a workflow yet.', 'workflows')}
        </div>
      </section>
      <div class="stack">
        ${panel('Incoming events', `${events.length} newest`, events.length ? `<div class="panel-body tight">${events.map((event) => `<div class="workflow-run"><div class="workflow-run-head"><span class="state ${esc(statusMeta(event.status).tone)}">${statusDot(event.status)}${esc(statusMeta(event.status).label)}</span><span class="workflow-meta">${esc(relative(event.receivedAt))}</span></div><span class="workflow-meta">key ${esc(short(event.idempotencyKey, 24))}${event.error ? ` · ${esc(short(event.error, 100))}` : ''}</span>${event.status === 'needs_information' ? '<span class="workflow-meta">Correct the fields and resend with a new Idempotency-Key.</span>' : ''}</div>`).join('')}</div>` : '<div class="panel-body"><p class="section-note" style="margin:0">No incoming event yet. A valid request is stored before any workflow starts.</p></div>')}
        ${canManage && templates.length ? `<section class="panel"><div class="panel-head"><h2>Templates</h2><span class="panel-meta">owner only</span></div><div class="panel-body"><div class="template-list">${templates.map((template) => `<div class="template-row"><div><strong>${esc(template.name)}</strong><p>${esc(template.description)}</p></div><button class="button small ghost" type="button" data-workflow-template="${esc(template.id)}">Install</button></div>`).join('')}</div></div></section>` : ''}
        ${panel('Recent runs', 'durable history', `<div class="panel-body">${runs.length ? `<div class="workflow-runs">${runs.slice(0, 8).map(workflowRunRow).join('')}</div>` : '<p class="section-note" style="margin:0">No workflow has run yet. Starting one creates a durable run, tasks and step records.</p>'}</div>`)}
        ${panel('Execution boundary', 'real, not simulated', `<div class="panel-body"><p class="section-note" style="margin:0">A triggered workflow is executed by the Orchestrator. Every tool call is server-validated. Calendar and email writes pause for an action approval and resume the same run; a rejected action closes it. The trigger secret is stored only as a one-way hash.</p></div>`)}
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

async function submitProposalRequest(form) {
  const data = new FormData(form);
  const button = form.querySelector('button[type="submit"]');
  if (button) button.disabled = true;
  try {
    const payload = await api('/api/business/proposals', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken },
      body: JSON.stringify({
        title: String(data.get('title') || '').trim(),
        problem: String(data.get('problem') || '').trim(),
        preset: String(data.get('preset') || 'general'),
        analyze: data.get('analyze') === 'true'
      })
    });
    toast(payload.proposal?.status === 'in_review' ? 'Proposal submitted for owner review.' : 'Proposal stored.');
    await loadWorkspace();
  } catch (error) {
    toast(error.message);
    if (button) button.disabled = false;
  }
}

async function workflowDeliveryAction(workflowId, action, body = {}) {
  try {
    const payload = await api(`/api/business/workflows/${encodeURIComponent(workflowId)}/${action}`, {
      method: action === 'versions' ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken },
      body: action === 'versions' ? undefined : JSON.stringify(body)
    });
    if (payload.secret) {
      state.triggerSecret = { workflowId, secret: payload.secret, url: payload.trigger?.url || '' };
      toast('Trigger secret created. Copy it now; it is shown once.');
      await loadWorkspace();
      return payload;
    }
    if (action === 'activate') toast('Workflow and trigger activated.');
    else if (action === 'pause') toast('Workflow and trigger paused.');
    else if (action === 'versions') toast(`${payload.versions?.length || 0} stored versions.`);
    else toast('Trigger updated.');
    await loadWorkspace();
    return payload;
  } catch (error) {
    toast(error.message);
    return null;
  }
}

async function copyTriggerSecret(button) {
  const secret = state.triggerSecret?.secret;
  if (!secret) return;
  try {
    await navigator.clipboard.writeText(secret);
    toast('Trigger secret copied.');
    button.textContent = 'Copied';
  } catch {
    toast('Copy failed. Select the secret text and copy it manually.');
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
  if (status === 'error' || status === 'revocation_pending') return 'attention';
  return 'paused';
}

function integrationLabel(status) {
  if (status === 'connected') return 'Connected';
  if (status === 'revocation_pending') return 'Revocation pending';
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
    <div class="fact-list">
      <div class="fact-row"><span>Scopes</span><strong>${(entry.scopes || []).map((scope) => `<code>${esc(scope)}</code>`).join(' ') || 'none'}</strong></div>
    </div>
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

/* — Customer-owned Google connection — */
function googleAppState(app) {
  if (!app?.configured) {
    return {
      label: 'Not configured',
      tone: 'idle',
      dot: 'idle',
      detail: 'No customer-owned Google OAuth app is stored for this workspace.',
    };
  }
  if (app.testStatus === 'passed') {
    return {
      label: 'Connection test passed (mock)',
      tone: 'live',
      dot: 'live',
      detail: app.testDetail || 'The mock test passed. No request was sent to Google.',
    };
  }
  if (app.testStatus === 'failed') {
    return {
      label: 'Connection test failed',
      tone: 'failed',
      dot: 'failed',
      detail: app.testDetail || 'The stored credentials did not pass the mock test.',
    };
  }
  return {
    label: 'Credentials saved (test only)',
    tone: 'attention',
    dot: 'attention',
    detail: 'The client secret is stored encrypted. Run the mock test to check the record.',
  };
}

function googleAppTime(value) {
  if (!value) return 'never';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'unknown' : timeFormat.format(date);
}

function googleConnectionRail(app) {
  const testState = app.testStatus === 'passed'
    ? 'done'
    : app.testStatus === 'failed'
      ? 'failed'
      : app.configured
        ? 'active'
        : 'idle';
  const testNote = app.testStatus === 'passed'
    ? 'mock passed'
    : app.testStatus === 'failed'
      ? 'mock failed'
      : app.configured
        ? 'waiting'
        : 'not started';
  const stage = (index, label, state, note) => `<div class="google-rail-step ${state}">
    <span class="google-rail-index">${index}</span>
    <div><strong>${esc(label)}</strong><span>${esc(note)}</span></div>
  </div>`;
  return `<div class="google-rail">
    ${stage('01', 'App credentials', app.configured ? 'done' : 'active', app.configured ? 'saved' : 'not configured')}
    ${stage('02', 'Mock test', testState, testNote)}
    ${stage('03', 'Real OAuth', 'active', 'implemented · not live-tested')}
  </div>`;
}

function renderGoogleConnectionPage() {
  const envelope = state.data.integrations;
  const unavailable = envelope?.__unavailable;
  const app = envelope?.googleApp || { configured: false };
  const appState = googleAppState(app);
  const callbackUrl = envelope?.callbackUrl || '';
  const connections = envelope?.connections || [];
  const connectionByProvider = new Map(connections.map((row) => [row.provider, row]));
  const googleCatalog = (envelope?.catalog || []).filter(
    (entry) => entry.auth === 'oauth2' && String(entry.id).startsWith('google_'),
  );
  const steps = [
    {
      title: 'Choose the customer project',
      copy: 'Create or select a Google Cloud project in the customer’s Google Workspace organization. The organization must own the project. A personal @gmail.com account cannot set an app to Internal.',
    },
    {
      title: 'Set the audience to Internal',
      copy: 'Open Google Auth Platform, then Audience, and select Internal. This keeps the app inside the customer’s organization and exempt from Google verification and CASA.',
    },
    {
      title: 'Enable only the APIs you need',
      copy: 'Enable Gmail API, Google Calendar API and Google Sheets API. Add Drive or Docs only when the workflow reads those files.',
    },
    {
      title: 'Create a Web application client',
      copy: 'Open Google Auth Platform, then Clients, and create a Web application. Add the callback URL below as an Authorized redirect URI. No other redirect URI is needed.',
    },
    {
      title: 'Copy the app credentials',
      copy: 'Copy the Client ID and Client secret. Enter them below. The secret is encrypted before it is stored and is never returned by the API.',
    },
  ];
  $('#view').innerHTML = `
    ${pageHead('Workspace / Connections', 'Google connection', 'A customer-owned Internal app keeps Google verification and app ownership with the customer. The OAuth flow is implemented here, but it has not been live-tested against Google.', '<span class="head-meta">implemented · not live-tested</span>')}
    ${unavailable ? notice(`The integration API is unavailable (${envelope.code || envelope.status}). No credential state is inferred.`, 'bad') : ''}
    ${notice('Real Google OAuth is implemented, but this build has not been live-tested and opened no consent screen. No real Google account was connected during this work. The mock app test checks the stored record only; it does not prove a Google connection.', 'warning', 'lock')}
    ${!envelope?.encryptionConfigured ? notice('INTEGRATION_ENCRYPTION_KEY is not configured on the server. Credentials cannot be stored until it is set.', 'warning', 'lock') : ''}
    <section class="section google-connection-hero">
      <div class="google-connection-main">
        <div class="section-head"><div><h2 class="section-title">Connection state</h2><p class="section-note">One app per workspace. The client secret is sealed on the server and never returned to the browser.</p></div></div>
        <div class="google-state-panel">
          <div class="google-state-top"><span class="state ${appState.tone}">${statusDot(appState.dot)}${esc(appState.label)}</span><span class="panel-meta">${app.configured ? `updated ${esc(googleAppTime(app.updatedAt))}` : 'no record'}</span></div>
          <p class="section-note">${esc(appState.detail)}</p>
          ${googleConnectionRail(app)}
        </div>
      </div>
      <aside class="google-boundary-panel">
        <span class="eyebrow">Trust boundary</span>
        <div class="google-boundary">
          <div class="google-boundary-node"><strong>Customer Google Cloud</strong><span>Internal OAuth app</span></div>
          <span class="google-boundary-line"></span>
          <div class="google-boundary-node"><strong>Avenoris D1</strong><span>Client secret sealed</span></div>
          <span class="google-boundary-line"></span>
          <div class="google-boundary-node"><strong>Tenant connection</strong><span>Not created here</span></div>
        </div>
        <p class="section-note">The customer owns the app and its users. Avenoris never receives their Google password.</p>
      </aside>
    </section>
    <section class="section">
      <div class="section-head"><div><h2 class="section-title">Create the customer app</h2><p class="section-note">Do this while signed in as an administrator of the customer’s Google Workspace. Keep the app Internal.</p></div><span class="head-meta">5 steps</span></div>
      <div class="google-steps">
        ${steps.map((step, index) => `<div class="google-step">
          <span class="google-step-index">${String(index + 1).padStart(2, '0')}</span>
          <div><h3>${esc(step.title)}</h3><p>${esc(step.copy)}</p></div>
        </div>`).join('')}
      </div>
      <div class="google-callback">
        <div><span class="eyebrow">Authorized redirect URI</span>${callbackUrl ? `<code>${esc(callbackUrl)}</code>` : '<strong>Unavailable — APP_ORIGIN is not configured on the server</strong>'}</div>
        ${callbackUrl ? `<button class="button small secondary" type="button" data-google-copy-callback="${esc(callbackUrl)}">Copy</button>` : ''}
      </div>
      <p class="section-note">Read and write are separate connections. Sheets read asks only for <code>spreadsheets.readonly</code>. Sheets write asks for <code>spreadsheets</code> and every append needs a second owner approval. Gmail and Calendar read connections ask only for their read scopes. The exact scope for every connection is listed under Connect Google.</p>
    </section>
    <section class="section">
      <div class="section-head"><div><h2 class="section-title">Connect Google</h2><p class="section-note">Choose a connection. A read connection cannot write; a write connection is labeled and approval-gated. Real OAuth starts only when you press Connect.</p></div><span class="head-meta">${googleCatalog.length} integrations</span></div>
      <div class="google-connect-list">
        ${googleCatalog.map((entry) => {
          const connection = connectionByProvider.get(entry.id);
          const status = connection?.status || 'not_connected';
          const configured = entry.oauthConfigured;
          const health = connection?.health || {};
          return `<div class="google-connect-row">
            <div class="google-connect-meta">
              <strong>${esc(entry.label)}</strong>
              <code>${esc((entry.scopes || []).join(' '))}</code>
              ${health.note ? `<small>${esc(short(health.note, 100))}</small>` : ''}
            </div>
            <div class="google-connect-actions">
              <span class="state ${integrationTone(status)}">${statusDot(status === 'connected' ? 'live' : status === 'error' || status === 'revocation_pending' ? 'attention' : 'idle')}${esc(integrationLabel(status))}</span>
              ${configured ? `<button class="button small ${connection ? 'secondary' : 'primary'}" type="button" data-integration-oauth="${esc(entry.id)}">${connection ? 'Reconnect' : 'Connect'}</button>` : '<span class="panel-meta">OAuth app missing</span>'}
            </div>
          </div>`;
        }).join('') || '<div class="small-empty">The Google catalog is unavailable. Open Integrations to check the server configuration.</div>'}
      </div>
      ${!googleCatalog.some((entry) => entry.oauthConfigured) ? notice('No Google OAuth app is configured yet. Save the customer app credentials below first.', 'warning', 'lock') : ''}
    </section>
    <section class="section">
      <div class="section-head"><div><h2 class="section-title">Save app credentials</h2><p class="section-note">The client secret is encrypted with the server key. It is never returned by the API or written to the page after saving.</p></div><span class="head-meta">${app.configured ? 'stored' : 'empty'}</span></div>
      <form id="google-app-form" class="panel">
        <div class="panel-body stack" style="gap:12px">
          <div class="form-row">
            <label class="field grow"><span>Client ID</span><input name="clientId" type="text" maxlength="200" autocomplete="off" spellcheck="false" value="${esc(app.clientId || '')}" placeholder="1234567890-...apps.googleusercontent.com" required></label>
            <label class="field grow"><span>Client secret</span><input name="clientSecret" type="password" maxlength="200" autocomplete="off" placeholder="${app.hasClientSecret ? 'Stored encrypted — enter a new secret to replace' : 'Paste the client secret'}" required></label>
          </div>
          <div class="form-actions">
            <button class="button primary" type="submit">Save credentials</button>
            <button class="button secondary" type="button" data-google-app-test ${app.configured ? '' : 'disabled'}>Run mock test</button>
            ${app.configured ? '<button class="button danger" type="button" data-google-app-remove>Remove</button>' : ''}
            <span class="panel-meta">No request is sent to Google.</span>
          </div>
        </div>
      </form>
      ${app.testDetail ? `<div class="google-test-detail"><span class="state ${appState.tone}">${statusDot(appState.dot)}${esc(appState.label)}</span><p>${esc(app.testDetail)}</p><span class="panel-meta">${app.testedAt ? `tested ${esc(googleAppTime(app.testedAt))}` : 'not tested'}</span></div>` : ''}
    </section>
    <section class="section">
      <div class="section-head"><div><h2 class="section-title">Personal Gmail fallback</h2><p class="section-note">A personal @gmail.com account cannot use an Internal app. Use a narrower path and state its limits.</p></div><span class="head-meta">not implemented</span></div>
      <div class="google-fallback-grid">
        <article class="panel"><div class="panel-head"><h3>Incoming email forwarding</h3><span class="panel-meta">incoming only</span></div><div class="panel-body"><p class="section-note">The customer creates a Gmail filter that forwards a named mailbox to an Avenoris ingestion address.</p><div class="google-limit"><span>Limits</span><p>Incoming mail only. No sent mail or full thread history. The customer must maintain the rule, and the mail leaves Google for Avenoris.</p></div></div></article>
        <article class="panel"><div class="panel-head"><h3>Secret iCal URL</h3><span class="panel-meta">read only</span></div><div class="panel-body"><p class="section-note">The customer copies the secret address from Google Calendar settings. Avenoris can poll it read-only.</p><div class="google-limit"><span>Limits</span><p>No writes. The URL is a bearer secret, so anyone with it can read the calendar. Event details are exposed, and polling has a delay.</p></div></div></article>
      </div>
      ${notice('Neither fallback is implemented in this task. No forwarding address or iCal poller exists yet.', 'warning')}
    </section>
    <section class="section">
      <div class="section-head"><div><h2 class="section-title">Before a real test</h2><p class="section-note">The OAuth implementation is complete, but no live Google test has run. The items below are still required.</p></div></div>
      <div class="panel"><div class="panel-body"><div class="fact-list">
        <div class="fact-row"><span>Customer Workspace</span><strong>required for Internal</strong></div>
        <div class="fact-row"><span>Customer-owned app</span><strong>created in their console</strong></div>
        <div class="fact-row"><span>Real OAuth</span><strong>implemented · not live-tested</strong></div>
        <div class="fact-row"><span>Google verification</span><strong>not required for Internal</strong></div>
        <div class="fact-row"><span>Mock test</span><strong>local record only</strong></div>
      </div></div></div>
    </section>`;
}

async function saveGoogleApp(form) {
  const clientId = String(form?.elements?.namedItem('clientId')?.value || '').trim();
  const clientSecret = String(form?.elements?.namedItem('clientSecret')?.value || '').trim();
  if (!clientId || !clientSecret) {
    toast('Enter both the client ID and the client secret.');
    return;
  }
  const button = form.querySelector('button[type="submit"]');
  if (button) button.disabled = true;
  try {
    await api('/api/business/integrations/google-app', {
      method: 'POST',
      headers: csrfJson(),
      body: JSON.stringify({ clientId, clientSecret }),
    });
    toast('Credentials saved. Run the mock test.');
    await loadWorkspace();
  } catch (error) {
    toast(error.message);
    if (button) button.disabled = false;
  }
}

async function testGoogleApp() {
  try {
    const payload = await api('/api/business/integrations/google-app/test', {
      method: 'POST',
      headers: csrfJson(),
      body: '{}',
    });
    toast(payload.googleApp?.testStatus === 'passed'
      ? 'Mock test passed. No request was sent to Google.'
      : payload.googleApp?.testDetail || 'Mock test failed.');
    await loadWorkspace();
  } catch (error) {
    toast(error.message);
  }
}

async function removeGoogleApp() {
  if (!window.confirm('Remove the customer-owned Google app credentials for this workspace?')) return;
  try {
    await api('/api/business/integrations/google-app', {
      method: 'DELETE',
      headers: csrfJson(),
    });
    toast('Customer-owned Google app credentials removed.');
    await loadWorkspace();
  } catch (error) {
    toast(error.message);
  }
}

async function copyGoogleCallback(value) {
  try {
    await navigator.clipboard.writeText(value);
    toast('Callback URL copied.');
  } catch {
    toast('Could not copy. Select the URL and copy it manually.');
  }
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
  const usage = envelope?.usage || [];
  const sheetsRead = byProvider.get('google_sheets_read');
  const sheetsWrite = byProvider.get('google_sheets_write');
  const providerLabels = new Map(catalog.map((entry) => [entry.id, entry.label]));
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
      ${usage.length ? `<div class="table-wrap" style="margin-top:12px"><table><thead><tr><th>Automation</th><th>Uses</th><th>State</th></tr></thead><tbody>${usage.map((row) => `<tr><td>${esc(row.name)}</td><td>${esc((row.providers || []).map((id) => providerLabels.get(id) || id).join(', ') || row.integrationLabel || '—')}</td><td>${row.enabled ? 'on' : 'off'}</td></tr>`).join('')}</tbody></table></div>` : ''}
      ${(envelope?.events || []).length ? `<div class="table-wrap" style="margin-top:12px"><table><thead><tr><th>Time</th><th>Provider</th><th>Event</th><th>Detail</th></tr></thead><tbody>${envelope.events.map((row) => `<tr><td>${esc(row.createdAt || row.created_at ? timeFormat.format(new Date(row.createdAt || row.created_at)) : '—')}</td><td>${esc(providerLabels.get(row.provider) || row.provider)}</td><td>${esc(String(row.kind || '').replaceAll('_', ' '))}</td><td>${esc(short(row.detail || '—', 90))}</td></tr>`).join('')}</tbody></table></div>` : ''}
    </section>
    ${sheetsRead?.status === 'connected' ? `<section class="section">
      <div class="section-head"><div><h2 class="section-title">Google Sheets read</h2><p class="section-note">This read-only connection requests <code>spreadsheets.readonly</code>. Copy the id from the sheet URL, between /d/ and /edit.</p></div><span class="head-meta">read only</span></div>
      <form id="sheets-form" class="panel"><div class="panel-body stack" style="gap:12px">
        <div class="form-row">
          <label class="field grow"><span>Spreadsheet id</span><input name="spreadsheetId" required maxlength="120" placeholder="1AbC..."></label>
          <label class="field grow"><span>Range</span><input name="range" required maxlength="120" value="Sheet1!A1:E20"></label>
        </div>
        <div class="form-actions"><button class="button secondary" type="submit" data-sheets-action="read">Read rows</button><span class="panel-meta">The token stays on the server. This path cannot write.</span></div>
      </div></form>
      <div id="sheets-read-result" class="panel" hidden><div class="panel-body"></div></div>
    </section>` : ''}
    ${sheetsWrite?.status === 'connected' ? `<section class="section">
      <div class="section-head"><div><h2 class="section-title">Google Sheets write</h2><p class="section-note">This connection requests <code>spreadsheets</code>. It cannot append until the request is explicitly approved. Approval stores only a hash; the sheet values stay in this form until you approve.</p></div><span class="head-meta">write · approval required</span></div>
      <form id="sheets-write-form" class="panel"><div class="panel-body stack" style="gap:12px">
        <div class="form-row">
          <label class="field grow"><span>Spreadsheet id</span><input name="spreadsheetId" required maxlength="120" placeholder="1AbC..."></label>
          <label class="field grow"><span>Range</span><input name="range" required maxlength="120" value="Sheet1!A1"></label>
        </div>
        <label class="field"><span>Rows to append (JSON)</span><textarea name="values" rows="3" required placeholder='[["Test customer","New"]]'></textarea></label>
        <div class="form-actions"><button class="button primary" type="submit" data-sheets-action="request">Request approval</button><span class="panel-meta">No row is written by this first action.</span></div>
      </div></form>
      <div id="sheets-write-result" class="panel" hidden><div class="panel-body"></div></div>
    </section>` : ''}
    ${!sheetsRead && !sheetsWrite ? notice('Google Sheets is not connected. Use the Google Sheets read or write card above to connect the separate scopes.', 'info', 'integrations') : ''}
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
        <div class="fact-row"><span>Webhook trigger mode</span><strong>signed webhook</strong></div>
        <div class="fact-row"><span>Remote API writes</span><strong>owner approval</strong></div>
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
      <div class="section-head"><div><h2 class="section-title">Remote n8n API</h2><p class="section-note">Live reads from the connected instance. Every workflow write, activation and execution is parked for owner approval before it reaches n8n.</p></div><span class="head-meta" id="n8n-api-head">not checked</span></div>
      <div class="panel"><div class="panel-body stack" style="gap:14px">
        <div class="form-actions"><button class="button secondary" type="button" data-n8n-api-refresh>Refresh remote state</button><span class="panel-meta">Reads are immediate. Writes and executions require approval.</span></div>
        <div id="n8n-api-status" class="fact-list"><div class="small-empty">Open this panel to check the connected instance.</div></div>
        <div id="n8n-api-workflows"></div>
        <div id="n8n-api-executions"></div>
        <div id="n8n-api-operations"></div>
        <form id="n8n-api-create-form" class="stack" style="gap:10px">
          <div class="section-head" style="margin:0"><div><h2 class="section-title" style="font-size:13px">Draft a remote workflow</h2><p class="section-note">Saved as an approval request first. Avenoris sends it to n8n only after the owner approves.</p></div></div>
          <label class="field"><span>Name</span><input name="name" type="text" maxlength="120" required placeholder="Account follow-up"></label>
          <label class="field"><span>Workflow definition (JSON)</span><textarea name="definition" rows="7" spellcheck="false">{\n  "nodes": [\n    {\n      "parameters": {},\n      "name": "Manual trigger",\n      "type": "n8n-nodes-base.manualTrigger",\n      "typeVersion": 1,\n      "position": [0, 0]\n    }\n  ],\n  "connections": {},\n  "settings": {}\n}</textarea></label>
          <div class="form-actions"><button class="button primary" type="submit">Request workflow creation</button><span class="panel-meta">The request is validated server-side and appears in Approvals.</span></div>
        </form>
      </div></div>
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
        ${workflows.map((workflow) => `<tr><td>${esc(workflow.name)}</td><td>${esc(workflow.mode)}</td><td>${esc(workflow.webhookPath || workflow.remoteId || '—')}</td><td>${workflow.active ? 'yes' : 'no'}</td><td><button class="text-link" type="button" data-n8n-run="${esc(workflow.id)}">Run dry check</button> · <button class="text-link" type="button" data-n8n-delete="${esc(workflow.id)}">Delete</button></td></tr>`).join('') || '<tr><td colspan="5"><div class="small-empty">No workflows registered.</div></td></tr>'}
      </tbody></table></div>
    </section>
    <section class="section">
      <div class="section-head"><div><h2 class="section-title">Executions</h2><p class="section-note">Queued, completed or failed against the configured n8n instance.</p></div><span class="head-meta">${executions.length} recent</span></div>
      <div class="table-wrap"><table><thead><tr><th>Status</th><th>Trigger</th><th>Attempts</th><th>Remote id</th><th>Started</th><th>Error</th></tr></thead><tbody>
        ${executions.map((execution) => `<tr><td>${statusPill(execution.status)}</td><td>${esc(execution.trigger)}</td><td>${number(execution.attempts)}</td><td>${esc(short(execution.remoteExecutionId || '—', 22))}</td><td>${esc(timeFormat.format(new Date(execution.createdAt)))}</td><td>${esc(short(execution.error || '—', 60))}</td></tr>`).join('') || '<tr><td colspan="6"><div class="small-empty">No executions yet.</div></td></tr>'}
      </tbody></table></div>
    </section>`;
  loadN8nApiSurface();
}

/* — Automation Center — */
const AUTOMATION_ACTIONS = {
  inbox_calendar_brief: 'Gmail + Calendar morning brief (read only)',
  gmail_digest: 'Important Gmail messages (read only)',
  calendar_agenda: "Today's Calendar events (read only)",
  n8n_workflow: 'Mapped n8n workflow'
};

const AUTOMATION_STATUS = {
  healthy: { label: 'Working', tone: 'live' },
  running: { label: 'Running', tone: 'live' },
  failing: { label: 'Failing', tone: 'failed' },
  paused: { label: 'Paused', tone: 'paused' },
  untested: { label: 'Not run yet', tone: 'attention' },
  misconfigured: { label: 'Needs attention', tone: 'attention' },
  needs_connection: { label: 'Needs connection', tone: 'attention' }
};

function schedulerLabel(state) {
  return state === 'active' ? 'Live' : state === 'stale' ? 'Stale' : state === 'manual' ? 'Manual' : 'None';
}

function schedulerBadge(state) {
  const meta = state === 'active'
    ? { label: 'Cron verified', tone: 'live' }
    : state === 'stale'
      ? { label: 'Stale', tone: 'failed' }
      : state === 'manual'
        ? { label: 'Manual only', tone: 'attention' }
        : { label: 'Not connected', tone: 'attention' };
  return `<span class="state ${meta.tone}"><span class="status-dot ${meta.tone === 'live' ? 'live' : meta.tone}" aria-hidden="true"></span>${esc(meta.label)}</span>`;
}

function automationState(status) {
  const meta = AUTOMATION_STATUS[status] || { label: status, tone: 'idle' };
  return `<span class="state ${meta.tone}"><span class="status-dot ${meta.tone === 'live' ? 'live' : meta.tone}" aria-hidden="true"></span>${esc(meta.label)}</span>`;
}

function scheduleLabel(automation) {
  if (automation.triggerKind !== 'schedule') return 'Manual only';
  if (automation.schedule?.type === 'interval') return `Every ${automation.schedule.minutes} min (UTC)`;
  if (automation.schedule?.type === 'daily') {
    const days = automation.schedule.days?.length
      ? ` · ${automation.schedule.days.map((day) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][day]).join(', ')}`
      : ' · every day';
    return `Daily ${automation.schedule.time} UTC${days}`;
  }
  return 'Schedule stored';
}

function automationCard(automation) {
  const failure = automation.lastRun?.status === 'failed' || automation.consecutiveFailures > 0;
  return `<article class="automation-card${failure || automation.connectionMissing ? ' has-failure' : ''}" aria-labelledby="automation-${esc(automation.id)}">
    <p class="automation-company">${esc(automation.companyName || 'This workspace')}</p>
    <div class="automation-head">
      <div>
        <h3 id="automation-${esc(automation.id)}" class="automation-name">${esc(automation.name)}</h3>
        <p class="automation-what">${esc(automation.description || AUTOMATION_ACTIONS[automation.actionKind] || automation.actionKind)}</p>
      </div>
      <div class="automation-controls">
        ${automationState(automation.status)}
        <button class="switch" type="button" role="switch" aria-checked="${automation.enabled}" aria-label="${automation.enabled ? 'Turn off' : 'Turn on'} ${esc(automation.name)}" data-automation-toggle="${esc(automation.id)}" data-enabled="${automation.enabled ? 'false' : 'true'}"><span></span></button>
      </div>
    </div>
    <dl class="automation-facts">
      <div><dt>Service</dt><dd>${esc(automation.integrationLabel)}</dd></div>
      <div><dt>Schedule</dt><dd>${esc(scheduleLabel(automation))}</dd></div>
      <div><dt>Last run</dt><dd>${automation.lastRunAt ? esc(date(automation.lastRunAt)) : 'Never'}</dd></div>
      <div><dt>Next run</dt><dd>${automation.nextRunAt ? esc(date(automation.nextRunAt)) : 'Not scheduled'}</dd></div>
      <div><dt>Last success</dt><dd>${automation.lastSuccessAt ? esc(date(automation.lastSuccessAt)) : 'None yet'}</dd></div>
      <div><dt>Operational</dt><dd>${automation.operational ? 'Yes, last run succeeded' : automation.status === 'paused' ? 'No, switched off' : automation.connectionMissing ? 'No, connection missing' : 'Not proven'}</dd></div>
    </dl>
    ${failure ? `<div class="automation-error" role="alert">
      <strong>${esc(automation.lastRun?.errorCode || automation.lastErrorCode || 'AUTOMATION_FAILED')}</strong>
      <p>${esc(automation.lastRun?.errorMessage || automation.lastError || 'The last run failed.')}</p>
      <span>${automation.consecutiveFailures} failed in a row · ${automation.retry?.pending ? automation.retry.overdue ? `retry overdue since ${esc(date(automation.retry.at))} (attempt ${automation.retry.attempt} of ${automation.retry.maxAttempts})` : `retry ${esc(date(automation.retry.at))} (attempt ${automation.retry.attempt} of ${automation.retry.maxAttempts})` : 'no automatic retry left'}</span>
    </div>` : ''}
    ${automation.connectionMissing && automation.connectionNote ? notice(automation.connectionNote, 'warning') : ''}
    ${automation.scheduleGap ? notice(automation.scheduleGap, 'warning') : ''}
    <div class="automation-actions">
      <button class="button secondary small" type="button" data-automation-open="${esc(automation.id)}">Open details</button>
      <button class="button ghost small" type="button" data-automation-run="${esc(automation.id)}">Run now</button>
      <button class="text-link danger" type="button" data-automation-delete="${esc(automation.id)}">Delete</button>
    </div>
  </article>`;
}

function renderAutomationDetail(detail) {
  if (!detail?.automation) return '';
  const automation = detail.automation;
  const runs = detail.runs || [];
  return `<section class="section automation-detail" id="automation-detail">
    <div class="section-head"><div>
      <p class="eyebrow">${esc(automation.companyName)}</p>
      <h2 class="section-title">${esc(automation.name)}</h2>
      <p class="section-note">${esc(AUTOMATION_ACTIONS[automation.actionKind] || automation.actionKind)} · ${esc(scheduleLabel(automation))}</p>
    </div><button class="button ghost small" type="button" data-automation-close>Close</button></div>
    ${automation.connectionMissing && automation.connectionNote ? notice(automation.connectionNote, 'warning') : ''}
    <div class="grid-main">
      <section class="panel"><div class="panel-head"><h2>Execution history</h2><span class="panel-meta">${number(runs.length)} stored runs</span></div>
        <div class="table-wrap"><table><thead><tr><th>Status</th><th>Trigger</th><th>Attempt</th><th>Started</th><th>Result</th></tr></thead><tbody>
          ${runs.map((run) => `<tr><td>${statusPill(run.status)}</td><td>${esc(run.trigger)}</td><td>${number(run.attempt)}</td><td>${esc(date(run.startedAt))}</td><td>${esc(short(run.errorMessage || run.summary || '—', 140))}</td></tr>`).join('') || '<tr><td colspan="5"><div class="small-empty">No runs stored yet.</div></td></tr>'}
        </tbody></table></div>
      </section>
      <div class="stack">
        ${panel('Latest result', automation.lastRun?.status || 'never', `<div class="panel-body"><pre class="automation-output">${esc(automation.lastRun?.summary || automation.lastRun?.errorMessage || 'This automation has not run yet.')}</pre></div>`)}
        ${panel('Retry policy', 'server-side', `<div class="panel-body"><div class="fact-list">
          <div class="fact-row"><span>Maximum attempts</span><strong>${number(automation.maxAttempts)}</strong></div>
          <div class="fact-row"><span>Failures in a row</span><strong>${number(automation.consecutiveFailures)}</strong></div>
          <div class="fact-row"><span>Next attempt</span><strong>${automation.retry?.pending ? `${esc(date(automation.retry.at))}${automation.retry.overdue ? ' (overdue, waiting for the scheduler)' : ` · attempt ${automation.retry.attempt} of ${automation.retry.maxAttempts}`}` : 'No retry left'}</strong></div>
          <div class="fact-row"><span>Next scheduled run</span><strong>${automation.nextRunAt ? esc(date(automation.nextRunAt)) : 'Not scheduled'}</strong></div>
        </div></div>`)}
        ${panel('Scheduler', schedulerLabel(detail.scheduler?.state), `<div class="panel-body"><div class="fact-list">
          <div class="fact-row"><span>Last heartbeat</span><strong>${detail.scheduler?.lastTickAt ? esc(date(detail.scheduler.lastTickAt)) : 'Never'}</strong></div>
          <div class="fact-row"><span>Last tick source</span><strong>${detail.scheduler?.lastTickSource === 'cron' ? 'external cron or Worker scheduled handler' : detail.scheduler?.lastTickSource === 'manual' ? 'manual Run due now' : 'unknown'}</strong></div>
          <div class="fact-row"><span>Ticks recorded</span><strong>${number(detail.scheduler?.tickCount || 0)}</strong></div>
        </div><p class="section-note" style="margin-top:10px">${esc(detail.scheduler?.message || '')}</p></div>`)}
      </div>
    </div>
  </section>`;
}

/* — n8n Automation Center — */
const N8N_RUN_STATE = {
  success: { label: 'Success', tone: 'live' },
  error: { label: 'Failed', tone: 'failed' },
  crashed: { label: 'Crashed', tone: 'failed' },
  running: { label: 'Running', tone: 'live' },
  waiting: { label: 'Waiting', tone: 'attention' },
  canceled: { label: 'Canceled', tone: 'paused' },
  unknown: { label: 'Unknown', tone: 'idle' }
};

function n8nRunPill(status) {
  const meta = N8N_RUN_STATE[status] || { label: status || 'No run', tone: 'idle' };
  return `<span class="state ${meta.tone}"><span class="status-dot ${meta.tone === 'live' ? 'live' : meta.tone}" aria-hidden="true"></span>${esc(meta.label)}</span>`;
}

function durationLabel(ms) {
  if (ms === null || ms === undefined) return 'unknown';
  if (ms < 1000) return `${number(ms)} ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.round(ms / 60000)} min`;
}

function n8nWorkflowCard(workflow) {
  const failing = workflow.status === 'failing';
  return `<article class="automation-card${failing ? ' has-failure' : ''}" aria-labelledby="n8n-workflow-${esc(workflow.id)}">
    <p class="automation-company">${esc(workflow.companyName || 'This workspace')}</p>
    <div class="automation-head">
      <div>
        <h3 id="n8n-workflow-${esc(workflow.id)}" class="automation-name">${esc(workflow.name)}</h3>
        <p class="automation-what"><code>n8n · ${esc(workflow.id)}</code> · ${esc(workflow.triggerLabel)}</p>
      </div>
      <div class="automation-controls">
        ${workflow.missing ? '<span class="state attention">Removed in n8n</span>' : n8nRunPill(workflow.lastExecutionStatus)}
        <button class="switch" type="button" role="switch" aria-checked="${workflow.active}" aria-label="${workflow.active ? 'Deactivate' : 'Activate'} ${esc(workflow.name)} in n8n" data-n8n-center-toggle="${esc(workflow.id)}" data-active="${workflow.active ? 'false' : 'true'}" ${workflow.missing ? 'disabled' : ''}><span></span></button>
      </div>
    </div>
    <dl class="automation-facts">
      <div><dt>n8n workflow</dt><dd><code>${esc(workflow.id)}</code></dd></div>
      <div><dt>State in n8n</dt><dd>${workflow.active ? 'Active' : 'Inactive'}</dd></div>
      <div><dt>Trigger</dt><dd>${esc(workflow.triggerLabel)}</dd></div>
      <div><dt>Last execution</dt><dd>${workflow.lastExecutionAt ? esc(date(workflow.lastExecutionAt)) : 'No run returned'}</dd></div>
      <div><dt>Last success</dt><dd>${workflow.lastSuccessAt ? esc(date(workflow.lastSuccessAt)) : 'None returned'}</dd></div>
      <div><dt>Nodes</dt><dd>${workflow.nodeCount === null ? 'unknown' : number(workflow.nodeCount)}</dd></div>
    </dl>
    ${workflow.missing ? notice('n8n no longer returns this workflow. Its stored history is kept; the switch is disabled so Avenoris does not call a deleted id.', 'warning') : ''}
    ${workflow.lastError ? `<div class="automation-error" role="alert"><strong>Last n8n error</strong><p>${esc(short(workflow.lastError, 220))}</p><span>${workflow.lastErrorAt ? esc(date(workflow.lastErrorAt)) : 'time not reported'}</span></div>` : ''}
    <div class="automation-actions">
      <button class="button secondary small" type="button" data-n8n-center-open="${esc(workflow.id)}">Read configuration and history</button>
      <span class="panel-meta">Synced ${workflow.syncedAt ? esc(date(workflow.syncedAt)) : 'never'}</span>
    </div>
  </article>`;
}

function renderN8nWorkflows(center) {
  if (!center || center.__unavailable) {
    return `<section class="section"><div class="section-head"><div><h2 class="section-title">n8n workflows</h2><p class="section-note">The n8n mirror is unavailable for this session.</p></div></div>${notice('The n8n overview did not load. Reload the page or check the connection.', 'warning')}</section>`;
  }
  if (!center.connection) {
    return `<section class="section"><div class="section-head"><div><h2 class="section-title">n8n workflows</h2><p class="section-note">Company name, workflow id, trigger type, real state and execution history from the connected instance.</p></div><span class="head-meta">not connected</span></div>
      ${notice('n8n is not connected. Save the base URL and an API key in Integrations; nothing is shown from another workspace.', 'warning')}
      <div class="form-actions"><a class="button primary small" href="#integrations">Open Integrations</a></div></section>`;
  }
  const workflows = center.workflows || [];
  const executions = center.executions || [];
  return `<section class="section" id="n8n-workflows">
    <div class="section-head"><div><h2 class="section-title">n8n workflows</h2><p class="section-note">Read from n8n with the server-side API key. The switch calls n8n and reports its answer; a failed call never flips the stored state.</p></div><span class="head-meta">${number(center.counts?.total || 0)} workflows · ${center.connection.status}</span></div>
    ${center.sync?.lastError ? notice(`The last n8n read failed: ${center.sync.lastError}`, 'bad') : ''}
    ${center.sync?.stale ? notice(`The stored list is from ${center.sync?.lastSyncAt ? date(center.sync.lastSyncAt) : 'never'}. Press Sync to read n8n again.`, 'warning') : ''}
    <div class="form-actions" style="margin-bottom:14px">
      <button class="button secondary small" type="button" data-n8n-center-refresh>Sync with n8n</button>
      <span class="panel-meta">Last read ${center.sync?.lastSyncAt ? esc(date(center.sync.lastSyncAt)) : 'never'} · ${center.sync?.cached ? 'cached for 60 s' : 'fresh'} · ${number(center.counts?.active || 0)} active, ${number(center.counts?.failing || 0)} failing${center.counts?.missing ? `, ${number(center.counts.missing)} removed` : ''}</span>
    </div>
    ${center.reporter?.url ? `<div class="panel" style="margin-bottom:14px"><div class="panel-body">
      <p class="eyebrow">Execution reporter</p>
      <div class="fact-list">
        <div class="fact-row"><span>n8n posts failures to</span><strong><code>${esc(center.reporter.url)}</code></strong></div>
        <div class="fact-row"><span>Authentication</span><strong><code>x-avenoris-token</code> or the HMAC headers</strong></div>
        <div class="fact-row"><span>Template</span><strong><code>deploy/integrations/reporters/avenoris-execution-report.json</code></strong></div>
      </div>
      <p class="section-note" style="margin-top:10px">Import the template as an n8n error workflow, then replace its URL and token. The token is the connection webhook secret; set a new one in the n8n connection form to rotate it. A success is stored on the next read, or add the same HTTP node at the end of a workflow.</p>
    </div></div>` : ''}
    ${workflows.length ? `<div class="automation-list">${workflows.map(n8nWorkflowCard).join('')}</div>` : empty('No n8n workflows returned', 'The API answered but this workspace has no workflow yet. Create one with the Assistant or in n8n.', 'workflows')}
    <div class="section-head" style="margin-top:22px"><div><h2 class="section-title" style="font-size:14px">Recent n8n executions</h2><p class="section-note">Stored from reads and from the signed execution reporter. A refresh does not erase history.</p></div><span class="head-meta">${number(executions.length)} recent</span></div>
    <div class="table-wrap"><table><thead><tr><th>Status</th><th>Workflow</th><th>Execution</th><th>Started</th><th>Duration</th><th>Error</th></tr></thead><tbody>
      ${executions.map((execution) => `<tr><td>${n8nRunPill(execution.status)}</td><td>${esc(execution.workflowName || execution.workflowId || '—')}</td><td><button class="text-link" type="button" data-n8n-exec-open="${esc(execution.id)}">#${esc(execution.id)}</button></td><td>${execution.startedAt ? esc(date(execution.startedAt)) : '—'}</td><td>${esc(durationLabel(execution.durationMs))}</td><td>${esc(short(execution.error || '—', 70))}</td></tr>`).join('') || '<tr><td colspan="6"><div class="small-empty">No execution stored yet. A run appears after a sync or a reporter event.</div></td></tr>'}
    </tbody></table></div>
    ${state.n8nExecutionDetail ? renderN8nExecutionDetail(state.n8nExecutionDetail) : ''}
    ${state.n8nCenterDetail ? renderN8nWorkflowDetail(state.n8nCenterDetail) : ''}
  </section>`;
}

function renderN8nWorkflowDetail(detail) {
  if (!detail?.workflow) return '';
  const workflow = detail.workflow;
  return `    <div class="panel" id="n8n-workflow-detail" style="margin-top:16px"><div class="panel-head"><h2>${esc(workflow.name)}</h2><div class="form-actions" style="padding:0"><button class="button secondary small" type="button" data-n8n-run-request="${esc(workflow.id)}" data-n8n-run-name="${esc(workflow.name)}">Request run</button><button class="button ghost small" type="button" data-n8n-center-close>Close</button></div></div>
    <div class="panel-body">
      <div class="fact-list">
        <div class="fact-row"><span>Workflow id</span><strong><code>${esc(workflow.id)}</code></strong></div>
        <div class="fact-row"><span>State in n8n</span><strong>${workflow.active ? 'Active' : 'Inactive'}</strong></div>
        <div class="fact-row"><span>Primary trigger</span><strong>${esc(workflow.trigger?.label || 'unknown')}</strong></div>
        <div class="fact-row"><span>Nodes</span><strong>${number(workflow.nodes?.length || 0)}</strong></div>
        <div class="fact-row"><span>Updated in n8n</span><strong>${workflow.updatedAt ? esc(date(workflow.updatedAt)) : 'not reported'}</strong></div>
        <div class="fact-row"><span>Read at</span><strong>${esc(date(detail.fetchedAt))}</strong></div>
      </div>
      <p class="eyebrow" style="margin-top:16px">Nodes</p>
      <div class="table-wrap"><table><thead><tr><th>Node</th><th>Type</th><th>Credential</th><th>State</th></tr></thead><tbody>
        ${(workflow.nodes || []).map((node) => `<tr><td>${esc(node.name)}</td><td><code>${esc(short(node.type, 52))}</code></td><td>${node.hasCredentials ? 'attached in n8n' : 'none'}</td><td>${node.disabled ? 'disabled' : 'enabled'}</td></tr>`).join('') || '<tr><td colspan="4"><div class="small-empty">n8n returned no nodes.</div></td></tr>'}
      </tbody></table></div>
      <p class="eyebrow" style="margin-top:16px">Execution history</p>
      <div class="table-wrap"><table><thead><tr><th>Status</th><th>Execution</th><th>Started</th><th>Duration</th><th>Error</th></tr></thead><tbody>
        ${(detail.executions || []).map((execution) => `<tr><td>${n8nRunPill(execution.status)}</td><td>#${esc(execution.id)}</td><td>${execution.startedAt ? esc(date(execution.startedAt)) : '—'}</td><td>${esc(durationLabel(execution.durationMs))}</td><td>${esc(short(execution.error || '—', 80))}</td></tr>`).join('') || '<tr><td colspan="5"><div class="small-empty">No execution stored for this workflow.</div></td></tr>'}
      </tbody></table></div>
    </div></div>`;
}

function renderN8nExecutionDetail(detail) {
  const execution = detail?.execution;
  if (!execution) return '';
  return `    <div class="panel" id="n8n-execution-detail" style="margin-top:16px"><div class="panel-head"><h2>Execution #${esc(execution.id)}</h2><span class="panel-meta">${esc(execution.status)}</span><div class="form-actions" style="padding:0">${['error', 'crashed'].includes(execution.status) ? `<button class="button secondary small" type="button" data-n8n-retry-request="${esc(execution.id)}">Request retry</button>` : ''}<button class="button ghost small" type="button" data-n8n-center-close>Close</button></div></div>
    <div class="panel-body">
      ${execution.error?.message ? notice(execution.error.message, 'bad') : ''}
      <div class="fact-list">
        <div class="fact-row"><span>Started</span><strong>${execution.startedAt ? esc(date(execution.startedAt)) : '—'}</strong></div>
        <div class="fact-row"><span>Stopped</span><strong>${execution.stoppedAt ? esc(date(execution.stoppedAt)) : '—'}</strong></div>
        <div class="fact-row"><span>Last node</span><strong>${esc(execution.lastNodeExecuted || 'not reported')}</strong></div>
        <div class="fact-row"><span>Failing node</span><strong>${esc(execution.error?.node || '—')}</strong></div>
      </div>
      ${(execution.nodeErrors || []).length ? `<p class="eyebrow" style="margin-top:14px">Node errors</p><ul class="plain-list">${execution.nodeErrors.map((entry) => `<li><strong>${esc(entry.node)}</strong>: ${esc(entry.message)}</li>`).join('')}</ul>` : ''}
      <p class="section-note" style="margin-top:12px">Read from n8n with includeData=true. Only error fields are shown; node output and payloads stay in n8n.</p>
    </div></div>`;
}

function renderVpsResources(metrics) {
  const snapshot = metrics?.snapshot || null;
  const stateLabel = metrics?.state === 'live' ? 'Live' : metrics?.state === 'stale' ? 'Stale' : metrics?.state === 'offline' ? 'Offline' : 'No data';
  const tone = metrics?.state === 'live' ? 'live' : metrics?.state === 'never' ? 'attention' : 'failed';
  const secret = state.metricsSecret;
  return `<section class="section" id="vps-resources">
    <div class="section-head"><div><h2 class="section-title">Server resources</h2><p class="section-note">Real numbers from the Hetzner VPS. They come from a read-only snapshot script, not from an estimate in the browser.</p></div><span class="state ${tone}"><span class="status-dot ${tone === 'live' ? 'live' : tone}" aria-hidden="true"></span>${esc(stateLabel)}</span></div>
    ${!snapshot ? notice('No resource snapshot has arrived. Create a metrics key, then run deploy/vps/install-metrics.sh with the ingest URL on the VPS. It adds a five-minute timer and keeps the key in a root-only file.', 'warning') : `
      <div class="panel"><div class="panel-body">
        <div class="fact-list">
          <div class="fact-row"><span>RAM used</span><strong>${number(snapshot.ram.usedMb)} MB of ${number(snapshot.ram.totalMb)} MB (${snapshot.ram.percent === null ? 'unknown' : `${snapshot.ram.percent}%`})</strong></div>
          <div class="fact-row"><span>RAM available</span><strong>${number(snapshot.ram.availableMb)} MB</strong></div>
          <div class="fact-row"><span>Swap used</span><strong>${number(snapshot.swap.usedMb)} MB of ${number(snapshot.swap.totalMb)} MB</strong></div>
          <div class="fact-row"><span>CPU</span><strong>${snapshot.cpu.percent === null ? 'unknown' : `${snapshot.cpu.percent}%`} of ${number(snapshot.cpu.cores)} cores</strong></div>
          <div class="fact-row"><span>Load average</span><strong>${snapshot.cpu.load1 === null ? 'unknown' : number(snapshot.cpu.load1)} · ${snapshot.cpu.load5 === null ? 'unknown' : number(snapshot.cpu.load5)} · ${snapshot.cpu.load15 === null ? 'unknown' : number(snapshot.cpu.load15)}</strong></div>
          <div class="fact-row"><span>Disk (${esc(snapshot.disk.mount)})</span><strong>${number(snapshot.disk.usedMb)} MB of ${number(snapshot.disk.totalMb)} MB (${snapshot.disk.percent === null ? 'unknown' : `${snapshot.disk.percent}%`})</strong></div>
          <div class="fact-row"><span>n8n service</span><strong>${esc(snapshot.n8n.service)}</strong></div>
          <div class="fact-row"><span>n8n memory</span><strong>${snapshot.n8n.rssMb === null ? 'not reported' : `${number(snapshot.n8n.rssMb)} MB`}</strong></div>
          <div class="fact-row"><span>Snapshot</span><strong>${esc(date(snapshot.receivedAt))} · ${esc(snapshot.host)}</strong></div>
        </div>
        ${(metrics.warnings || []).map((warning) => notice(warning.message, warning.level === 'critical' ? 'bad' : 'warning')).join('')}
        <p class="section-note" style="margin-top:12px">n8n ${number(metrics.n8n?.activeWorkflows || 0)} active / ${number(metrics.n8n?.inactiveWorkflows || 0)} inactive. ${number(metrics.n8n?.runningExecutions || 0)} running at the last read. ${esc(metrics.n8n?.runningNote || '')} Queue: ${esc(metrics.n8n?.queue || 'not exposed')}.</p>
      </div></div>`}
    <div class="form-actions" style="margin-top:12px">
      <button class="button secondary small" type="button" data-metrics-token>${metrics?.token?.hint ? 'Rotate metrics key' : 'Create metrics key'}</button>
      <span class="panel-meta">${metrics?.token?.hint ? `Key ends ${esc(metrics.token.hint)} · last push ${metrics.token.lastReceivedAt ? esc(date(metrics.token.lastReceivedAt)) : 'never'}` : 'No key issued'}</span>
    </div>
    ${secret ? notice(`Metrics key (shown once): ${secret.token}`, 'warning', 'lock') : ''}
    ${secret ? `<pre class="automation-output">curl -fsS -X POST '${esc(secret.url)}' -H 'content-type: application/json' -H 'x-avenoris-metrics-key: ${esc(secret.token)}' --data @/tmp/avenoris-metrics.json</pre>` : ''}
    <p class="section-note" style="margin-top:8px">The installer <code>deploy/vps/install-metrics.sh</code> runs <code>avenoris-metrics.sh</code> from a five-minute systemd timer. The script reads /proc and df, posts the JSON and exits. It adds no daemon, database or extra service and does not restart n8n.</p>
  </section>`;
}

function renderAutomationsPage() {
  const envelope = state.data?.automations;
  const unavailable = !envelope || envelope.__unavailable;
  const automations = envelope?.automations || [];
  const scheduler = envelope?.scheduler || { state: 'never' };
  const notifications = envelope?.notifications || null;
  const enabled = automations.filter((row) => row.enabled).length;
  const failing = automations.filter((row) => row.status === 'failing').length;
  const next = automations
    .filter((row) => row.nextRunAt)
    .sort((a, b) => Date.parse(a.nextRunAt) - Date.parse(b.nextRunAt))[0];
  const n8nWorkflows = state.data?.n8n?.workflows || [];
  const secret = state.schedulerSecret;
  $('#view').innerHTML = `
    ${pageHead('Workspace / Automation', 'Automation Center', 'Every automation with its company, service, live state, schedule and real run history. A definition is not called healthy until a real run succeeded.', `<span class="head-meta">${number(automations.length)} automations</span>`)}
    ${unavailable ? notice('The automation API is unavailable for this session.', 'bad') : ''}
    <section class="section">${metrics([
      { label: 'Automations', count: automations.length, note: 'stored definitions' },
      { label: 'Enabled', count: enabled, note: 'can be triggered' },
      { label: 'Failing', count: failing, note: 'last run failed', signal: failing > 0 },
      { label: 'Scheduler', value: esc(schedulerLabel(scheduler.state)), note: scheduler.lastTickAt ? `last ${date(scheduler.lastTickAt)}` : 'no heartbeat yet' }
    ])}</section>

    <section class="section">
      <div class="section-head"><div><h2 class="section-title">Scheduler heartbeat</h2><p class="section-note">Scheduled work runs on the server. It needs a cron to call the tick endpoint, or a host that invokes the Worker scheduled handler.</p></div>${schedulerBadge(scheduler.state)}</div>
      <div class="panel"><div class="panel-body">
        <div class="fact-list">
          <div class="fact-row"><span>Last heartbeat</span><strong>${scheduler.lastTickAt ? esc(date(scheduler.lastTickAt)) : 'Never'}</strong></div>
          <div class="fact-row"><span>Last tick source</span><strong>${scheduler.lastTickSource === 'cron' ? 'external cron or Worker scheduled handler' : scheduler.lastTickSource === 'manual' ? 'manual Run due now' : 'unknown'}</strong></div>
          <div class="fact-row"><span>Ticks recorded</span><strong>${number(scheduler.tickCount || 0)}</strong></div>
          <div class="fact-row"><span>Key</span><strong>${scheduler.tokenHint ? `issued, ends ${esc(scheduler.tokenHint)}` : 'not issued'}</strong></div>
        </div>
        ${scheduler.state === 'manual' ? notice('The last heartbeat came from the manual Run due now button. That does not prove cron runs while this browser is closed. Add the external cron below.', 'warning') : scheduler.state !== 'active' ? notice('While the heartbeat is missing or stale, scheduled automations do not run. Set the cron URL below or press Run due now while the app is open.', 'warning') : notice(scheduler.message, '')}
        ${secret ? notice(`Scheduler key (shown once): ${secret.token}`, 'warning', 'lock') : ''}
        <p class="section-note" style="margin:12px 0 6px">External cron: send <code>POST</code> to <code>${esc((notifications?.scheduler?.tickUrl || `${location.origin}/api/automations/tick`))}?workspace=${esc(state.me?.activeBusiness?.id || '')}</code> with header <code>x-avenoris-scheduler-key</code>. The server stores only a hash.</p>
        <div class="form-actions">
          <button class="button secondary small" type="button" data-scheduler-issue>${scheduler.tokenHint ? 'Rotate scheduler key' : 'Create scheduler key'}</button>
          <button class="button primary small" type="button" data-automation-tick>Run due now</button>
        </div>
      </div></div>
    </section>

    ${state.automationDetail ? renderAutomationDetail(state.automationDetail) : ''}

    <section class="section">
      <div class="section-head"><div><h2 class="section-title">Automations</h2><p class="section-note">Company first, then the automation. ON and OFF change the stored state that the scheduler reads.</p></div><span class="head-meta">${next ? `next ${esc(date(next.nextRunAt))}` : 'nothing scheduled'}</span></div>
      ${automations.length ? `<div class="automation-list">${automations.map(automationCard).join('')}</div>` : empty('No automations yet', 'Create a read-only Gmail and Calendar brief or map an existing n8n workflow. Nothing is created until you save it.', 'workflows')}
    </section>

    ${renderN8nWorkflows(state.data?.n8nCenter)}

    ${renderVpsResources(state.data?.vpsMetrics)}

    <section class="section">
      <div class="section-head"><div><h2 class="section-title">New automation</h2><p class="section-note">Read-only Google work uses no AI and costs no tokens. An n8n automation uses the signed webhook path that is already configured.</p></div></div>
      <form id="automation-create-form" class="panel"><div class="panel-body stack" style="gap:12px">
        <div class="form-row">
          <label class="field grow"><span>Name</span><input name="name" type="text" maxlength="120" required placeholder="Morning inbox and agenda"></label>
          <label class="field grow"><span>What it does</span><select name="actionKind" id="automation-action">${Object.entries(AUTOMATION_ACTIONS).map(([key, label]) => `<option value="${key}">${esc(label)}</option>`).join('')}</select></label>
        </div>
        <label class="field"><span>Description (optional)</span><input name="description" type="text" maxlength="500" placeholder="Reads important unread mail and today's calendar events."></label>
        <div class="form-row" id="automation-workflow-row" hidden>
          <label class="field grow"><span>Mapped n8n workflow</span><select name="workflowId"><option value="">Choose a stored workflow</option>${n8nWorkflows.map((workflow) => `<option value="${esc(workflow.id)}">${esc(workflow.name)}${workflow.active ? '' : ' (paused)'}</option>`).join('')}</select></label>
        </div>
        <div class="form-row">
          <label class="field grow"><span>Schedule</span><select name="scheduleType" id="automation-schedule-type"><option value="manual">Manual only</option><option value="daily">Every day</option><option value="interval">Every few minutes</option></select></label>
          <label class="field grow" hidden><span>Time (UTC)</span><input name="time" type="time" value="07:00"></label>
          <label class="field grow" hidden><span>Interval (minutes)</span><input name="minutes" type="number" min="5" max="1440" value="60"></label>
        </div>
        <label class="memory-check"><input name="enabled" type="checkbox" checked> Switch on after saving</label>
        <div class="form-actions"><button class="button primary" type="submit">Create real automation</button><span class="panel-meta">No AI call is made for the Google briefs.</span></div>
      </div></form>
    </section>`;
}

async function refreshAutomations() {
  try {
    state.data.automations = await api('/api/business/automations');
    renderPage();
  } catch (error) {
    toast(error.message);
  }
}

async function createAutomationFromForm(form) {
  const data = new FormData(form);
  const scheduleType = String(data.get('scheduleType') || 'manual');
  const actionKind = String(data.get('actionKind') || '');
  const payload = {
    name: String(data.get('name') || ''),
    description: String(data.get('description') || ''),
    actionKind,
    workflowId: String(data.get('workflowId') || ''),
    enabled: data.get('enabled') === 'on',
    schedule: scheduleType === 'daily'
      ? { type: 'daily', time: String(data.get('time') || '07:00') }
      : scheduleType === 'interval'
        ? { type: 'interval', minutes: Number(data.get('minutes') || 60) }
        : null
  };
  try {
    await api('/api/business/automations', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken },
      body: JSON.stringify(payload)
    });
    toast('Automation created.');
    await refreshAutomations();
  } catch (error) {
    toast(error.message);
  }
}

async function toggleAutomation(id, enabled) {
  try {
    await api(`/api/business/automations/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken },
      body: JSON.stringify({ enabled })
    });
    toast(enabled ? 'Automation switched on.' : 'Automation switched off. Future schedules are cleared.');
    await refreshAutomations();
    if (state.automationDetail?.automation?.id === id) await openAutomationDetail(id, { keepScroll: true });
  } catch (error) {
    toast(error.message);
  }
}

async function runAutomationNow(id) {
  try {
    const result = await api(`/api/business/automations/${encodeURIComponent(id)}/run`, {
      method: 'POST',
      headers: { 'x-csrf-token': state.me.csrfToken }
    });
    if (result.run?.status === 'failed') toast(`Run failed: ${result.run.errorMessage || 'inspect the history'}`);
    else toast(`Run completed: ${result.run?.summary || 'stored'}`);
    await refreshAutomations();
    await openAutomationDetail(id, { keepScroll: true });
  } catch (error) {
    toast(error.message);
  }
}

async function openAutomationDetail(id, { keepScroll = false } = {}) {
  try {
    state.automationDetail = await api(`/api/business/automations/${encodeURIComponent(id)}`);
    renderPage();
    if (!keepScroll) requestAnimationFrame(() => $('#automation-detail')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  } catch (error) {
    toast(error.message);
  }
}

async function deleteAutomationRow(id) {
  if (!window.confirm('Delete this automation and its stored run history?')) return;
  try {
    await api(`/api/business/automations/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { 'x-csrf-token': state.me.csrfToken }
    });
    if (state.automationDetail?.automation?.id === id) state.automationDetail = null;
    toast('Automation deleted.');
    await refreshAutomations();
  } catch (error) {
    toast(error.message);
  }
}

async function syncN8nCenter(force = true) {
  try {
    state.data.n8nCenter = await api(`/api/business/n8n/overview${force ? '?refresh=1' : ''}`);
    renderPage();
    return true;
  } catch (error) {
    toast(`n8n read failed: ${error.message}`);
    return false;
  }
}

async function toggleN8nRemoteWorkflow(id, active) {
  try {
    const result = await api(`/api/business/n8n/center/workflows/${encodeURIComponent(id)}/active`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken },
      body: JSON.stringify({ active })
    });
    toast(`n8n confirmed ${result.name || id} is ${result.active ? 'active' : 'inactive'} (HTTP ${result.status}).`);
    /* The toggle response already carries the confirmed state. Patch the view
       instead of forcing another n8n read on every switch flip. */
    const center = state.data?.n8nCenter;
    const row = (center?.workflows || []).find((workflow) => workflow.id === id);
    if (row) row.active = result.active;
    if (center?.counts) {
      center.counts.active = (center.workflows || []).filter((workflow) => workflow.active).length;
    }
    renderPage();
  } catch (error) {
    toast(`n8n did not change: ${error.message}`);
    await syncN8nCenter(false);
  }
}

async function openN8nCenterWorkflow(id) {
  try {
    state.n8nExecutionDetail = null;
    state.n8nCenterDetail = await api(`/api/business/n8n/center/workflows/${encodeURIComponent(id)}`);
    renderPage();
    requestAnimationFrame(() => $('#n8n-workflow-detail')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  } catch (error) {
    toast(`Could not read the workflow: ${error.message}`);
  }
}

async function openN8nExecution(id) {
  try {
    state.n8nCenterDetail = null;
    state.n8nExecutionDetail = await api(`/api/business/n8n/center/executions/${encodeURIComponent(id)}`);
    renderPage();
    requestAnimationFrame(() => $('#n8n-execution-detail')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  } catch (error) {
    toast(`Could not read the execution: ${error.message}`);
  }
}

async function createMetricsKey() {
  if (state.data?.vpsMetrics?.token?.hint && !window.confirm('Rotate the metrics key? The old VPS cron stops working.')) return;
  try {
    state.metricsSecret = await api('/api/business/vps/metrics/token', {
      method: 'POST',
      headers: { 'x-csrf-token': state.me.csrfToken }
    });
    toast('Metrics key created. Copy it now; it is not shown again.');
    state.data.vpsMetrics = await api('/api/business/vps/metrics');
    renderPage();
  } catch (error) {
    toast(error.message);
  }
}

async function issueSchedulerKey() {
  if (state.data?.automations?.scheduler?.tokenHint && !window.confirm('Rotate the scheduler key? The old cron URL stops working.')) return;
  try {
    const result = await api('/api/business/automations/scheduler', {
      method: 'POST',
      headers: { 'x-csrf-token': state.me.csrfToken }
    });
    state.schedulerSecret = result;
    toast('Scheduler key created. Copy it now; it is not shown again.');
    await refreshAutomations();
  } catch (error) {
    toast(error.message);
  }
}

async function runAutomationTick() {
  try {
    const result = await api('/api/business/automations/tick', {
      method: 'POST',
      headers: { 'x-csrf-token': state.me.csrfToken }
    });
    toast(`Scheduler tick: ${result.ran || 0} ran, ${result.failed || 0} failed, ${result.due || 0} due.`);
    await refreshAutomations();
  } catch (error) {
    toast(error.message);
  }
}

/* — Web Push setup — */
function urlBase64ToUint8Array(value) {
  const padding = '='.repeat((4 - (String(value).length % 4)) % 4);
  const binary = atob(String(value).replace(/-/g, '+').replace(/_/g, '/') + padding);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function isIosBrowser() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function renderPushSettingsPanel() {
  const push = notificationsData();
  const supportedApi = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const iosNeedsInstall = isIosBrowser() && navigator.standalone !== true;
  const active = (push?.subscriptions || []).filter((row) => row.status === 'active');
  const configured = Boolean(push?.configured && push?.vapidPublic);
  const permission = 'Notification' in window ? Notification.permission : 'unsupported';
  const blocked = permission === 'denied';
  const canEnable = configured && supportedApi && !blocked && !iosNeedsInstall;
  return `<section class="panel" id="notification-settings">
    <div class="panel-head"><h2>Phone notifications</h2><span class="panel-meta">Web Push · this device</span></div>
    <div class="panel-body">
      <p class="section-note">Avenoris sends a real push message from the server. The browser asks for permission only after you press Enable. In-app notifications stay available when push is blocked or unsupported.</p>
      <div class="fact-list" style="margin-top:12px">
        <div class="fact-row"><span>Browser support</span><strong>${supportedApi ? 'available' : 'not available in this browser'}</strong></div>
        <div class="fact-row"><span>Server push key</span><strong>${configured ? 'ready' : 'not configured'}</strong></div>
        <div class="fact-row"><span>Permission</span><strong>${esc(permission)}</strong></div>
        <div class="fact-row"><span>This account's devices</span><strong>${number((push?.subscriptions || []).length)}</strong></div>
      </div>
      ${!push ? notice('Notification settings could not be loaded. No device is shown as subscribed.', 'warning') : ''}
      ${!configured ? notice(push?.keyError || 'Push is not configured on the server. Set INTEGRATION_ENCRYPTION_KEY or the PUSH_VAPID_PUBLIC_KEY and PUSH_VAPID_PRIVATE_KEY deployment secrets.', 'warning') : ''}
      ${iosNeedsInstall ? notice('On iPhone, open this page in Safari, tap Share, then Add to Home Screen. Open Avenoris from the home screen before you enable notifications.', 'warning') : ''}
      ${!supportedApi ? notice('This browser cannot receive Web Push. Use a current Chrome, Edge or Safari on a compatible device. The in-app inbox still works.', 'warning') : ''}
      ${blocked ? notice('Notifications are blocked for this site. Open the browser site settings, allow notifications, then reload Avenoris.', 'warning') : ''}
      <div class="form-actions" style="margin-top:12px">
        <button class="button primary" type="button" data-push-enable ${canEnable ? '' : 'disabled'}>${iosNeedsInstall ? 'Install the app first' : permission === 'granted' && active.length ? 'Refresh this device' : 'Enable phone notifications'}</button>
        <button class="button secondary" type="button" data-push-test ${active.length ? '' : 'disabled'}>Send test notification</button>
        ${active.length ? `<button class="button ghost" type="button" data-push-disable>Remove this device</button>` : ''}
      </div>
      ${(push?.subscriptions || []).length ? `<div class="table-wrap" style="margin-top:14px"><table class="push-device-table"><thead><tr><th>Device</th><th>Status</th><th>Last success</th></tr></thead><tbody>
        ${push.subscriptions.map((row) => `<tr><td>${esc(short(row.device || row.endpointHost, 42))}</td><td>${esc(row.status)}</td><td>${row.lastSuccessAt ? esc(date(row.lastSuccessAt)) : 'never'}</td></tr>`).join('')}
      </tbody></table></div>${(push.subscriptions || []).some((row) => row.error) ? `<p class="section-note">${esc(short((push.subscriptions || []).find((row) => row.error)?.error || '', 160))}</p>` : ''}` : '<div class="small-empty" style="margin-top:12px">No device subscribed yet. This account gets in-app notifications only.</div>'}
      <form id="push-preferences-form" style="margin-top:16px">
        <p class="eyebrow">Which messages</p>
        <div class="push-preferences">
          ${(push?.categories || []).map((category) => `<label class="memory-check"><input type="checkbox" name="category" value="${esc(category.id)}" ${push?.preferences?.[category.id] ? 'checked' : ''}> <span><strong>${esc(category.label)}</strong><span class="panel-meta">${esc(category.description)}</span></span></label>`).join('') || '<p class="section-note">Notification categories load with this page. Reload if the list stays empty.</p>'}
        </div>
        <div class="form-actions"><button class="button secondary small" type="submit" ${push?.categories ? '' : 'disabled'}>Save notification choices</button></div>
      </form>
      <div class="push-event-log">
        <p class="eyebrow">Recent notification attempts</p>
        <p class="section-note">Every attempt is stored before delivery. A failed or suppressed push stays visible here even when no device received it. Sent means the push service accepted it, not that a phone showed it.</p>
        ${(push?.events || []).length ? (push.events || []).slice(0, 10).map((event) => {
          const tone = event.status === 'sent'
            ? 'live'
            : event.status === 'failed'
              ? 'failed'
              : event.status === 'partial'
                ? 'attention'
                : 'idle';
          const label = {
            sent: 'Push accepted',
            partial: 'Partly accepted',
            failed: 'Failed',
            no_subscription: 'No device',
            suppressed: 'Category off',
            pending: 'Queued'
          }[event.status] || event.status;
          return `<div class="push-event">
            <div class="push-event-main"><strong>${esc(event.title)}</strong><span>${esc(short(event.body, 160))}</span></div>
            <div class="push-event-meta"><span class="state ${tone}"><span class="status-dot ${tone === 'live' ? 'live' : tone}" aria-hidden="true"></span>${esc(label)}</span><small>${esc(date(event.createdAt))}</small>${event.confirmed ? '<small>confirmed on device</small>' : ''}${event.error ? `<small class="push-event-error">${esc(short(event.error, 120))}</small>` : ''}</div>
          </div>`;
        }).join('') : '<div class="small-empty" style="margin-top:10px">No notification attempts stored yet.</div>'}
      </div>
    </div>
  </section>`;
}

function refreshNotificationSurface() {
  if (['notifications', 'settings', 'workspace-settings'].includes(state.route)) renderPage();
}

/* A fresh install can have a registration that is not active yet. Wait for the
   worker, but never leave the button hanging. */
async function notificationRegistration() {
  if (!('serviceWorker' in navigator)) return null;
  const ready = navigator.serviceWorker.ready.catch(() => null);
  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), 8000));
  return Promise.race([ready, timeout]);
}

function pushSubscriptionUsesKey(subscription, publicKey) {
  try {
    const current = subscription?.options?.applicationServerKey;
    if (!current) return false;
    const actual = new Uint8Array(current);
    const expected = urlBase64ToUint8Array(publicKey);
    if (actual.length !== expected.length) return false;
    return actual.every((value, index) => value === expected[index]);
  } catch {
    return false;
  }
}

async function enablePushNotifications() {
  if (state.pushBusy) return;
  state.pushBusy = true;
  try {
    const push = notificationsData();
    if (!push?.configured || !push?.vapidPublic) throw new Error('Push is not configured on the server yet.');
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      throw new Error('This browser cannot receive Web Push. The in-app inbox keeps working.');
    }
    if (Notification.permission === 'denied') {
      throw new Error('Notifications are blocked for this site. Allow them in the browser settings, then reload Avenoris.');
    }
    /* Permission is requested only from this explicit click. */
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') throw new Error('Notification permission was not granted. The in-app inbox keeps working.');
    const registration = await notificationRegistration();
    if (!registration) throw new Error('The Avenoris worker is not ready. Reload the app and try again.');
    let existing = await registration.pushManager.getSubscription();
    /* A VAPID rotation invalidates an old subscription. Replace it instead of
       posting it again and waiting for the push service to reject it. */
    if (existing && !pushSubscriptionUsesKey(existing, push.vapidPublic)) {
      await existing.unsubscribe().catch(() => null);
      existing = null;
    }
    const subscription = existing || await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(push.vapidPublic)
    });
    await api('/api/business/notifications/subscribe', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken },
      body: JSON.stringify({ subscription: subscription.toJSON() })
    });
    state.pushSyncedAt = Date.now();
    let testFailure = null;
    try {
      const test = await api('/api/business/notifications/test', {
        method: 'POST',
        headers: { 'x-csrf-token': state.me.csrfToken }
      });
      if (!test.delivered) testFailure = test.event?.error || 'The push service did not accept the test message.';
    } catch (error) {
      testFailure = error.message;
    }
    await refreshNotifications({ render: false });
    refreshNotificationSurface();
    toast(testFailure
      ? `This device is subscribed, but the test push was not accepted: ${testFailure}`
      : 'This device is subscribed. The push service accepted a test message; check the phone to confirm it appeared.');
  } catch (error) {
    toast(error.message);
  } finally {
    state.pushBusy = false;
  }
}

async function sendTestPush() {
  try {
    const result = await api('/api/business/notifications/test', {
      method: 'POST',
      headers: { 'x-csrf-token': state.me.csrfToken }
    });
    if (result.delivered) toast('The push service accepted the test message. Check this phone to confirm it appeared.');
    else toast(result.event?.error || 'No device accepted the test push. Enable this device first.');
    await refreshNotifications({ render: false });
    refreshNotificationSurface();
  } catch (error) {
    toast(error.message);
  }
}

async function disablePushNotifications() {
  if (state.pushBusy) return;
  if (!window.confirm('Remove this device from Avenoris notifications? The in-app inbox stays available.')) return;
  state.pushBusy = true;
  try {
    let endpoint = '';
    let subscription = null;
    if ('serviceWorker' in navigator) {
      const registration = await navigator.serviceWorker.getRegistration().catch(() => null);
      subscription = await registration?.pushManager?.getSubscription?.().catch(() => null) || null;
      endpoint = subscription?.endpoint || '';
    }
    if (endpoint) {
      await api('/api/business/notifications/unsubscribe', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken },
        body: JSON.stringify({ endpoint })
      });
    }
    await subscription?.unsubscribe?.().catch(() => null);
    state.pushSyncedAt = 0;
    await refreshNotifications({ render: false });
    refreshNotificationSurface();
    toast(endpoint ? 'This device was removed from phone notifications.' : 'No browser subscription was stored for this device.');
  } catch (error) {
    toast(error.message);
  } finally {
    state.pushBusy = false;
  }
}

/* Renew the server copy after a browser restarted or the endpoint rotated.
   This never asks for permission and never creates a new subscription. */
async function syncPushDevice({ force = false } = {}) {
  if (state.pushSyncedAt && !force && Date.now() - state.pushSyncedAt < 6 * 60 * 60 * 1000) return;
  const push = notificationsData();
  if (!push?.configured || !push?.vapidPublic) return;
  /* Renew a record this account already chose to keep. A removed device must
     stay removed; only the explicit Enable button creates it again. */
  if (!(push.subscriptions || []).some((row) => row.status === 'active')) return;
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  try {
    const registration = await notificationRegistration();
    const subscription = await registration?.pushManager?.getSubscription?.();
    if (!subscription) return;
    if (!pushSubscriptionUsesKey(subscription, push.vapidPublic)) return;
    await api('/api/business/notifications/subscribe', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken },
      body: JSON.stringify({ subscription: subscription.toJSON() })
    });
    state.pushSyncedAt = Date.now();
  } catch {
    /* The inbox remains the fallback. No silent activation is attempted. */
  }
}

async function requestPaidApproval() {
  try {
    const result = await api('/api/business/ai/paid-approval', {
      method: 'POST',
      headers: { 'x-csrf-token': state.me.csrfToken }
    });
    toast(`One ${result.approval?.provider || 'paid'} run approved. It expires ${date(result.approval?.expiresAt)} and is used once.`);
    renderPage();
  } catch (error) {
    toast(error.message);
  }
}

async function savePushPreferences(form) {
  const categories = {};
  for (const category of notificationsData()?.categories || []) {
    categories[category.id] = Boolean(form.querySelector(`input[value="${category.id}"]`)?.checked);
  }
  try {
    await api('/api/business/notifications/preferences', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken },
      body: JSON.stringify({ categories })
    });
    toast('Notification choices saved.');
    await refreshNotifications({ render: false });
    refreshNotificationSurface();
  } catch (error) {
    toast(error.message);
  }
}

/* — AI budget — */
function aiBudgetPanel() {
  const envelope = state.data?.aiBudget;
  const budget = envelope && !envelope.__unavailable ? envelope.budget || null : null;
  if (!budget) {
    return `<section class="panel" id="ai-budget-panel">
      <div class="panel-head"><h2>Daily AI budget</h2><span class="panel-meta">unavailable</span></div>
      <div class="panel-body">${notice(envelope?.message || 'The budget endpoint is not available to this session.', 'warning')}</div>
    </section>`;
  }
  const settings = budget.settings || {};
  const warnings = budget.warnings || [];
  const canEdit = isOwner();
  const minute = budget.minute || {};
  const tokenShare = Math.min(1, Number(budget.used?.tokenPercent || 0) / 100);
  const requestShare = Math.min(1, Number(budget.used?.requestPercent || 0) / 100);
  const minuteShare = Math.min(1, Number(minute.tokenPercent || 0) / 100);
  const warningText = warnings.length
    ? warnings.slice(0, 3).map((warning) => warning.message).join(' ')
    : '';
  const inputValue = (value) => String(Math.round(Number(value) || 0));
  const agentInput = (agent, field, min, max, step) => `<input class="budget-input" type="number" min="${min}" max="${max}" step="${step}" value="${inputValue(agent[field])}" data-agent-field="${field}" aria-label="${esc(agent.label)} ${field === 'dailyTokenLimit' ? 'token' : 'request'} limit">`;
  const agentRows = (budget.agents || []).map((agent) => {
    const pct = Math.max(Number(agent.tokenPercent || 0), Number(agent.requestPercent || 0));
    const status = pct >= 100 ? 'at cap' : pct >= 85 ? 'close' : pct >= 70 ? 'watch' : 'within budget';
    return `<tr data-agent-key="${esc(agent.key)}">
      <td class="primary"><span class="agent-name">${esc(agent.label)}</span><span class="panel-meta" style="display:block">${esc(agent.priority)} priority</span></td>
      <td class="num">${canEdit ? `<span class="budget-used">${number(agent.usedTokens)} used</span>${agentInput(agent, 'dailyTokenLimit', 100, 200000, 100)}` : `${number(agent.usedTokens)} / ${number(agent.dailyTokenLimit)}`}</td>
      <td class="num">${canEdit ? `<span class="budget-used">${number(agent.usedRequests)} used</span>${agentInput(agent, 'dailyRequestLimit', 1, 1000, 1)}` : `${number(agent.usedRequests)} / ${number(agent.dailyRequestLimit)}`}</td>
      <td>${canEdit ? `<select class="budget-input" data-agent-field="priority" aria-label="${esc(agent.label)} priority">${['high', 'normal', 'low'].map((value) => `<option value="${value}"${agent.priority === value ? ' selected' : ''}>${value}</option>`).join('')}</select>` : esc(agent.priority)}</td>
      <td><span class="status-line">${statusDot(pct >= 100 ? 'failed' : pct >= 70 ? 'attention' : 'live')}${esc(status)}</span></td>
    </tr>`;
  }).join('');
  return `<section class="panel" id="ai-budget-panel">
    <div class="panel-head"><h2>Daily AI budget</h2><span class="panel-meta">rolling 24 hours · free provider only</span></div>
    <div class="panel-body">
      ${warnings.length ? notice(warningText, warnings.some((warning) => warning.severity === 'critical') ? 'bad' : 'warning') : notice('All seven agents are within their daily free allowance.', '', 'check')}
      <div class="budget-summary">
        <div>
          <span class="panel-meta">Tokens</span>
          <div class="budget-figure">${number(budget.used?.tokens || 0)}<span> / ${number(settings.dailyTokenLimit)}</span></div>
          <div class="bar-track" style="margin-top:8px"><span class="bar-fill" style="display:block;--p:${tokenShare}"></span></div>
          <span class="panel-meta">${number(budget.remaining?.tokens || 0)} tokens left</span>
        </div>
        <div>
          <span class="panel-meta">Requests</span>
          <div class="budget-figure">${number(budget.used?.requests || 0)}<span> / ${number(settings.dailyRequestLimit)}</span></div>
          <div class="bar-track" style="margin-top:8px"><span class="bar-fill" style="display:block;--p:${requestShare}"></span></div>
          <span class="panel-meta">${number(budget.remaining?.requests || 0)} requests left</span>
        </div>
        <div>
          <span class="panel-meta">This minute</span>
          <div class="budget-figure">${number(minute.tokens || 0)}<span> / ${number(minute.tokenLimit || settings.minuteTokenLimit)}</span></div>
          <div class="bar-track" style="margin-top:8px"><span class="bar-fill" style="display:block;--p:${minuteShare}"></span></div>
          <span class="panel-meta">${number(minute.remainingTokens || 0)} tokens · ${number(minute.remainingRequests || 0)} requests left</span>
        </div>
      </div>
      <div class="fact-list">
        <div class="fact-row"><span>Free allowance</span><strong>1,000 requests · 200,000 tokens per day</strong></div>
        <div class="fact-row"><span>Provider minute guard</span><strong>30 requests · 8,000 tokens</strong></div>
        <div class="fact-row"><span>Internal minute cap</span><strong>${number(settings.minuteRequestLimit)} requests · ${number(settings.minuteTokenLimit)} tokens</strong></div>
        <div class="fact-row"><span>Internal daily cap</span><strong>70% · ${number(settings.dailyTokenLimit)} tokens · ${number(settings.dailyRequestLimit)} requests</strong></div>
        <div class="fact-row"><span>Urgent reserve</span><strong>${esc(settings.urgentReservePercent)}% held for urgent tasks</strong></div>
        <div class="fact-row"><span>This month</span><strong>${number(budget.month?.tokens || 0)} / ${number(settings.monthlyTokenLimit)} tokens · ${number(budget.month?.requests || 0)} / ${number(settings.monthlyRequestLimit)} requests</strong></div>
        <div class="fact-row"><span>Next minute capacity</span><strong>${minute.nextReleaseAt ? esc(date(minute.nextReleaseAt)) : 'available now'}</strong></div>
        <div class="fact-row"><span>Next daily capacity</span><strong>${budget.nextWindowReleaseAt ? esc(date(budget.nextWindowReleaseAt)) : 'full allowance available'}</strong></div>
        <div class="fact-row"><span>Reused answers</span><strong>${number(budget.cacheHits || 0)} in the window</strong></div>
        <div class="fact-row"><span>Queued tasks</span><strong>${number(budget.queuedTasks || 0)} waiting for capacity</strong></div>
      </div>
      <p class="section-note">The cap leaves 30% of Groq's allowance unused for retries, failed calls and growth. A normal task stops at 85% of its budget; the last 15% is held for tasks marked urgent. An identical agent request within 15 minutes reuses the stored answer and spends no tokens. Source: Groq rate limits and a real header probe, checked ${esc(budget.checkedAt || '12 Dec 2026')}.</p>
      ${canEdit ? `<div class="form-row" style="margin-top:12px">
        <div class="field"><label for="budget-token-limit">Daily token cap</label><input id="budget-token-limit" type="number" min="1000" max="200000" step="1000" value="${inputValue(settings.dailyTokenLimit)}" data-budget-field="dailyTokenLimit"></div>
        <div class="field"><label for="budget-request-limit">Daily request cap</label><input id="budget-request-limit" type="number" min="10" max="1000" step="10" value="${inputValue(settings.dailyRequestLimit)}" data-budget-field="dailyRequestLimit"></div>
        <div class="field"><label for="budget-minute-token-limit">Minute token cap</label><input id="budget-minute-token-limit" type="number" min="3000" max="8000" step="100" value="${inputValue(settings.minuteTokenLimit)}" data-budget-field="minuteTokenLimit"></div>
        <div class="field"><label for="budget-minute-request-limit">Minute request cap</label><input id="budget-minute-request-limit" type="number" min="5" max="30" step="1" value="${inputValue(settings.minuteRequestLimit)}" data-budget-field="minuteRequestLimit"></div>
        <div class="field"><label for="budget-month-token-limit">Monthly token cap</label><input id="budget-month-token-limit" type="number" min="10000" max="6000000" step="10000" value="${inputValue(settings.monthlyTokenLimit)}" data-budget-field="monthlyTokenLimit"></div>
        <div class="field"><label for="budget-month-request-limit">Monthly request cap</label><input id="budget-month-request-limit" type="number" min="100" max="30000" step="100" value="${inputValue(settings.monthlyRequestLimit)}" data-budget-field="monthlyRequestLimit"></div>
      </div>` : ''}
    </div>
    <div class="table-wrap"><table class="data">
      <thead><tr><th>Specialist</th><th class="num">Tokens used / cap</th><th class="num">Requests used / cap</th><th>Priority</th><th>State</th></tr></thead>
      <tbody>${agentRows}</tbody>
    </table></div>
    ${canEdit ? `<div class="panel-foot"><button class="button primary" type="button" data-budget-save>Save budget</button><span class="spacer"></span><button class="button secondary" type="button" data-budget-resume ${Number(budget.queuedTasks || 0) ? '' : 'disabled'}>Resume queued</button></div>` : ''}
  </section>`;
}

async function saveAiBudget() {
  const panel = $('#ai-budget-panel');
  if (!panel) return;
  const field = (name) => Number(panel.querySelector(`[data-budget-field="${name}"]`)?.value);
  const agents = [...panel.querySelectorAll('[data-agent-key]')].map((row) => ({
    key: row.dataset.agentKey,
    dailyTokenLimit: Number(row.querySelector('[data-agent-field="dailyTokenLimit"]')?.value),
    dailyRequestLimit: Number(row.querySelector('[data-agent-field="dailyRequestLimit"]')?.value),
    priority: row.querySelector('[data-agent-field="priority"]')?.value || 'normal'
  }));
  try {
    await api('/api/business/ai-budget', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken },
      body: JSON.stringify({
        dailyTokenLimit: field('dailyTokenLimit'),
        dailyRequestLimit: field('dailyRequestLimit'),
        minuteTokenLimit: field('minuteTokenLimit'),
        minuteRequestLimit: field('minuteRequestLimit'),
        monthlyTokenLimit: field('monthlyTokenLimit'),
        monthlyRequestLimit: field('monthlyRequestLimit'),
        agents
      })
    });
    toast('AI budget saved.');
    await loadWorkspace();
  } catch (error) {
    toast(error.message);
  }
}

async function resumeAiBudgetQueue() {
  try {
    const result = await api('/api/business/ai-budget/resume', {
      method: 'POST',
      headers: { 'x-csrf-token': state.me.csrfToken }
    });
    toast(result.result?.attempted ? `${result.result.attempted} queued task(s) attempted.` : 'No task is waiting for capacity.');
    await loadWorkspace();
  } catch (error) {
    toast(error.message);
  }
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
          <div class="panel-head"><h2>AI roles</h2><span class="panel-meta">enforced server-side</span></div>
          <div class="panel-body">
            <div class="fact-list">
              <div class="fact-row"><span>Dashboard chat</span><strong>${esc(ai.chatProviderLabel || providerLabel(ai.chatProvider))} · ${esc(ai.chatModel || '—')} · ${ai.chatConfigured ? 'ready' : 'blocked'}</strong></div>
              <div class="fact-row"><span>Agent workers</span><strong>${esc(providerLabel(ai.provider))} · ${esc(ai.model || '—')} · free only</strong></div>
            </div>
            <div style="margin-top:12px">${notice('The dashboard chat uses the configured provider. The seven agents execute only on free providers; paid Claude is rejected for agent work.', '')}</div>
          </div>
        </section>

        ${aiBudgetPanel()}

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

        ${ai.paidApprovalRequired ? `<section class="panel">
          <div class="panel-head"><h2>Paid provider is blocked</h2><span class="panel-meta">owner decision</span></div>
          <div class="panel-body">
            ${notice('A dashboard chat request that needs Claude pauses here. Agent tasks never use Claude; they run on the free provider above. Nothing is sent to a paid provider until you approve one chat run.', 'warning')}
            <div class="fact-list" style="margin-top:12px">
              <div class="fact-row"><span>Blocked providers</span><strong>${esc((ai.blockedProviders || []).join(', ') || 'none')}</strong></div>
              <div class="fact-row"><span>Standing policy</span><strong>${ai.paidAllowed ? 'paid calls allowed by server setting' : 'free first, paid on one-time approval'}</strong></div>
            </div>
            <div class="form-actions" style="margin-top:12px">
              <button class="button primary" type="button" data-paid-approval>Approve one Claude run</button>
              <button class="button secondary" type="button" data-route="integrations">Add a free provider</button>
            </div>
            <p class="panel-meta" style="margin-top:10px">The approval expires after 10 minutes and is used at most once. It is stored server-side.</p>
          </div>
        </section>` : ''}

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
        <section class="runtime-card runtime-feature">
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
    ${owner ? `<section class="panel" style="margin-bottom:16px"><div class="panel-head"><h2>Invite a team member</h2><span class="panel-meta">owner only</span></div><div class="panel-body">
      <form id="team-form" class="settings-form">
        <div class="form-row">
          <div class="field"><label for="team-email">Email</label><input id="team-email" type="email" autocomplete="email" placeholder="member@company.com" required></div>
          <div class="field" style="align-self:end"><button class="button primary" type="submit">Create invitation</button></div>
        </div>
        <p class="section-note">A single-use link is created for this address. No access is granted until the recipient accepts it.</p>
        <div id="team-invite-result"></div>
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
        ${installPanel()}
        ${passwordPanel()}
        ${renderPushSettingsPanel()}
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

const CUSTOMER_STATES = {
  invited: { label: 'Invited', tone: 'attention' },
  connections: { label: 'Connecting', tone: 'attention' },
  testing: { label: 'Testing', tone: 'attention' },
  ready: { label: 'Ready for approval', tone: 'attention' },
  approved: { label: 'Approved', tone: 'live' },
  rejected: { label: 'Rejected', tone: 'failed' }
};

function customerState(customer) {
  if (customer.automation?.status === 'enabled') return { label: 'Enabled', tone: 'live' };
  return CUSTOMER_STATES[customer.onboarding?.status] || { label: 'In setup', tone: 'paused' };
}

function customerStatusLine(customer) {
  const meta = customerState(customer);
  return `<span class="status-line"><span class="status-dot ${meta.tone}"></span>${esc(meta.label)}</span>`;
}

function customerProgress(customer) {
  const progress = customer.onboarding?.progress || { percent: 0, steps: [] };
  return `<div class="customer-progress-head"><strong>${number(progress.percent)}%</strong><span>${number(progress.completed || 0)} of ${number(progress.total || 5)} steps</span></div>
    <div class="customer-progress" role="img" aria-label="${number(progress.percent)} percent complete"><span style="width:${Math.max(0, Math.min(100, Number(progress.percent) || 0))}%"></span></div>`;
}

function renderCustomersPage() {
  if (!ownerPageGuard('Customers')) return;
  const envelope = state.data?.customers;
  if (!envelope || envelope.__unavailable) {
    $('#view').innerHTML = `${pageHead('Agency / Onboarding', 'Customers', 'Create a tenant, issue a private connection link and approve automation only after a verified test.')}
      ${notice(envelope?.message || 'The customer API is unavailable.', 'warning')}`;
    return;
  }
  const customers = envelope.customers || [];
  const approved = customers.filter((row) => row.onboarding?.status === 'approved').length;
  const ready = customers.filter((row) => row.onboarding?.status === 'ready').length;
  const attention = customers.filter((row) => ['invited', 'connections', 'testing', 'ready'].includes(row.onboarding?.status)).length;
  const configured = envelope.requirements || {};
  $('#view').innerHTML = `
    ${pageHead('Agency / Onboarding', 'Customers', 'Each company is a separate tenant. The customer link opens only that company; it never opens the owner desk.', `<button class="button primary" type="button" data-customer-new>${icon('plus')} New customer</button>`)}
    ${metrics([
      { label: 'Customers', count: customers.length, note: 'isolated tenant rows' },
      { label: 'Approved', count: approved, note: 'owner decision recorded' },
      { label: 'Ready', count: ready, note: 'safe test passed' },
      { label: 'Needs attention', count: attention, note: 'setup or approval pending' }
    ])}
    ${(!configured.encryptionConfigured || !configured.n8nConfigured) ? `<div class="stack" style="margin-top:16px;gap:8px">
      ${!configured.encryptionConfigured ? notice('Integration encryption is not configured. Credentials cannot be stored until INTEGRATION_ENCRYPTION_KEY is set.', 'warning', 'lock') : ''}
      ${!configured.n8nConfigured ? notice('The shared n8n API key is not configured. Workflow mapping cannot be verified until N8N_BASE_URL and N8N_API_KEY are set.', 'warning', 'workflows') : ''}
    </div>` : ''}
    <div class="grid-main" style="margin-top:16px">
      <section class="panel">
        <div class="panel-head"><h2>Customer onboarding</h2><span class="panel-meta">${customers.length} customers</span></div>
        ${customers.length ? `<div class="table-wrap"><table class="data customer-table"><thead><tr><th>Company</th><th>Contact</th><th>Onboarding</th><th>Connection</th><th>Automation</th><th></th></tr></thead><tbody>
          ${customers.map((customer) => {
            const verified = (customer.integrations || []).filter((row) => row.status === 'verified').length;
            const failed = (customer.integrations || []).filter((row) => row.status === 'failed').length;
            return `<tr class="customer-row" data-customer-open="${esc(customer.id)}" tabindex="0">
              <td class="primary"><span class="client-identity"><span class="client-mark">${esc(initials(customer.name))}</span><span><strong>${esc(customer.name)}</strong><span>${esc(customer.industry)}</span></span></span></td>
              <td><strong>${esc(customer.contactName)}</strong><span class="task-sub">${esc(customer.contactEmail)}</span></td>
              <td>${customerStatusLine(customer)}${customerProgress(customer)}</td>
              <td>${verified ? `<span class="status-line"><span class="status-dot live"></span>${number(verified)} verified</span>` : `<span class="status-line"><span class="status-dot idle"></span>not ready</span>`}${failed ? `<span class="task-sub customer-fail">${number(failed)} failed</span>` : ''}</td>
              <td>${customer.workflow ? `<strong>${esc(customer.workflow.name)}</strong><span class="task-sub">${customer.workflow.active ? 'active in n8n' : 'inactive in n8n'}</span>` : '<span class="customer-muted">Not mapped</span>'}<span class="task-sub">${customer.automation ? esc(customer.automation.testStatus.replaceAll('_', ' ')) : 'No automation'}</span></td>
              <td class="num">${icon('chevron')}</td>
            </tr>`;
          }).join('')}
        </tbody></table></div>` : `<div class="panel-body">${empty('No customers yet', 'Create the first company. Avenoris creates its isolated tenant and the seven agents, then issues one private link.', 'team', '<button class="button primary" type="button" data-customer-new>Create customer</button>')}</div>`}
        <div class="panel-foot"><span class="panel-meta">Links are stored as hashes. Secrets are encrypted on the server.</span><span class="panel-meta">${configured.googleConfigured ? 'Google optional' : 'Google not required'}</span></div>
      </section>
      <div class="stack">
        ${panel('How onboarding works', 'no automatic activation', `<div class="panel-body"><ol class="customer-rule-list">
          <li><span>1</span><div><strong>Create the tenant</strong><p>Company data and seven agents are written to D1. No agent runs.</p></div></li>
          <li><span>2</span><div><strong>Send one private link</strong><p>The customer supplies the profile and connects a webhook, API or forwarding address.</p></div></li>
          <li><span>3</span><div><strong>Test, then approve</strong><p>A safe synthetic test runs before approval. Nothing is enabled automatically.</p></div></li>
        </ol></div>`)}
        ${panel('Configuration', 'server state', `<div class="panel-body"><div class="fact-list">
          <div class="fact-row"><span>Credential encryption</span><strong>${configured.encryptionConfigured ? 'configured' : 'missing'}</strong></div>
          <div class="fact-row"><span>Shared n8n API</span><strong>${configured.n8nConfigured ? 'configured' : 'missing'}</strong></div>
          <div class="fact-row"><span>Google OAuth</span><strong>optional</strong></div>
          <div class="fact-row"><span>Customer accounts</span><strong>not used</strong></div>
        </div><p class="section-note" style="margin-top:12px">A customer link is not a login. It cannot read the Agency Center, another customer, agents or billing.</p></div>`)}
      </div>
    </div>`;
}

function customerDetailHtml(payload) {
  const customer = payload?.customer;
  if (!customer) return notice('The customer record is unavailable.', 'warning');
  const link = customer.link || {};
  const workflow = customer.workflow;
  const automation = customer.automation;
  const integrations = customer.integrations || [];
  const providers = payload.providers || [];
  const requirements = payload.requirements || {};
  const steps = customer.onboarding?.progress?.steps || [];
  const currentToken = state.customerLink && state.customerLinkId === customer.id ? state.customerLink : null;
  const executionSecret = state.customerExecutionSecret && state.customerExecutionSecret.id === customer.id ? state.customerExecutionSecret.secret : null;
  const remote = state.customerRemote && state.customerRemote.id === customer.id ? state.customerRemote : null;
  const test = (payload.tests || [])[0] || null;
  return `
    <p class="detail-kicker">Agency / Customer onboarding</p>
    <div class="detail-head"><span class="glyph">${icon('team')}</span><div><h2 id="inspector-title">${esc(customer.name)}</h2><p>${esc(customer.industry)} · ${esc(customer.contactName)} · ${esc(customer.contactEmail)}</p></div></div>
    <div class="customer-detail-status">${customerStatusLine(customer)}<span class="panel-meta">${esc(customer.workspaceStatus)} tenant</span></div>
    ${customer.onboarding?.rejectedReason ? notice(customer.onboarding.rejectedReason, 'bad', 'alert') : ''}
    <section class="detail-section"><div class="customer-progress-head"><h3>Onboarding</h3><span>${number(customer.onboarding?.progress?.percent || 0)}%</span></div>
      <div class="customer-progress" role="img" aria-label="${number(customer.onboarding?.progress?.percent || 0)} percent complete"><span style="width:${Math.max(0, Math.min(100, Number(customer.onboarding?.progress?.percent) || 0))}%"></span></div>
      <div class="customer-step-list">${steps.map((step) => `<div class="customer-step"><span class="status-dot ${step.done ? 'live' : 'idle'}"></span><span><strong>${esc(step.label)}</strong><small>${esc(step.detail)}</small></span><span class="customer-step-state">${step.done ? 'Done' : 'Open'}</span></div>`).join('')}</div>
    </section>
    <section class="detail-section"><h3>Connection link</h3>
      <div class="detail-grid">
        <div class="detail-field"><span>Status</span><strong>${esc(link.status || 'missing')}</strong></div>
        <div class="detail-field"><span>Hint</span><strong>${esc(link.hint || 'not issued')}</strong></div>
        <div class="detail-field"><span>Expires</span><strong>${esc(link.expiresAt ? date(link.expiresAt) : 'not set')}</strong></div>
      </div>
      ${currentToken ? `<div class="customer-secret"><span>New link, shown once</span><code>${esc(currentToken)}</code><button class="button secondary small" type="button" data-customer-copy-link>${icon('external')} Copy link</button></div>` : ''}
      <div class="form-actions compact">
        <button class="button primary small" type="button" data-customer-link="${esc(customer.id)}">${icon('refresh')} ${link.status === 'active' ? 'Regenerate link' : 'Issue link'}</button>
        ${link.status === 'active' ? `<button class="button danger small" type="button" data-customer-link-revoke="${esc(customer.id)}">Revoke link</button>` : ''}
      </div>
      <p class="section-note">Regenerating replaces the old link immediately. The raw token is never stored.</p>
    </section>
    <section class="detail-section"><h3>Integrations</h3>
      <div class="detail-list">${providers.filter((provider) => provider.available).map((provider) => {
        const row = integrations.find((item) => item.provider === provider.id);
        return `<div class="detail-list-row"><span>${esc(provider.label)}<small>${esc(row ? row.lastTestDetail || row.status : 'not connected')}</small></span><b>${row ? `<span class="status-line"><span class="status-dot ${row.status === 'verified' ? 'live' : row.status === 'failed' ? 'failed' : 'idle'}"></span>${esc(row.status)}</span>` : 'Missing'}</b></div>`;
      }).join('')}</div>
      ${providers.some((provider) => provider.optional) ? `<p class="section-note">Google is optional and not required for onboarding. The current customer link does not run Google OAuth.</p>` : ''}
      ${integrations.some((row) => row.status === 'verified') ? `<button class="button danger small" type="button" data-customer-revoke-creds="${esc(customer.id)}">Revoke stored credentials</button>` : ''}
    </section>
    <section class="detail-section"><h3>Workflow mapping</h3>
      ${workflow ? `<div class="detail-grid"><div class="detail-field"><span>Workflow</span><strong>${esc(workflow.name)}</strong></div><div class="detail-field"><span>n8n state</span><strong>${workflow.active ? 'active' : 'inactive'}</strong></div><div class="detail-field"><span>Verified</span><strong>${esc(relative(workflow.lastVerifiedAt))}</strong></div></div>` : notice('No n8n workflow is mapped to this customer.', 'warning', 'workflows')}
      ${requirements.n8nConfigured ? `<div class="form-actions compact"><button class="button secondary small" type="button" data-customer-load-workflows="${esc(customer.id)}">${icon('refresh')} ${remote ? 'Reload n8n list' : 'Load n8n workflows'}</button></div>
        ${remote ? `<form id="customer-workflow-form" data-customer-id="${esc(customer.id)}" class="form-stack compact-form"><label class="field"><span>Verified workflow</span><select name="remoteId" required>${remote.workflows.map((row) => `<option value="${esc(row.id)}">${esc(row.name)}${row.active ? '' : ' · inactive'}</option>`).join('')}</select></label><div class="form-actions compact"><button class="button primary small" type="submit">Map workflow</button><span class="panel-meta">Read from n8n. No workflow is changed.</span></div></form>` : ''}` : notice('Set N8N_BASE_URL and N8N_API_KEY to map a real workflow.', 'warning', 'lock')}
    </section>
    <section class="detail-section"><h3>Test and approval</h3>
      <div class="detail-grid"><div class="detail-field"><span>Safe test</span><strong>${esc(automation?.testStatus || 'not run')}</strong></div><div class="detail-field"><span>Automation</span><strong>${esc(automation?.status || 'not configured')}</strong></div><div class="detail-field"><span>Tested</span><strong>${esc(automation?.testedAt ? relative(automation.testedAt) : 'never')}</strong></div></div>
      ${automation?.testDetail ? `<p class="section-note">${esc(automation.testDetail)}</p>` : ''}
      ${test?.output ? `<pre class="code-block">${esc(JSON.stringify(test.output, null, 2))}</pre>` : ''}
      <div class="form-actions compact">
        <button class="button secondary small" type="button" data-customer-test="${esc(customer.id)}"${!workflow ? ' disabled' : ''}>${icon('check')} Run safe test</button>
        ${automation?.testStatus === 'passed' && automation?.status !== 'approved' && automation?.status !== 'enabled' ? `<button class="button primary small" type="button" data-customer-approve="${esc(customer.id)}">Approve</button><button class="button danger small" type="button" data-customer-reject="${esc(customer.id)}">Reject</button>` : ''}
        ${automation?.status === 'approved' ? `<button class="button primary small" type="button" data-customer-enable="${esc(customer.id)}">Enable automation</button>` : ''}
      </div>
      <p class="section-note">The safe test validates the profile, a verified integration, the mapped active workflow and a synthetic payload. It states explicitly that no n8n execution is triggered.</p>
    </section>
    <section class="detail-section"><h3>n8n execution status</h3>
      <div class="detail-grid"><div class="detail-field"><span>Execution token</span><strong>${customer.execution?.tokenConfigured ? `configured ${esc(customer.execution.hint)}` : 'not configured'}</strong></div></div>
      ${executionSecret ? `<div class="customer-secret"><span>Signing secret, shown once</span><code>${esc(executionSecret)}</code></div><p class="section-note">Send it to: <code>${esc(customer.execution?.url || '')}</code>. Sign <code>&lt;timestamp&gt;.&lt;body&gt;</code> with HMAC-SHA256.</p>` : ''}
      <div class="form-actions compact"><button class="button secondary small" type="button" data-customer-execution-token="${esc(customer.id)}">${customer.execution?.tokenConfigured ? 'Rotate execution token' : 'Create execution token'}</button></div>
      ${(payload.executions || []).length ? `<div class="detail-list">${payload.executions.map((event) => `<div class="detail-list-row"><span>${esc(event.remoteExecutionId)}<small>${esc(event.error || event.remoteWorkflowId)}</small></span><b><span class="status-line"><span class="status-dot ${event.status === 'failed' ? 'failed' : event.status === 'completed' ? 'live' : 'attention'}"></span>${esc(event.status)}</span></b></div>`).join('')}</div>` : `<p class="section-note">No signed execution event has been received.</p>`}
    </section>
    <section class="detail-section danger-zone"><h3>Delete customer</h3><p class="section-note">Only a tenant without a signed-in account can be deleted. This revokes the link and deletes integrations and credentials.</p>
      <form id="customer-delete-form" data-customer-id="${esc(customer.id)}" class="form-stack compact-form"><label class="field"><span>Type ${esc(customer.name)} to confirm</span><input name="confirmName" autocomplete="off" required></label><div class="form-actions compact"><button class="button danger small" type="submit">Delete customer</button></div></form>
    </section>`;
}

async function openCustomerCreate() {
  state.customerDetail = null;
  openInspector(`
    <p class="detail-kicker">Agency / Customers</p>
    <div class="detail-head"><span class="glyph">${icon('plus')}</span><div><h2 id="inspector-title">New customer</h2><p>Creates one isolated tenant and seven Groq agents. Nothing runs automatically.</p></div></div>
    <form id="customer-create-form" class="form-stack customer-create-form">
      <div class="detail-section"><h3>Company</h3>
        <label class="field"><span>Company name</span><input name="companyName" maxlength="100" required></label>
        <label class="field"><span>Industry</span><select name="industry">${INDUSTRIES.map((industry) => `<option>${esc(industry)}</option>`).join('')}</select></label>
        <label class="field"><span>Website (optional)</span><input name="website" type="url" placeholder="https://" inputmode="url"></label>
      </div>
      <div class="detail-section"><h3>Primary contact</h3>
        <label class="field"><span>Contact name</span><input name="contactName" maxlength="80" required></label>
        <label class="field"><span>Email</span><input name="email" type="email" autocomplete="email" required></label>
        <label class="field"><span>Phone (optional)</span><input name="phone" maxlength="40" autocomplete="tel"></label>
      </div>
      <div class="detail-section"><h3>First automation</h3>
        <label class="field"><span>Goal (optional)</span><textarea name="automationGoal" rows="3" maxlength="800" placeholder="For example: draft a reply to every new inquiry."></textarea></label>
        <label class="field"><span>Internal notes (optional)</span><textarea name="notes" rows="2" maxlength="1500"></textarea></label>
      </div>
      <p class="section-note">The customer receives one link. The raw token is shown once and stored only as a hash.</p>
      <div class="form-actions"><button class="button primary" type="submit">Create customer</button><span class="panel-meta">No external call</span></div>
    </form>`);
}

async function openCustomerDetail(id) {
  try {
    const payload = await api(`/api/owner/customers/${encodeURIComponent(id)}`);
    state.customerDetail = payload;
    state.customerDetailId = id;
    openInspector(customerDetailHtml(payload));
  } catch (error) {
    toast(error.message);
  }
}

async function refreshCustomerDetail(id = state.customerDetailId) {
  if (!id) return;
  try {
    const payload = await api(`/api/owner/customers/${encodeURIComponent(id)}`);
    state.customerDetail = payload;
    openInspector(customerDetailHtml(payload));
  } catch (error) {
    toast(error.message);
  }
}

async function createCustomerFromForm(form) {
  const button = form.querySelector('button[type="submit"]');
  if (button) button.disabled = true;
  try {
    const data = Object.fromEntries(new FormData(form).entries());
    const result = await api('/api/owner/customers', {
      method: 'POST',
      headers: csrfJson(),
      body: JSON.stringify(data)
    });
    state.customerLink = result.onboardingUrl;
    state.customerLinkId = result.customer.id;
    state.customerExecutionSecret = null;
    state.customerRemote = null;
    toast('Customer created. The private link is shown once.');
    await loadPlatformWorkspace();
    await openCustomerDetail(result.customer.id);
  } catch (error) {
    if (button) button.disabled = false;
    toast(error.message);
  }
}

async function customerLinkAction(id, method) {
  try {
    const result = await api(`/api/owner/customers/${encodeURIComponent(id)}/link`, { method, headers: csrfJson() });
    if (method === 'POST') {
      state.customerLink = result.onboardingUrl;
      state.customerLinkId = id;
      toast('New link issued. The old link no longer works.');
    } else {
      state.customerLink = null;
      toast('Connection link revoked.');
    }
    await refreshCustomerDetail(id);
  } catch (error) {
    toast(error.message);
  }
}

async function customerAction(id, action, body = {}) {
  try {
    const result = await api(`/api/owner/customers/${encodeURIComponent(id)}/${action}`, {
      method: 'POST',
      headers: csrfJson(),
      body: JSON.stringify(body)
    });
    return result;
  } catch (error) {
    toast(error.message);
    return null;
  }
}

async function runCustomerTest(id) {
  const result = await customerAction(id, 'test');
  if (!result) return;
  toast(result.status === 'passed' ? 'Safe test passed. No n8n workflow was executed.' : result.detail);
  await refreshCustomerDetail(id);
}

async function decideCustomer(id, decision) {
  const result = await customerAction(id, 'approval', { decision });
  if (!result) return;
  toast(decision === 'approve' ? 'Automation approved. It is still disabled.' : 'Automation rejected.');
  await refreshCustomerDetail(id);
}

async function enableCustomerAutomation(id) {
  const result = await customerAction(id, 'enable');
  if (!result) return;
  toast('Automation enabled.');
  await refreshCustomerDetail(id);
}

async function issueCustomerExecutionToken(id) {
  const result = await customerAction(id, 'execution-token');
  if (!result) return;
  state.customerExecutionSecret = { id, secret: result.secret };
  toast('Execution token issued. The secret is shown once.');
  await refreshCustomerDetail(id);
}

async function loadCustomerWorkflows(id) {
  try {
    const result = await api(`/api/owner/customers/${encodeURIComponent(id)}/n8n-workflows`);
    state.customerRemote = { id, ...result };
    openInspector(customerDetailHtml(state.customerDetail));
  } catch (error) {
    toast(error.message);
  }
}

async function mapCustomerWorkflow(form) {
  const id = form.dataset.customerId;
  const button = form.querySelector('button[type="submit"]');
  if (button) button.disabled = true;
  try {
    const remoteId = new FormData(form).get('remoteId');
    await api(`/api/owner/customers/${encodeURIComponent(id)}/workflow`, {
      method: 'POST',
      headers: csrfJson(),
      body: JSON.stringify({ remoteId })
    });
    state.customerRemote = null;
    toast('Workflow verified in n8n and mapped.');
    await refreshCustomerDetail(id);
  } catch (error) {
    if (button) button.disabled = false;
    toast(error.message);
  }
}

async function deleteCustomerFromForm(form) {
  const id = form.dataset.customerId;
  const button = form.querySelector('button[type="submit"]');
  if (button) button.disabled = true;
  try {
    const confirmName = new FormData(form).get('confirmName');
    await api(`/api/owner/customers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: csrfJson(),
      body: JSON.stringify({ confirmName })
    });
    state.customerDetail = null;
    state.customerDetailId = null;
    closeInspector();
    toast('Customer deleted. Credentials and link removed.');
    await loadPlatformWorkspace();
  } catch (error) {
    if (button) button.disabled = false;
    toast(error.message);
  }
}

async function copyCustomerLink() {
  if (!state.customerLink) return;
  try {
    await navigator.clipboard.writeText(state.customerLink);
    toast('Connection link copied.');
  } catch {
    toast('The link could not be copied. Select it and copy manually.');
  }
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
        ${passwordPanel()}
        ${installPanel()}
        ${state.me?.activeBusiness && isOwner() ? renderPushSettingsPanel() : ''}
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
  const proposalEnvelope = state.data.ownerProposals;
  const proposals = proposalEnvelope && !proposalEnvelope.__unavailable ? proposalEnvelope.proposals || [] : [];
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

    <section class="panel" style="margin-top:16px">
      <div class="panel-head"><h2>Automation proposals</h2><span class="panel-meta">${plural(proposals.length, 'proposal')} · separate from workspace approval</span></div>
      ${state.ownerTriggerSecret ? `<div class="panel-body"><div class="notice warning"><strong>Customer trigger secret for ${esc(state.ownerTriggerSecret.title)}</strong><p>Give this to the customer through a secure channel. It is shown once.</p><code class="workflow-url">${esc(state.ownerTriggerSecret.secret)}</code></div></div>` : ''}
      ${proposalEnvelope?.__unavailable ? `<div class="panel-body">${notice(proposalEnvelope.message || 'Automation proposals are unavailable.', 'warning')}</div>` : proposals.length ? `
      <div class="table-wrap"><table class="data requests">
        <thead><tr><th>Business</th><th>Proposal</th><th>Status</th><th>Received</th><th class="actions">Decision</th></tr></thead>
        <tbody>${proposals.map((proposal) => `<tr>
          <td class="primary">${esc(proposal.businessName || proposal.businessId)}<span class="task-sub">${esc(short(proposal.problem, 120))}</span></td>
          <td class="request-cell"><span class="request-type">${esc(proposal.trigger?.type || 'automation')}</span><p class="request-goal">${esc(proposal.title)}</p><span class="task-sub">${plural((proposal.steps || []).length, 'step')} · ${plural((proposal.approvals || []).length, 'approval gate')}</span></td>
          <td><span class="status-line">${statusDot(proposal.status)}${esc(statusMeta(proposal.status).label)}</span>${proposal.reviewNote ? `<span class="task-sub">${esc(proposal.reviewNote)}</span>` : ''}</td>
          <td class="nowrap">${esc(relative(proposal.createdAt))}</td>
          <td class="actions"><div class="row-actions">
            ${proposal.status === 'in_review' ? `<button class="button small primary" type="button" data-proposal-review="approve" data-proposal="${esc(proposal.id)}">Approve</button><button class="button small secondary" type="button" data-proposal-edit="${esc(proposal.id)}">Edit + approve</button><button class="button small ghost" type="button" data-proposal-review="reject" data-proposal="${esc(proposal.id)}">Reject</button>` : ''}
            ${proposal.status === 'approved' ? `<button class="button small primary" type="button" data-proposal-implement="${esc(proposal.id)}">Implement</button>` : ''}
            ${['configured', 'paused'].includes(proposal.status) ? `<button class="button small secondary" type="button" data-proposal-test="${esc(proposal.id)}">Test &amp; validate</button>` : ''}
            ${['tested', 'paused'].includes(proposal.status) ? `<button class="button small primary" type="button" data-proposal-activate="${esc(proposal.id)}">Activate</button>` : ''}
            ${proposal.status === 'active' ? `<button class="button small ghost" type="button" data-proposal-pause="${esc(proposal.id)}">Pause</button>` : ''}
            ${['configured', 'tested', 'active', 'paused'].includes(proposal.status) ? `<button class="button small ghost" type="button" data-proposal-inspect="${esc(proposal.id)}">Inspect</button>` : ''}
            ${['active', 'rejected'].includes(proposal.status) ? `<span class="task-sub">${esc(proposal.status === 'active' ? 'Operating' : 'Closed')}</span>` : ''}
          </div></td>
        </tr>`).join('')}</tbody>
      </table></div>` : `<div class="panel-body">${empty('No automation proposals', 'A customer request for an automation appears here for review. Approval, implementation and activation are separate stored decisions.', 'workflows')}</div>`}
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

/* — Potential customers and notifications — */
const LEAD_STATUS_META = Object.freeze({
  new: { label: 'New', tone: 'attention' },
  researching: { label: 'Researching', tone: 'idle' },
  qualified: { label: 'Qualified', tone: 'live' },
  interesting: { label: 'Interesting', tone: 'attention' },
  rejected: { label: 'Rejected', tone: 'failed' },
  contacted: { label: 'Contacted', tone: 'paused' },
  converted: { label: 'Converted', tone: 'live' }
});

const NOTIFICATION_CATEGORY_LABELS = Object.freeze({
  lead_found: 'Potential customer found',
  customer_request: 'Customer request',
  proposal_review: 'Proposal review',
  workflow_validated: 'Workflow validated',
  workflow_activated: 'Automation activated',
  workflow_paused: 'Automation paused',
  automation_completed: 'Automation completed',
  automation_failed: 'Automation failed',
  automation_repeated_failure: 'Automation keeps failing',
  integration_disconnected: 'Integration needs attention',
  approval_needed: 'Approval needed',
  agent_blocked: 'Agent blocked',
  critical_error: 'System error',
  test_notification: 'Test notification',
  security_event: 'Security event',
  task_completed: 'Task completed'
});

function leadStatusMeta(status) {
  return LEAD_STATUS_META[status] || { label: String(status || 'Unknown').replaceAll('_', ' '), tone: 'idle' };
}

function leadsData() {
  const data = state.data?.leads;
  return data && !data.__unavailable ? data : null;
}

function notificationsData() {
  const data = state.data?.notifications;
  return data && !data.__unavailable ? data : null;
}

function leadSourceLabel() {
  return leadsData()?.research?.sourceName || 'Public business records';
}

function leadCountLabel() {
  const data = leadsData();
  if (!data) return 'Unavailable';
  const counts = data.counts || {};
  return `${number(counts.new || 0)} new · ${number(counts.qualified || 0)} qualified`;
}

function notificationCountLabel() {
  const data = notificationsData();
  if (!data) return 'Unavailable';
  const unread = Number(data.unread || 0);
  return unread ? `${number(unread)} unread` : 'All read';
}

function notificationDeliveryLabel() {
  const data = notificationsData();
  if (!data) return 'Status unavailable';
  if (!data.configured) return 'Push not configured';
  return data.subscriptions?.length ? `${number(data.subscriptions.length)} push endpoint${data.subscriptions.length === 1 ? '' : 's'} on record` : 'No push endpoint on record';
}

function leadTone(confidence) {
  return confidence === 'high' ? 'live' : confidence === 'medium' ? 'attention' : 'idle';
}

function leadFromList(id) {
  return (leadsData()?.leads || []).find((lead) => lead.id === id) || null;
}

function leadContact(lead) {
  return lead?.contact || {};
}

function leadContactVerified(lead) {
  return Boolean(leadContact(lead).verified);
}

function safeExternalHref(url) {
  const value = String(url || '').trim();
  return /^https?:\/\//i.test(value) ? value : '#';
}

function safeInternalHref(url, fallback = '/os/#notifications') {
  const value = String(url || '').trim();
  return value === '/os/' || value.startsWith('/os/#') || value.startsWith('/os/') ? value : fallback;
}

function safeWebLink(url, label = '') {
  const value = String(url || '').trim();
  if (!/^https?:\/\//i.test(value)) return esc(label || value || '—');
  return `<a href="${esc(value)}" target="_blank" rel="noopener noreferrer">${esc(label || value)}</a>`;
}

function leadRow(lead, compact = false) {
  const meta = leadStatusMeta(lead.status);
  const contact = leadContact(lead);
  const reason = lead.whySelected || 'Stored public record; no selection reason was returned.';
  return `<button class="lead-row${compact ? ' compact' : ''}" type="button" data-lead-open="${esc(lead.id)}" data-lead-row data-lead-filter-status="${esc(lead.status)}" data-lead-filter-text="${esc(`${lead.name || ''} ${lead.industryLabel || ''} ${lead.location || ''}`.toLowerCase())}">
    <span class="lead-row-main">
      <span class="lead-row-title"><strong>${esc(lead.name || 'Unnamed business')}</strong><span class="lead-state ${meta.tone}">${esc(meta.label)}</span></span>
      <span class="lead-row-meta">${esc(lead.industryLabel || lead.industry || 'Industry unknown')} · ${esc(lead.location || 'Location unknown')}</span>
      <span class="lead-row-why">${esc(short(reason, compact ? 96 : 150))}</span>
      <span class="lead-row-tags">
        <span class="lead-tag ${leadTone(lead.confidence)}">${esc(lead.confidence || 'low')} confidence</span>
        <span class="lead-tag ${leadContactVerified(lead) ? 'live' : 'idle'}">${leadContactVerified(lead) ? 'Contact verified' : 'Contact unverified'}</span>
        ${lead.domain ? `<span class="lead-tag">${esc(lead.domain)}</span>` : ''}
      </span>
    </span>
    <span class="list-chevron">${icon('chevron')}</span>
  </button>`;
}

function leadStatusFilter(status, label, count) {
  const active = state.leadStatus === status;
  return `<button class="filter-chip${active ? ' active' : ''}" type="button" data-lead-filter="${esc(status)}" aria-pressed="${active ? 'true' : 'false'}">${esc(label)} <span>${number(count || 0)}</span></button>`;
}

function leadFilteredCounts(data) {
  const counts = data?.counts || {};
  const total = Number(counts.total || (data?.leads || []).length || 0);
  return { ...counts, total };
}

function leadListEmpty() {
  return `<div class="lead-filter-empty" id="lead-filter-empty" hidden><div class="small-empty">No stored lead matches this filter.</div></div>`;
}

function renderLeadResearchForm() {
  if (!isOwner()) return notice('Only the workspace owner can start customer research. Nothing was sent.', 'warning', 'lock');
  return `<section class="panel lead-research-panel">
    <div class="panel-head"><h2>Find potential customers</h2><span class="panel-meta">real public research · no paid AI</span></div>
    <form id="lead-research-form" class="panel-body settings-form">
      <div class="form-row lead-research-row">
        <div class="field"><label for="lead-industry">Industry or search</label><input id="lead-industry" name="industry" maxlength="120" required placeholder="Barbershops, construction, restaurants" autocomplete="off"><datalist id="lead-industry-options"><option value="Barbershops"><option value="Construction"><option value="Restaurants"><option value="Cleaning"><option value="Plumbers"><option value="Accountants"><option value="Real estate"><option value="Dentists"></datalist></div>
        <div class="field"><label for="lead-location">Location</label><input id="lead-location" name="location" maxlength="120" required placeholder="Amsterdam" autocomplete="off"></div>
        <div class="field lead-count-field"><label for="lead-count">How many</label><select id="lead-count" name="count"><option value="1">1</option><option value="2">2</option><option value="3" selected>3</option><option value="4">4</option><option value="5">5</option><option value="10">10</option></select></div>
      </div>
      <div class="form-actions"><button class="button primary" type="submit" ${state.leadsBusy ? 'disabled' : ''}>${state.leadsBusy ? 'Researching public records…' : 'Research potential customers'}</button><span class="panel-meta" id="lead-research-status" role="status" aria-live="polite">${state.leadsBusy ? 'Reading public listings. This can take up to 35 seconds. Do not close the tab.' : 'A bounded public search. Sources are stored. No customer is contacted.'}</span></div>
    </form>
  </section>`;
}

function renderLeadsPage() {
  if (state.selectedLeadId) return renderLeadDetailPage();
  const data = leadsData();
  const envelope = state.data?.leads;
  const counts = leadFilteredCounts(data);
  const rows = data?.leads || [];
  const source = data?.research;
  $('#view').innerHTML = `
    ${pageHead('Workspace / Growth', 'Potential customers', 'Research real businesses, keep the evidence beside every claim, and decide personally who to contact.', `
      <span class="head-meta">${data ? `${number(counts.total || 0)} stored` : 'Lead data unavailable'}</span>
      <button class="button secondary" type="button" data-lead-refresh>${icon('refresh')} Refresh</button>
    `)}
    ${envelope?.__unavailable ? notice(envelope.message || 'The potential-customer API is unavailable. No lead data was inferred.', 'warning') : ''}
    ${renderLeadResearchForm()}
    ${data ? metrics([
      { label: 'Total leads', count: Number(counts.total || 0), note: 'Stored in this workspace' },
      { label: 'New', count: Number(counts.new || 0), note: 'Awaiting your review' },
      { label: 'Qualified', count: Number(counts.qualified || 0), note: 'Enough public evidence' },
      { label: 'Interesting', count: Number(counts.interesting || 0), note: 'Your shortlist' }
    ]) : ''}
    <div class="lead-workbench">
      <section class="panel lead-list-panel">
        <div class="panel-head"><h2>Stored prospects</h2><span class="panel-meta">${esc(source?.sourceName || 'No source loaded')}</span></div>
        <div class="lead-toolbar">
          <div class="field grow"><label for="lead-search">Search leads</label><input id="lead-search" type="search" placeholder="Business, industry or city" autocomplete="off" value="${esc(state.leadQuery || '')}"></div>
          <div class="lead-filters" role="group" aria-label="Filter by lead status">
            ${leadStatusFilter('all', 'All', counts.total)}
            ${leadStatusFilter('new', 'New', counts.new)}
            ${leadStatusFilter('researching', 'Researching', counts.researching)}
            ${leadStatusFilter('qualified', 'Qualified', counts.qualified)}
            ${leadStatusFilter('interesting', 'Interesting', counts.interesting)}
            ${leadStatusFilter('contacted', 'Contacted', counts.contacted)}
            ${leadStatusFilter('rejected', 'Rejected', counts.rejected)}
            ${leadStatusFilter('converted', 'Converted', counts.converted)}
          </div>
        </div>
        <div class="lead-list">
          ${rows.length
            ? rows.map((lead) => leadRow(lead)).join('')
            : envelope?.__unavailable
              ? `<div class="panel-body">${notice('Lead records are unavailable. No empty result is inferred from a failed request.', 'warning')}</div>`
              : `<div class="panel-body">${empty('No potential customers yet', isOwner() ? 'Start a bounded research task above. Only real public records are stored; nothing is contacted.' : 'The owner has not stored a potential customer yet.', 'search')}</div>`}
          ${leadListEmpty()}
        </div>
      </section>
      <aside class="panel lead-source-panel">
        <div class="panel-head"><h2>Research source</h2><span class="panel-meta">public data</span></div>
        <div class="panel-body">
          <p class="lead-source-copy">${esc(source?.sourceName || 'OpenStreetMap Nominatim')} returns public business listings. Avenoris fetches the business homepage only when robots rules allow it. No private data is collected.</p>
          <div class="fact-list">
            <div class="fact-row"><span>Source</span><strong>${source?.sourceUrl ? safeWebLink(source.sourceUrl, 'OpenStreetMap') : 'Not loaded'}</strong></div>
            <div class="fact-row"><span>Licence</span><strong>${esc(source?.license || 'OpenStreetMap ODbL')}</strong></div>
            <div class="fact-row"><span>Request limit</span><strong>${number(source?.maxCount || 10)} leads per task</strong></div>
          </div>
          <p class="section-note lead-source-foot">Facts come from the listing and, when fetched, the public homepage. The suggested problem is an assumption until you verify it. No email is sent from Avenoris.</p>
        </div>
      </aside>
    </div>`;
}

function renderLeadDetailPage() {
  const detail = state.leadDetail;
  const listLead = leadFromList(state.selectedLeadId);
  if (detail?.__error) {
    $('#view').innerHTML = `${pageHead('Workspace / Growth', 'Lead report', 'The stored report could not be loaded.')}
      ${notice(detail.__error, 'warning')}<div class="form-actions"><button class="button secondary" type="button" data-lead-retry>${icon('refresh')} Try again</button><button class="button ghost" type="button" data-lead-back>${icon('arrowUp')} Back to potential customers</button></div>`;
    return;
  }
  if (!detail || state.leadDetailId !== state.selectedLeadId) {
    $('#view').innerHTML = `${pageHead('Workspace / Growth', 'Lead report', 'Reading the stored report and its sources.')}
      ${panel('Stored report', 'loading', `<div class="panel-body">${notice('Reading the stored lead from the backend. No detail is inferred from the list row.', '', 'clock')}</div>`)}`;
    return;
  }
  const lead = detail.lead || listLead;
  if (!lead) {
    $('#view').innerHTML = `${pageHead('Workspace / Growth', 'Lead report', 'This lead is not stored in the workspace.')}
      ${notice('The requested lead was not found. No report is shown.', 'warning')}<button class="button secondary" type="button" data-lead-back>${icon('arrowUp')} Back to potential customers</button>`;
    return;
  }
  const meta = leadStatusMeta(lead.status);
  const contact = leadContact(lead);
  const sources = Array.isArray(lead.sources) ? lead.sources : [];
  const services = Array.isArray(lead.suggestedServices) ? lead.suggestedServices : [];
  const events = detail.events || [];
  const drafts = detail.drafts || [];
  const verifiedContact = leadContactVerified(lead);
  $('#view').innerHTML = `
    ${pageHead('Workspace / Growth', 'Lead report', `${lead.industryLabel || lead.industry || 'Industry unknown'} · ${lead.location || 'Location unknown'}`, `<button class="button secondary" type="button" data-lead-back>${icon('arrowUp')} All prospects</button>`)}
    <div class="lead-report-head">
      <div><p class="eyebrow">Potential customer report</p><h2 class="lead-report-title">${esc(lead.name || 'Unnamed business')}</h2><p class="lead-report-sub">${esc(lead.whySelected || 'No selection reason was stored.')}</p></div>
      <div class="lead-report-badges"><span class="lead-state ${meta.tone}">${esc(meta.label)}</span><span class="lead-tag ${leadTone(lead.confidence)}">${esc(lead.confidence || 'low')} confidence</span><span class="lead-tag ${verifiedContact ? 'live' : 'idle'}">${verifiedContact ? 'Contact verified' : 'Contact unverified'}</span></div>
    </div>
    ${notice(lead.problemIsAssumption ? 'The possible problem is a research assumption, not a verified fact. Check it before you use it.' : 'The stored problem is supported by the listed evidence. Check the source before outreach.', lead.problemIsAssumption ? 'warning' : '', 'alert')}
    <div class="lead-report-grid">
      <div class="stack">
        ${panel('Verified facts', 'public listing + homepage', `<div class="panel-body">
          <div class="fact-list lead-fact-list">
            <div class="fact-row"><span>Business</span><strong>${esc(lead.name || 'Unknown')} <span class="lead-verified">${icon('check')} listed</span></strong></div>
            <div class="fact-row"><span>Industry</span><strong>${esc(lead.industryLabel || lead.industry || 'Unknown')}</strong></div>
            <div class="fact-row"><span>Location</span><strong>${esc(lead.location || 'Unknown')}${lead.address ? `<small>${esc(lead.address)}</small>` : ''}</strong></div>
            <div class="fact-row"><span>Website</span><strong>${lead.website ? safeWebLink(lead.website, lead.domain || lead.website) : 'Unknown / unverified'}${lead.observed?.websiteVerified ? ' <span class="lead-verified">verified fetch</span>' : ''}</strong></div>
            <div class="fact-row"><span>Public email</span><strong>${contact.email ? `<a href="mailto:${esc(contact.email)}">${esc(contact.email)}</a>${contact.verified ? '' : ' <span class="lead-assumption">unverified</span>'}` : 'Unknown / unverified'}</strong></div>
            <div class="fact-row"><span>Public phone</span><strong>${contact.phone ? `<a href="tel:${esc(contact.phone.replace(/[^+\d]/g, ''))}">${esc(contact.phone)}</a>${contact.verified ? '' : ' <span class="lead-assumption">unverified</span>'}` : 'Unknown / unverified'}</strong></div>
            <div class="fact-row"><span>Research date</span><strong>${esc(date(lead.researchDate))}</strong></div>
          </div>
          <p class="section-note lead-source-foot">A listing is a public directory record, not a guarantee that the business is still trading. Contact details are only shown when a public source provided them.</p>
        </div>`)}
        ${panel('Possible problem', lead.problemIsAssumption ? 'assumption to validate' : 'evidence noted', `<div class="panel-body"><p class="lead-problem">${esc(lead.possibleProblem || 'No possible problem was stored.')}</p><div class="lead-evidence"><span class="lead-assumption">${lead.problemIsAssumption ? 'Assumption' : 'Evidence'}</span><p>${esc(lead.problemEvidence || 'No evidence was recorded.')}</p></div></div>`)}
        ${panel('Suggested Avenoris services', `${services.length} suggestions`, `<div class="panel-body">${services.length ? `<ul class="lead-services">${services.map((service) => `<li>${icon('check')}<span>${esc(typeof service === 'string' ? service : service.name || 'Service')}</span></li>`).join('')}</ul>` : empty('No service suggestion', 'The research task did not store a suggested service. Do not invent one.', 'workflows')}</div>`)}
        ${panel('Why this company', 'selection basis', `<div class="panel-body"><p class="lead-why">${esc(lead.whySelected || 'No selection basis was stored.')}</p><div class="lead-confidence"><span class="lead-tag ${leadTone(lead.confidence)}">${esc(lead.confidence || 'low')} confidence</span><p>${esc(lead.confidenceBasis || 'No confidence basis was recorded.')}</p></div></div>`)}
        ${panel('Sources', `${sources.length} records`, `<div class="panel-body">${sources.length ? `<div class="lead-sources">${sources.map((source) => `<a class="lead-source-link" href="${esc(safeExternalHref(source.url))}" target="_blank" rel="noopener noreferrer">${icon('external')}<span><strong>${esc(source.name || 'Public source')}</strong><small>${esc(source.retrievedAt ? relative(source.retrievedAt) : '')}${source.license ? ` · ${esc(source.license)}` : ''}</small></span></a>`).join('')}</div>` : empty('No sources stored', 'Do not treat this report as verified without a source.', 'alert')}</div>`)}
      </div>
      <div class="stack">
        ${panel('Contact', verifiedContact ? 'verified public contact' : 'unverified', `<div class="panel-body"><p class="section-note" style="margin-top:0">${verifiedContact ? 'At least one public contact detail was present in the listing or fetched homepage.' : 'No public contact detail is verified. Do not guess an email address or phone number.'}</p><div class="lead-contact-list"><div><span>Email</span><strong>${contact.email ? esc(contact.email) : 'Unknown'}</strong></div><div><span>Phone</span><strong>${contact.phone ? esc(contact.phone) : 'Unknown'}</strong></div><div><span>Website</span><strong>${lead.website ? safeWebLink(lead.website, lead.domain || 'Open website') : 'Unknown'}</strong></div><div><span>Source</span><strong>${esc(contact.source || 'Public listing')}</strong></div></div></div>`)}
        ${panel('Your decision', isOwner() ? 'stored in this workspace' : 'owner only', isOwner() ? `<form id="lead-update-form" data-lead-id="${esc(lead.id)}" class="panel-body settings-form">
          <div class="field"><label for="lead-status">Lead status</label><select id="lead-status" name="status">${Object.entries(LEAD_STATUS_META).map(([value, item]) => `<option value="${value}"${lead.status === value ? ' selected' : ''}>${esc(item.label)}</option>`).join('')}</select></div>
          <div class="field"><label for="lead-notes">Notes</label><textarea id="lead-notes" name="notes" maxlength="2000" rows="4" placeholder="What did you verify? What do you want to do next?">${esc(lead.notes || '')}</textarea></div>
          <div class="form-actions"><button class="button primary" type="submit">Save lead</button><span class="panel-meta">No message is sent</span></div>
        </form>` : `<div class="panel-body">${notice('Only the owner can change a lead status or add notes.', 'warning', 'lock')}</div>`)}
        ${panel('Outreach draft', 'draft only', `<div class="panel-body">
          <p class="section-note" style="margin-top:0">Avenoris prepares a draft from stored facts. It has no send action for leads. You decide whether to contact the business.</p>
          ${isOwner() ? `<form id="lead-draft-form" data-lead-id="${esc(lead.id)}" class="lead-draft-form"><div class="field"><label for="lead-draft-tone">Tone</label><select id="lead-draft-tone" name="tone"><option value="professional">Professional</option><option value="friendly">Friendly</option></select></div><button class="button secondary" type="submit">${icon('edit')} Prepare draft</button></form>` : ''}
          ${!contact.email ? notice('No verified email is stored. The draft can be prepared, but there is no recipient to send it to.', 'warning', 'lock') : ''}
          ${drafts.length ? `<div class="lead-drafts">${drafts.map((draft) => `<article class="lead-draft"><div class="lead-draft-head"><strong>${esc(draft.subject || 'Outreach draft')}</strong><span>${esc(date(draft.createdAt))}</span></div><pre>${esc(draft.body || '')}</pre><p class="lead-draft-note">${icon('lock')} Draft only — nothing sent</p></article>`).join('')}</div>` : ''}
        </div>`)}
        ${panel('History', `${events.length} events`, `<div class="panel-body tight">${events.length ? `<div class="lead-history">${events.map((event) => `<div class="lead-history-row"><span class="lead-history-mark">${statusDot(event.kind === 'status_change' ? 'active' : 'idle')}</span><span><strong>${esc(String(event.kind || 'event').replaceAll('_', ' '))}</strong><small>${esc(event.detail || '')}${event.actorName ? ` · ${esc(event.actorName)}` : ''}</small></span><time>${esc(relative(event.createdAt))}</time></div>`).join('')}</div>` : `<div class="panel-body"><p class="section-note">No lead history has been stored yet.</p></div>`}</div>`)}
      </div>
    </div>`;
}

async function loadLeadDetail(id, force = false) {
  if (!id) return;
  if (!force && state.leadDetailId === id && state.leadDetail && !state.leadDetail.__error) return;
  const requestToken = (state.leadDetailRequest = Number(state.leadDetailRequest || 0) + 1);
  state.leadDetailLoading = true;
  if (state.route === 'leads' && state.selectedLeadId === id) renderPage();
  try {
    const data = await api(`/api/business/leads/${encodeURIComponent(id)}`);
    if (state.selectedLeadId !== id) return;
    state.leadDetail = data;
    state.leadDetailId = id;
  } catch (error) {
    if (state.selectedLeadId !== id) return;
    state.leadDetail = { __error: error.message };
    state.leadDetailId = id;
  } finally {
    if (state.leadDetailRequest !== requestToken) return;
    state.leadDetailLoading = false;
    if (state.route === 'leads' && state.selectedLeadId === id) renderPage();
  }
}

async function refreshLeads() {
  try {
    const data = await api('/api/business/leads');
    state.data.leads = data;
    renderNav();
    if (state.route === 'leads') renderPage();
    return data;
  } catch (error) {
    toast(error.message);
    return null;
  }
}

async function refreshNotifications({ render = true, quiet = false } = {}) {
  try {
    const before = Number(state.data?.notifications?.unread ?? -1);
    const data = await api('/api/business/notifications');
    state.data.notifications = data;
    state.notificationsLoaded = true;
    if (quiet && before === Number(data.unread || 0)) renderMobileNav();
    else renderNav();
    if (render && state.route === 'notifications') renderPage();
    syncPushDevice();
    return data;
  } catch (error) {
    if (quiet) return null;
    state.data.notifications = { __unavailable: true, message: error.message, events: [], unread: 0, subscriptions: [], configured: false };
    state.notificationsLoaded = true;
    renderNav();
    if (render && state.route === 'notifications') renderPage();
    return null;
  }
}

function startNotificationPolling() {
  clearInterval(state.notificationPollTimer);
  state.notificationPollTimer = setInterval(() => {
    if (document.hidden || !state.me?.activeBusiness) return;
    refreshNotifications({ render: false, quiet: true });
  }, 30_000);
  if (!startNotificationPolling.bound) {
    startNotificationPolling.bound = true;
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && state.me?.activeBusiness) {
        refreshNotifications({ render: false, quiet: true });
      }
    });
  }
}

/* A push click opens the target with ?notification=<id>. Mark it read after the
   session and tenant are verified, then remove the query from the address. */
function handleNotificationQuery() {
  const id = new URLSearchParams(location.search).get('notification') || '';
  if (!/^[0-9a-f-]{36}$/i.test(id)) return;
  const url = new URL(location.href);
  url.searchParams.delete('notification');
  history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  markNotificationRead(id, { silent: true, render: false });
}

async function openNotification(id, href) {
  if (id) await markNotificationRead(id, { silent: true, render: false });
  const target = safeInternalHref(href, '/os/#notifications');
  const fragment = target.includes('#') ? target.slice(target.indexOf('#') + 1) : 'notifications';
  location.hash = fragment || 'notifications';
}

function applyLeadFilters() {
  const search = document.getElementById('lead-search');
  if (!search) return;
  const query = String(search.value || '').trim().toLowerCase();
  state.leadQuery = query;
  let visible = 0;
  $$('[data-lead-row]').forEach((row) => {
    const statusMatch = state.leadStatus === 'all' || row.dataset.leadFilterStatus === state.leadStatus;
    const textMatch = !query || String(row.dataset.leadFilterText || '').includes(query);
    const show = statusMatch && textMatch;
    row.hidden = !show;
    if (show) visible += 1;
  });
  const empty = document.getElementById('lead-filter-empty');
  if (empty) empty.hidden = visible > 0 || !$$('[data-lead-row]').length;
}

async function submitLeadResearch(form) {
  if (state.leadsBusy) return;
  const button = form.querySelector('button[type="submit"]');
  const status = document.getElementById('lead-research-status');
  const industry = form.elements.industry?.value.trim() || '';
  const location = form.elements.location?.value.trim() || '';
  const count = Number(form.elements.count?.value || 3);
  if (!industry || !location) {
    toast('Enter an industry and a city or region.');
    return;
  }
  state.leadsBusy = true;
  if (button) button.disabled = true;
  if (button) button.textContent = 'Researching public records…';
  if (status) status.textContent = 'Reading public listings. This can take up to 35 seconds. Do not close the tab.';
  try {
    const result = await api('/api/business/leads/research', {
      method: 'POST',
      headers: csrfJson(),
      body: JSON.stringify({ industry, location, count })
    });
    state.leadsBusy = false;
    await refreshLeads();
    await refreshNotifications({ render: false });
    const created = Number(result.created || 0);
    const duplicates = Number(result.duplicates || 0);
    const events = Array.isArray(result.notifications) ? result.notifications.length : 0;
    const pushed = Array.isArray(result.notifications) ? result.notifications.filter((event) => event.status === 'sent').length : 0;
    toast(created
      ? `${created} new potential customer${created === 1 ? '' : 's'} stored${duplicates ? ` · ${duplicates} duplicate${duplicates === 1 ? '' : 's'} skipped` : ''}${events ? ` · ${events} notification event${events === 1 ? '' : 's'} recorded` : ''}${pushed ? ` · ${pushed} push accepted` : ''}.`
      : `Research completed. No new qualified lead was stored${duplicates ? `; ${duplicates} duplicate${duplicates === 1 ? '' : 's'} skipped` : ''}.`);
  } catch (error) {
    toast(error.message);
    if (status) status.textContent = error.message;
  } finally {
    state.leadsBusy = false;
    if (button?.isConnected) button.disabled = false;
    if (button?.isConnected) button.textContent = 'Research potential customers';
  }
}

async function submitLeadUpdate(form) {
  const id = form.dataset.leadId;
  const button = form.querySelector('button[type="submit"]');
  if (!id || !button) return;
  button.disabled = true;
  try {
    const result = await api(`/api/business/leads/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: csrfJson(),
      body: JSON.stringify({
        status: form.elements.status?.value || 'new',
        notes: form.elements.notes?.value || ''
      })
    });
    if (state.leadDetail?.lead) state.leadDetail.lead = result.lead;
    await refreshLeads();
    await loadLeadDetail(id, true);
    toast('Lead saved. No message was sent.');
  } catch (error) {
    toast(error.message);
    if (button.isConnected) button.disabled = false;
  }
}

async function submitLeadDraft(form) {
  const id = form.dataset.leadId;
  const button = form.querySelector('button[type="submit"]');
  if (!id || !button) return;
  button.disabled = true;
  try {
    const result = await api(`/api/business/leads/${encodeURIComponent(id)}/drafts`, {
      method: 'POST',
      headers: csrfJson(),
      body: JSON.stringify({ tone: form.elements.tone?.value || 'professional' })
    });
    if (state.leadDetail) state.leadDetail.drafts = [result.draft, ...(state.leadDetail.drafts || [])];
    renderPage();
    toast(result.warning || 'Draft prepared. It was not sent.');
  } catch (error) {
    toast(error.message);
    if (button.isConnected) button.disabled = false;
  }
}

function homeLeadRows() {
  const data = leadsData();
  if (!data) return `<div class="small-empty">Lead data is unavailable. Nothing is inferred.</div>`;
  const leads = (data.leads || []).slice(0, 3);
  return leads.length ? leads.map((lead) => leadRow(lead, true)).join('') : `<div class="small-empty">No potential customer is stored yet. Start research from the potential-customer page.</div>`;
}

function homeNotificationRows() {
  const data = notificationsData();
  if (!data) return `<div class="small-empty">Notification data is unavailable. Nothing is inferred.</div>`;
  const events = (data.events || []).filter((event) => !event.readAt).slice(0, 3);
  return events.length ? events.map((event) => `<button class="notification-mini" type="button" data-notification-open="${esc(event.id)}" data-notification-href="${esc(safeInternalHref(event.url))}"><span class="notification-mini-mark">${statusDot(event.severity === 'critical' ? 'failed' : event.severity === 'info' ? 'active' : 'attention')}</span><span><strong>${esc(event.title || 'Notification')}</strong><small>${esc(short(event.body || '', 72))}</small></span><time>${esc(relative(event.createdAt))}</time></button>`).join('') : `<div class="small-empty">No unread notification. The backend record is visible on the notification page.</div>`;
}

function notificationStatusMeta(event) {
  const status = String(event.status || 'pending');
  if (event.confirmed) return { label: 'Confirmed on device', tone: 'live' };
  const labels = {
    sent: 'Push accepted',
    partial: 'Partly accepted',
    failed: 'Delivery failed',
    pending: 'Pending',
    no_subscription: 'No device',
    suppressed: 'Muted'
  };
  return { label: labels[status] || status, tone: status === 'sent' ? 'live' : status === 'failed' ? 'failed' : 'attention' };
}

function notificationEventRow(event) {
  const meta = notificationStatusMeta(event);
  const category = NOTIFICATION_CATEGORY_LABELS[event.category] || String(event.category || 'Notification').replaceAll('_', ' ');
  return `<article class="notification-row${event.readAt ? '' : ' unread'}" data-notification-row="${esc(event.id)}">
    <span class="notification-mark">${statusDot(event.severity === 'critical' ? 'failed' : meta.tone)}</span>
    <div class="notification-main">
      <div class="notification-head"><span class="notification-category">${esc(category)}</span><span class="notification-state ${meta.tone}">${esc(meta.label)}</span></div>
      <strong>${esc(event.title || 'Avenoris notification')}</strong>
      <p>${esc(event.body || 'No message body was stored.')}</p>
      <div class="notification-meta"><span>${esc(relative(event.createdAt))}</span>${event.delivered !== undefined ? `<span>${number(event.delivered || 0)} / ${number(event.attempted || 0)} devices</span>` : ''}${event.confirmedAt ? `<span>confirmed ${esc(relative(event.confirmedAt))}</span>` : ''}${event.error ? `<span class="notification-error">${esc(event.error)}</span>` : ''}</div>
    </div>
    <div class="notification-actions">
      <button class="button small secondary" type="button" data-notification-open="${esc(event.id)}" data-notification-href="${esc(safeInternalHref(event.url))}">Open</button>
      ${event.readAt ? '<span class="notification-read">Read</span>' : `<button class="button small ghost" type="button" data-notification-read="${esc(event.id)}">Mark read</button>`}
    </div>
  </article>`;
}

function renderNotificationsPage() {
  const data = notificationsData();
  const envelope = state.data?.notifications;
  const events = data?.events || [];
  const unread = Number(data?.unread || 0);
  const failed = events.filter((event) => ['failed', 'partial'].includes(event.status)).length;
  const subscriptions = data?.subscriptions || [];
  $('#view').innerHTML = `
    ${pageHead('Workspace / Signals', 'Notifications', 'Stored push events, delivery outcomes and the alerts that need your attention.', `
      <span class="head-meta">${data ? `${number(unread)} unread` : 'Notification data unavailable'}</span>
      ${data && unread ? `<button class="button secondary" type="button" data-notification-read-all>${icon('check')} Mark all read</button>` : ''}
    `)}
    ${envelope?.__unavailable ? notice(envelope.message || 'The notification API is unavailable. Nothing is shown as delivered.', 'warning') : ''}
    ${data ? metrics([
      { label: 'Recent events', count: events.length, note: 'From your visible events' },
      { label: 'Unread', count: unread, note: 'Open one to act', signal: unread > 0 },
      { label: 'Delivery problems', count: failed, note: 'Failed or partial attempts' },
      { label: 'Push endpoints', count: subscriptions.length, note: 'Stored subscription records' }
    ]) : ''}
    <div class="notification-layout">
      <section class="panel">
        <div class="panel-head"><h2>Notification inbox</h2><span class="panel-meta">server stored</span></div>
        <div class="notification-list">${events.length
          ? events.map(notificationEventRow).join('')
          : envelope?.__unavailable
            ? `<div class="panel-body">${notice('Notification records are unavailable. No empty result is inferred from a failed request.', 'warning')}</div>`
            : `<div class="panel-body">${empty('No notifications yet', 'A new qualified lead, a failed automation or an approval request will appear here. Push is not claimed unless the delivery record says so.', 'inbox')}</div>`}</div>
      </section>
      <aside class="stack">
        ${panel('Push delivery', data?.configured ? 'configured' : 'not configured', `<div class="panel-body"><p class="section-note" style="margin-top:0">${esc(notificationDeliveryLabel())}. The inbox is the fallback when a device is not subscribed or a push fails.</p><div class="fact-list"><div class="fact-row"><span>Subscriptions</span><strong>${number(subscriptions.length)}</strong></div><div class="fact-row"><span>Active events</span><strong>${number(unread)} unread</strong></div></div><button class="button secondary wide" style="margin-top:12px" type="button" data-route="workspace-settings">${icon('settings')} Open notification settings</button></div>`)}
        ${panel('What gets notified', 'stored categories', `<div class="panel-body"><p class="section-note" style="margin-top:0">New customer requests, proposals, workflow validation and activation, approvals, completed or failed automations, disconnected integrations and security changes can create an event. A delivery attempt is recorded; Avenoris never marks a device delivery as successful without the push service response.</p><button class="text-link" type="button" data-route="leads">Open potential customers ${icon('arrow')}</button></div>`)}
      </aside>
    </div>
    ${renderPushSettingsPanel()}`;
}

async function markNotificationRead(id, { silent = false, render = true } = {}) {
  if (!id || state.notificationsBusy) return;
  state.notificationsBusy = true;
  try {
    const result = await api(`/api/business/notifications/${encodeURIComponent(id)}/read`, {
      method: 'POST', headers: csrfJson(), body: '{}'
    });
    const data = notificationsData();
    const event = data?.events?.find((row) => row.id === id);
    if (event) event.readAt = new Date().toISOString();
    if (data) data.unread = Number(result.unread || 0);
    if (silent) renderMobileNav();
    else renderNav();
    if (render && state.route === 'notifications') renderPage();
    if (!silent) toast('Notification marked read.');
  } catch (error) {
    if (!silent) toast(error.message);
  } finally {
    state.notificationsBusy = false;
  }
}

async function markAllNotificationsRead() {
  if (state.notificationsBusy) return;
  state.notificationsBusy = true;
  try {
    const result = await api('/api/business/notifications/read-all', {
      method: 'POST', headers: csrfJson(), body: '{}'
    });
    const data = notificationsData();
    if (data) {
      const now = new Date().toISOString();
      (data.events || []).forEach((event) => { if (!event.readAt) event.readAt = now; });
      data.unread = Number(result.unread || 0);
    }
    renderNav();
    renderPage();
    toast('All notifications marked read.');
  } catch (error) {
    toast(error.message);
  } finally {
    state.notificationsBusy = false;
  }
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
  const agent = centerAgentById(id) || agentById(id);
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

async function openTask(id) {
  try {
    const payload = await api(`/api/business/tasks/${encodeURIComponent(id)}`);
    openInspector(renderTaskInspector(payload.task));
    return;
  } catch (error) {
    if (error.status !== 404) {
      toast(error.message);
      return;
    }
  }
  const task = (state.data.tasks?.tasks || []).find((row) => row.id === id);
  if (task) return openInspector(renderTaskDetail(task));
  const projected = projectedTask(id);
  if (projected) {
    const { task: summary, agent } = projected;
    openInspector(`
      <p class="detail-kicker">${esc(agent.name)} · ${esc(statusMeta(summary.status).label)}</p>
      <div class="detail-head"><span class="glyph">${icon('tasks')}</span><div><h2 id="inspector-title">${esc(summary.title)}</h2><p>Stored task summary</p></div></div>
      <p class="detail-copy">This record sits outside the newest task list, so its output and timeline are not loaded here. Nothing is inferred.</p>`);
    return;
  }
  toast('Task record is no longer available.');
}

function agentLevel(center, id) {
  return (center?.permissionLevels || []).find((level) => level.id === id) || null;
}

function toolChoices(center, levelId, selected = []) {
  const level = agentLevel(center, levelId);
  const tools = level?.tools || [];
  return tools.map((tool) => `<label class="tool-choice"><input type="checkbox" name="tools" value="${esc(tool)}"${selected.includes(tool) ? ' checked' : ''}><span>${esc(tool)}</span></label>`).join('');
}

function renderAgentDetail(agent) {
  const center = agentCenterData();
  const ai = state.data?.ai?.ai || {};
  const canManage = isOwner();
  const tasks = (state.data.tasks?.tasks || []).filter((task) => task.agent_id === agent.id).slice(0, 10);
  const events = (center?.recentEvents || []).filter((event) => event.agentKey === agent.key).slice(0, 8);
  const levels = center?.permissionLevels || [];
  const currentLevel = agentLevel(center, agent.permissionLevel);
  const selectedTools = agent.tools || [];
  const taskReady = Boolean(ai.configured) && agent.enabled && can('ai.execute');
  const meta = statusMeta(agent.status);
  const modelProvider = agent.model?.provider || '';
  const modelName = agent.model?.name || '';
  return `
    <p class="detail-kicker">${esc(agent.key)}${agent.custom ? ' · custom agent' : ' · platform agent'} · ${esc(meta.label)}</p>
    <div class="detail-head">${agentGlyph(agent)}<div><h2 id="inspector-title">${esc(agent.name)}</h2><p>${esc(agent.role || 'Specialist')}</p></div></div>
    <p class="detail-copy">${esc(agent.description || 'No profile description stored.')}</p>
    <section class="detail-section"><h3>State</h3><div class="detail-grid">
      <div class="detail-field"><span>Status</span><strong>${statusDot(agent.status)}${esc(meta.label)}</strong></div>
      <div class="detail-field"><span>Permission</span><strong>${esc(agent.permissionLabel)}</strong></div>
      <div class="detail-field"><span>Today</span><strong>${number(agent.dailyTaskCount)}${agent.maxDailyTasks ? ` / ${number(agent.maxDailyTasks)}` : ''}</strong></div>
      <div class="detail-field"><span>Model</span><strong>${esc(modelName || 'Platform default')}</strong></div>
      <div class="detail-field"><span>Provider</span><strong>${esc(providerLabel(modelProvider || ai.provider))}</strong></div>
      <div class="detail-field"><span>Last activity</span><strong>${esc(relative(agent.lastActivityAt))}</strong></div>
      <div class="detail-field"><span>Usage</span><strong>${number(agent.usage?.requests || 0)} calls · ${number(agent.usage?.totalTokens || 0)} tokens</strong></div>
      <div class="detail-field"><span>Platform pause</span><strong>${agent.platformPaused ? 'yes' : 'no'}</strong></div>
    </div>${agent.platformPaused ? notice('This agent is paused by platform policy. A workspace cannot override it.', 'warning', 'lock') : ''}</section>
    <section class="detail-section"><h3>Current task</h3>
      ${agent.currentTask ? `<div class="detail-list"><button class="detail-list-row" type="button" data-task="${esc(agent.currentTask.id)}"><span>${esc(agent.currentTask.title)}<small>${esc(agent.currentTask.stage ? stageLabel(agent.currentTask.stage) : 'stored stage')}${agent.currentTask.startedAt ? ` · ${esc(relative(agent.currentTask.startedAt))}` : ''}</small></span><b>${esc(statusMeta(agent.currentTask.status).label)}</b></button></div>` : '<div class="small-empty">No queued, running or approval-pending task for this agent.</div>'}
    </section>
    ${canManage ? `<section class="detail-section"><h3>Free check</h3>
      <p class="detail-copy">Checks this agent's stored state and workspace data. It makes no provider call and uses no tokens.</p>
      <div class="form-actions"><button class="button small secondary" type="button" data-agent-free-check="${esc(agent.id)}">Run free check</button><span class="panel-meta">No provider request</span></div>
    </section>` : ''}
    ${canManage ? `<section class="detail-section"><h3>Assign a task</h3>
      <form id="agent-task-form" data-agent-key="${esc(agent.key)}" class="stack" style="gap:10px">
        <label class="field"><span>Task title (optional)</span><input name="title" maxlength="120" placeholder="Short label for the task list"></label>
        <label class="field"><span>Instruction</span><textarea name="prompt" maxlength="4000" rows="4" placeholder="What must this agent do?" required ${taskReady ? '' : 'disabled'}></textarea></label>
        <label class="field"><span>Context (optional)</span><textarea name="context" maxlength="2000" rows="2" placeholder="Extra tenant context for this run" ${taskReady ? '' : 'disabled'}></textarea></label>
        <div class="form-actions"><button class="button small primary" type="submit" ${taskReady ? '' : 'disabled'}>${icon('play')} Start task</button><span class="panel-meta">${ai.configured ? 'This calls the configured provider and records real usage.' : 'AI engine not connected — no task will be sent.'}</span></div>
      </form>
      ${taskReady ? '' : notice(!ai.configured ? 'The AI engine is not connected. The task form is disabled so no credits are spent.' : 'The agent is paused or this role cannot execute AI work.', 'warning', 'lock')}
    </section>` : ''}
    ${canManage ? `<section class="detail-section"><h3>Configuration</h3>
      <form id="agent-edit-form" data-agent-key="${esc(agent.key)}" class="stack" style="gap:12px">
        <div class="form-row">
          <label class="field"><span>Name</span><input name="name" maxlength="60" value="${esc(agent.name)}" required></label>
          <label class="field"><span>Role</span><input name="role" maxlength="80" value="${esc(agent.role || '')}"></label>
        </div>
        <label class="field"><span>Description</span><textarea name="description" maxlength="500" rows="2">${esc(agent.description || '')}</textarea></label>
        <label class="field"><span>System instructions</span><textarea name="instructions" maxlength="4000" rows="4" placeholder="How this agent should work for this business">${esc(agent.instructions || '')}</textarea></label>
        <div class="form-row">
          <label class="field"><span>Permission level</span><select name="permissionLevel" data-agent-level ${agent.custom ? '' : 'disabled'}>${levels.map((level) => `<option value="${esc(level.id)}"${level.id === agent.permissionLevel ? ' selected' : ''}>${esc(level.label)}</option>`).join('')}</select></label>
          <label class="field"><span>Daily task limit</span><input name="dailyTaskLimit" type="number" min="0" max="500" step="1" value="${Number(agent.maxDailyTasks || 0)}" placeholder="0 = no limit"></label>
        </div>
        <div class="form-row">
          <label class="field"><span>Model provider</span><select name="modelProvider"><option value=""${modelProvider ? '' : ' selected'}>Platform default</option>${['anthropic', 'groq', 'gemini', 'cloudflare-workers-ai', 'omniroute'].map((id) => `<option value="${id}"${modelProvider === id ? ' selected' : ''}>${esc(providerLabel(id))}</option>`).join('')}</select></label>
          <label class="field"><span>Model name</span><input name="modelName" maxlength="120" value="${esc(modelName)}" placeholder="Must be on the server allowlist"></label>
        </div>
        <div><span class="panel-meta">Tools · ${esc(currentLevel?.label || 'read-only')}</span>
          <div class="tool-choices" data-tool-choices>${toolChoices(center, agent.permissionLevel, selectedTools)}</div>
          <p class="section-note">A tenant can narrow this list. The platform ceiling and every approval gate still apply.</p>
        </div>
        <div class="form-actions"><button class="button small primary" type="submit">Save configuration</button><span class="panel-meta">Name, profile, model and tools are audited.</span></div>
      </form>
    </section>` : ''}
    ${canManage ? `<section class="detail-section"><h3>Controls</h3>
      <div class="detail-actions">
        <button class="button small ${agent.enabled ? 'secondary' : 'primary'}" type="button" data-agent-toggle="${esc(agent.key)}" data-agent-action="${agent.enabled ? 'pause' : 'resume'}" ${agent.platformPaused ? 'disabled' : ''}>${icon(agent.enabled ? 'pause' : 'play')} ${agent.enabled ? 'Pause agent' : 'Resume agent'}</button>
        ${agent.custom ? `<span class="panel-meta">Delete keeps the execution history but removes the profile and tools.</span>` : '<span class="panel-meta">Platform agents cannot be deleted. Pause the agent instead.</span>'}
      </div>
      ${agent.custom ? `<form id="agent-delete-form" data-agent-key="${esc(agent.key)}" data-agent-name="${esc(agent.name)}" class="stack" style="gap:8px;margin-top:12px">
        <label class="field"><span>Type ${esc(agent.name)} to delete this agent</span><input name="confirmName" autocomplete="off" placeholder="${esc(agent.name)}"></label>
        <div class="form-actions"><button class="button small danger" type="submit">Delete agent</button></div>
      </form>` : ''}
    </section>` : ''}
    <section class="detail-section"><h3>Recent tasks</h3>${tasks.length ? `<div class="detail-list">${tasks.map((task) => `<button class="detail-list-row" type="button" data-task="${esc(task.id)}"><span>${esc(task.title)}<small>${esc(statusMeta(task.status).label)} · ${esc(relative(task.created_at))}</small></span><b>${esc(task.status === 'failed' ? 'Failed' : statusMeta(task.status).label)}</b></button>`).join('')}</div>` : '<div class="small-empty">No task rows for this agent in the loaded window.</div>'}</section>
    <section class="detail-section"><h3>Recent events</h3>${events.length ? `<div class="detail-list">${events.map((event) => `<div class="detail-list-row"><span>${esc(stageLabel(event.stage))}<small>${esc(event.detail || '')}</small></span><b>${esc(relative(event.createdAt))}</b></div>`).join('')}</div>` : '<div class="small-empty">No execution event stored for this agent.</div>'}</section>
    <section class="detail-section"><h3>Tool policy</h3><div class="tag-list">${(agent.tools || []).map((tool) => `<span class="tag mono">${esc(tool)}</span>`).join('') || '<span class="tag">No tool granted</span>'}</div></section>`;
}

function renderTaskInspector(task) {
  const approval = task.approval || null;
  const runtime = task.runtime || null;
  const timeline = task.timeline || [];
  const cancellable = ['queued', 'running', 'needs_approval'].includes(task.status);
  const retryable = task.status === 'failed' && isOwner() && can('ai.execute') && Boolean(task.agent);
  return `
    <p class="detail-kicker">task · ${esc(task.id)}</p>
    <div class="detail-head"><span class="glyph">${icon('tasks')}</span><div><h2 id="inspector-title">${esc(task.title || 'Untitled task')}</h2><p>${esc(task.agent?.name || 'Unassigned')} · ${esc(statusMeta(task.status).label)}</p></div></div>
    <section class="detail-section"><h3>Record</h3><div class="detail-grid">
      <div class="detail-field"><span>Status</span><strong>${statusDot(task.status)}${esc(statusMeta(task.status).label)}</strong></div>
      <div class="detail-field"><span>Created</span><strong>${esc(date(task.createdAt))}</strong></div>
      <div class="detail-field"><span>Updated</span><strong>${esc(date(task.updatedAt))}</strong></div>
      <div class="detail-field"><span>Approval</span><strong>${task.status === 'needs_approval' ? 'required' : approval ? 'recorded' : 'not required'}</strong></div>
      ${runtime?.attempt ? `<div class="detail-field"><span>Attempt</span><strong>${number(runtime.attempt)}${runtime.retryOf ? ' · retry' : ''}</strong></div>` : ''}
      ${runtime?.modelName ? `<div class="detail-field"><span>Model</span><strong>${esc(runtime.modelName)}</strong></div>` : ''}
    </div></section>
    <section class="detail-section"><h3>Instruction</h3><pre class="code-block">${esc(task.prompt || 'No prompt stored.')}</pre></section>
    <section class="detail-section"><h3>Output</h3><pre class="code-block">${esc(task.output || 'No output recorded.')}</pre></section>
    ${approval ? `<section class="detail-section"><h3>Approval context</h3><pre class="code-block">${esc(JSON.stringify(approval, null, 2))}</pre></section>` : ''}
    <section class="detail-section"><h3>Timeline</h3>${timeline.length ? `<div class="event-timeline">${timeline.map((event) => `<div class="event-row"><span class="event-mark"><span class="status-dot ${statusMeta(event.status === 'waiting' ? 'queued' : event.status).tone}" aria-hidden="true"></span></span><div><strong>${esc(stageLabel(event.stage))}</strong><p>${esc(event.detail || '')}</p><span class="event-time mono">${esc(date(event.createdAt))}</span></div></div>`).join('')}</div>` : '<div class="small-empty">No execution event stored for this task.</div>'}</section>
    ${task.status === 'needs_approval' && isOwner() ? `<div class="detail-actions"><button class="button primary" type="button" data-decision="approve" data-task="${esc(task.id)}">Approve task</button><button class="button danger" type="button" data-decision="reject" data-task="${esc(task.id)}">Reject task</button></div><p class="section-note" style="margin-top:8px">Rejecting closes the task as failed. The decision is audited.</p>` : task.status === 'needs_approval' ? notice('Only the business owner can decide this approval.', 'warning', 'lock') : ''}
    ${cancellable && isOwner() ? `<div class="detail-actions"><button class="button secondary" type="button" data-task-cancel="${esc(task.id)}">${icon('stop')} Cancel task</button><span class="panel-meta">A running provider call stops at the next execution boundary.</span></div>` : ''}
    ${retryable ? `<div class="detail-actions"><button class="button primary" type="button" data-task-retry="${esc(task.id)}">${icon('refresh')} Retry task</button></div>` : ''}`;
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
    <p class="section-note">The full task record could not be loaded. Only the list fields are shown.</p>`;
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
    const result = await api('/api/business/team', { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken }, body: JSON.stringify({ email }) });
    const url = result.invitation?.url || '';
    $('#team-invite-result').innerHTML = url
      ? `<div class="notice" style="margin-top:12px"><p>Send this single-use link to ${esc(email)}:</p><code style="display:block;overflow-wrap:anywhere;margin:8px 0">${esc(url)}</code><button class="button small secondary" type="button" data-copy-invite="${esc(url)}">Copy link</button></div>`
      : '';
    toast('Invitation created. Send the link to the member.');
    button.textContent = 'Create another';
  } catch (error) { toast(error.message); }
  button.disabled = false;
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

async function reviewAutomationProposal(id, decision) {
  const note = window.prompt(decision === 'approve' ? 'Approval note for this proposal (optional)' : 'Reason for rejection', '') ?? '';
  try {
    await api(`/api/owner/proposals/${encodeURIComponent(id)}/review`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken },
      body: JSON.stringify({ decision, note })
    });
    toast(decision === 'approve' ? 'Proposal approved. Implement it when the configuration is ready.' : 'Proposal rejected.');
    await loadWorkspace();
  } catch (error) {
    toast(error.message);
  }
}

async function editAutomationProposal(id) {
  const proposals = state.data.ownerProposals && !state.data.ownerProposals.__unavailable
    ? state.data.ownerProposals.proposals || []
    : [];
  const proposal = proposals.find((row) => row.id === id);
  if (!proposal) { toast('Open the proposal again before editing it.'); return; }
  const title = window.prompt('Proposal title', proposal.title || '')?.trim();
  if (!title) return;
  const solution = window.prompt('What Avenoris will implement', proposal.solution || '')?.trim();
  if (!solution) return;
  const limitations = window.prompt('Known limitations', proposal.limitations || '')?.trim() ?? '';
  const note = window.prompt('Approval note for this edit (optional)', '') ?? '';
  try {
    await api(`/api/owner/proposals/${encodeURIComponent(id)}/review`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken },
      body: JSON.stringify({ decision: 'approve', note, title, solution, limitations })
    });
    toast('Proposal updated and approved. Implement it when the configuration is ready.');
    await loadWorkspace();
  } catch (error) {
    toast(error.message);
  }
}

async function testAutomationProposal(id) {
  try {
    const result = await api(`/api/owner/proposals/${encodeURIComponent(id)}/test`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken },
      body: JSON.stringify({})
    });
    toast(`Configuration validated: ${(result.checks || []).length} checks passed. The automation is still paused.`);
    await loadWorkspace();
  } catch (error) {
    toast(error.message);
  }
}

async function pauseAutomationProposal(id) {
  try {
    await api(`/api/owner/proposals/${encodeURIComponent(id)}/pause`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken },
      body: JSON.stringify({})
    });
    toast('Automation and trigger paused. Pending writes are blocked.');
    await loadWorkspace();
  } catch (error) {
    toast(error.message);
  }
}

async function inspectAutomationProposal(id) {
  try {
    const data = await api(`/api/owner/proposals/${encodeURIComponent(id)}/automation`);
    if (!data.workflow) {
      openInspector(`<p class="detail-kicker">Agency / Automation</p><h2>${esc(data.proposal?.title || 'Proposal')}</h2>${notice('No workflow has been implemented for this proposal.', 'warning')}`);
      return;
    }
    const trigger = data.trigger;
    const runs = data.runs || [];
    openInspector(`
      <p class="detail-kicker">Agency / Automation</p>
      <h2>${esc(data.workflow.name)}</h2>
      <p class="detail-copy">Private owner view. Trigger secrets and integration credentials are never returned.</p>
      <section class="detail-section"><h3>Configuration</h3><div class="detail-grid">
        <div class="detail-field"><span>Workflow</span><strong>${statusDot(data.workflow.status)}${esc(data.workflow.status)} · v${number(data.workflow.version)}</strong></div>
        <div class="detail-field"><span>Trigger</span><strong>${trigger ? `${statusDot(trigger.status)}${esc(trigger.status)} · secret ${esc(trigger.secretHint)}…` : 'not created'}</strong></div>
        <div class="detail-field"><span>Versions</span><strong>${number((data.versions || []).length)} stored</strong></div>
        <div class="detail-field"><span>Recent runs</span><strong>${number(runs.length)}</strong></div>
      </div>${trigger?.lastError ? `<p class="detail-copy">Last trigger error: ${esc(trigger.lastError)}</p>` : ''}</section>
      <section class="detail-section"><h3>Executions</h3>
        ${runs.length ? runs.map((run) => `<div class="detail-list-row"><span>${statusDot(run.status)}${esc(statusMeta(run.status).label)}<small>${esc(run.startedAt || run.createdAt)} · ${plural((run.steps || []).length, 'step')}</small></span><b>${esc(short(run.error || run.output || 'No error', 90))}</b></div>`).join('') : `<p class="detail-copy">No execution has run for this automation yet.</p>`}
      </section>`);
  } catch (error) {
    toast(error.message);
  }
}

async function implementAutomationProposal(id) {
  try {
    const result = await api(`/api/owner/proposals/${encodeURIComponent(id)}/implement`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken },
      body: JSON.stringify({})
    });
    if (result.secret) {
      state.ownerTriggerSecret = { id, title: result.workflow?.name || 'Automation', secret: result.secret };
    }
    toast('Workflow implementation created and paused. Copy the customer trigger secret now.');
    await loadWorkspace();
  } catch (error) {
    toast(error.message);
  }
}

async function activateAutomationProposal(id) {
  try {
    await api(`/api/owner/proposals/${encodeURIComponent(id)}/activate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': state.me.csrfToken },
      body: JSON.stringify({})
    });
    toast('Workflow and trigger activated. Incoming requests can now run.');
    await loadWorkspace();
  } catch (error) {
    toast(error.message);
  }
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
  const body = {};
  if (String(provider).startsWith('google_sheets_')) {
    const testSpreadsheetId = window.prompt('Test spreadsheet id for the Google Sheets health check. Copy it from the sheet URL, between /d/ and /edit:');
    if (!testSpreadsheetId) return;
    body.config = { testSpreadsheetId: testSpreadsheetId.trim(), testRange: 'A1:B2' };
  }
  try {
    const result = await api(`/api/business/integrations/${provider}/connect`, {
      method: 'POST', headers: csrfJson(), body: JSON.stringify(body)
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

function sheetFormBody(form, withValues) {
  const data = new FormData(form);
  const body = {
    spreadsheetId: String(data.get('spreadsheetId') || '').trim(),
    range: String(data.get('range') || '').trim()
  };
  if (withValues) {
    try {
      body.values = JSON.parse(String(data.get('values') || ''));
    } catch {
      toast('The rows to append are not valid JSON.');
      return null;
    }
  }
  return body;
}

function showSheetsWriteResult(html) {
  const box = document.querySelector('#sheets-write-result');
  const inner = box?.querySelector('.panel-body');
  if (!box || !inner) return;
  box.hidden = false;
  inner.innerHTML = html;
}

async function submitSheetsForm(form, action) {
  if (action === 'read') {
    const body = sheetFormBody(form, false);
    try {
      const result = await api('/api/business/integrations/google_sheets_read/read', {
        method: 'POST', headers: csrfJson(), body: JSON.stringify(body)
      });
      const box = document.querySelector('#sheets-read-result');
      const inner = box?.querySelector('.panel-body');
      if (box && inner) {
        box.hidden = false;
        const rows = result.rows || [];
        inner.innerHTML = `<div class="table-wrap"><table><thead><tr><th>#</th><th>Values</th></tr></thead><tbody>${rows.map((row, index) => `<tr><td>${index + 1}</td><td>${esc((row || []).join(' · '))}</td></tr>`).join('') || '<tr><td colspan="2"><div class="small-empty">The range is empty.</div></td></tr>'}</tbody></table></div>`;
      }
      toast(`${(result.rows || []).length} row(s) read from ${result.range}.`);
    } catch (error) {
      toast(error.message);
    }
    return;
  }

  const body = sheetFormBody(form, true);
  if (!body) return;
  try {
    const result = await api('/api/business/integrations/google_sheets_write/request', {
      method: 'POST', headers: csrfJson(), body: JSON.stringify(body)
    });
    showSheetsWriteResult(`<p class="section-note">Write request <code>${esc(result.requestId)}</code> was created. Nothing was written. It expires at ${esc(timeFormat.format(new Date(result.expiresAt)))}.</p><div class="form-actions"><button class="button primary" type="button" data-sheets-approve="${esc(result.requestId)}">Approve and write</button></div>`);
    toast('Write request created. It needs your explicit approval before Google is called.');
  } catch (error) {
    toast(error.message);
  }
}

async function approveSheetsWrite(requestId) {
  const form = document.querySelector('#sheets-write-form');
  if (!form) { toast('The write form is no longer open. Create a new request.'); return; }
  const body = sheetFormBody(form, true);
  if (!body) return;
  const button = document.querySelector('[data-sheets-approve]');
  if (button) button.disabled = true;
  try {
    const result = await api('/api/business/integrations/google_sheets_write/approve', {
      method: 'POST', headers: csrfJson(), body: JSON.stringify({ ...body, requestId })
    });
    showSheetsWriteResult(`<p class="section-note">Approved and appended ${number(result.appended || 0)} row(s) to ${esc(result.updatedRange || body.range)}. Google confirmed ${number(result.updatedCells || 0)} cell(s).</p>`);
    toast(`${result.updatedRows || 0} row(s) appended after approval.`);
  } catch (error) {
    toast(error.message);
    if (button) button.disabled = false;
  }
}

async function disconnectIntegration(provider) {
  try {
    const result = await api(`/api/business/integrations/${provider}/disconnect`, { method: 'POST', headers: csrfJson(), body: '{}' });
    const revocation = result?.revocation || {};
    toast(result?.status === 'blocked'
      ? `${provider}: stored credentials could not be decrypted. The connection is blocked and was not deleted. An operator must resolve it.`
      : result?.status === 'revocation_pending'
      ? `${provider}: Google did not confirm the token revocation. The connection was kept so you can retry.`
      : revocation.attempted && !revocation.revoked
        ? `${provider} disconnected locally. Google did not confirm the token revocation.`
        : `${provider} disconnected.`);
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

/* — Agent center actions — */
async function refreshAgentCenter({ render = true } = {}) {
  const [center, history, tasks, activity] = await Promise.all([
    optional('/api/business/agent-center'),
    optional('/api/business/assistant/history'),
    optional('/api/business/tasks'),
    optional('/api/business/activity')
  ]);
  if (state.data) {
    state.data.agentCenter = center;
    state.data.assistantHistory = history;
    if (tasks && !tasks.__unavailable) state.data.tasks = tasks;
    if (activity && !activity.__unavailable) state.data.activity = activity;
  }
  const newest = center?.recentEvents?.[0]?.cursor || center?.recentEvents?.[0]?.createdAt;
  if (newest && (!state.agentFeedCursor || newest > state.agentFeedCursor)) {
    state.agentFeedCursor = newest;
  }
  if (render && (state.route === 'agents' || state.route === 'bot-city')) renderPage();
}

function formTools(form) {
  return [...form.querySelectorAll('input[name="tools"]:checked')].map((input) => input.value);
}

function agentFormPayload(form) {
  return {
    name: form.elements.name?.value.trim() || '',
    role: form.elements.role?.value.trim() || '',
    description: form.elements.description?.value.trim() || '',
    instructions: form.elements.instructions?.value.trim() || '',
    permissionLevel: form.elements.permissionLevel?.value || 'read_only',
    tools: formTools(form),
    modelProvider: form.elements.modelProvider?.value || '',
    modelName: form.elements.modelName?.value.trim() || '',
    dailyTaskLimit: Number(form.elements.dailyTaskLimit?.value || 0) || 0
  };
}

function syncAgentToolChoices(form) {
  const center = agentCenterData();
  const box = form.querySelector('[data-tool-choices]');
  if (!box || !center) return;
  const levelId = form.elements.permissionLevel?.value || 'read_only';
  const level = agentLevel(center, levelId);
  box.innerHTML = toolChoices(center, levelId, level?.tools || []);
}

function openNewAgent() {
  const center = agentCenterData();
  if (!center) return toast('The Agent Center API is unavailable. No agent was created.');
  const levels = center.permissionLevels || [];
  const first = levels[0]?.id || 'read_only';
  openInspector(`
    <p class="detail-kicker">New tenant agent</p>
    <div class="detail-head"><span class="glyph">${icon('plus')}</span><div><h2 id="inspector-title">Create an agent</h2><p>Stored in this workspace only</p></div></div>
    <p class="detail-copy">The agent receives a server-side permission ceiling. It cannot widen its own tools or bypass an approval gate.</p>
    <form id="agent-create-form" class="stack" style="gap:12px">
      <div class="form-row">
        <label class="field"><span>Name</span><input name="name" maxlength="60" placeholder="Example: Intake coordinator" required></label>
        <label class="field"><span>Role</span><input name="role" maxlength="80" placeholder="Example: Client intake" required></label>
      </div>
      <label class="field"><span>Description</span><textarea name="description" maxlength="500" rows="2" placeholder="What this agent is responsible for"></textarea></label>
      <label class="field"><span>System instructions</span><textarea name="instructions" maxlength="4000" rows="4" placeholder="How this agent should work inside this business"></textarea></label>
      <div class="form-row">
        <label class="field"><span>Permission level</span><select name="permissionLevel" data-agent-level>${levels.map((level) => `<option value="${esc(level.id)}"${level.id === first ? ' selected' : ''}>${esc(level.label)}</option>`).join('')}</select></label>
        <label class="field"><span>Daily task limit</span><input name="dailyTaskLimit" type="number" min="0" max="500" step="1" value="0" placeholder="0 = no limit"></label>
      </div>
      <div class="form-row">
        <label class="field"><span>Model provider</span><select name="modelProvider"><option value="">Platform default</option>${['anthropic', 'groq', 'gemini', 'cloudflare-workers-ai', 'omniroute'].map((id) => `<option value="${id}">${esc(providerLabel(id))}</option>`).join('')}</select></label>
        <label class="field"><span>Model name</span><input name="modelName" maxlength="120" placeholder="Must be on the server allowlist"></label>
      </div>
      <div><span class="panel-meta">Tools · ${esc(levels[0]?.label || 'read-only')}</span><div class="tool-choices" data-tool-choices>${toolChoices(center, first, levels[0]?.tools || [])}</div></div>
      <div class="form-actions"><button class="button primary" type="submit">Create agent</button><span class="panel-meta">Creation is audited. New agents start paused until you resume them.</span></div>
    </form>`);
}

async function createAgentFromForm(form) {
  const button = form.querySelector('button[type="submit"]');
  if (button) button.disabled = true;
  try {
    const result = await api('/api/business/agents', { method: 'POST', headers: csrfJson(), body: JSON.stringify(agentFormPayload(form)) });
    toast(`${result.agent?.name || 'Agent'} created paused. Resume it to authorize work.`);
    closeInspector();
    await refreshAgentCenter();
    if (result.agent?.id) openAgent(result.agent.id);
  } catch (error) {
    if (button) button.disabled = false;
    toast(error.message);
  }
}

async function saveAgentForm(form) {
  const key = form.dataset.agentKey;
  const button = form.querySelector('button[type="submit"]');
  if (button) button.disabled = true;
  try {
    await api(`/api/business/agents/${encodeURIComponent(key)}`, { method: 'PATCH', headers: csrfJson(), body: JSON.stringify(agentFormPayload(form)) });
    toast('Agent configuration saved.');
    await refreshAgentCenter({ render: false });
    openAgent(centerAgentByKey(key)?.id || key);
  } catch (error) {
    if (button) button.disabled = false;
    toast(error.message);
  }
}

async function assignAgentTask(form) {
  const key = form.dataset.agentKey;
  const prompt = form.elements.prompt?.value.trim() || '';
  if (!prompt) return toast('Add a task instruction.');
  const button = form.querySelector('button[type="submit"]');
  if (button) button.disabled = true;
  try {
    const result = await api(`/api/business/agents/${encodeURIComponent(key)}/tasks`, {
      method: 'POST', headers: csrfJson(),
      body: JSON.stringify({ title: form.elements.title?.value.trim() || '', prompt, context: form.elements.context?.value.trim() || '' })
    });
    toast(result.status === 'needs_approval' ? 'Task returned a draft that needs approval.' : 'Task completed.');
    await refreshAgentCenter({ render: false });
    closeInspector();
    renderPage();
    if (result.taskId || result.task?.id) openTask(result.taskId || result.task.id);
  } catch (error) {
    if (button) button.disabled = false;
    toast(error.message);
  }
}

async function toggleAgent(key, action) {
  try {
    await api(`/api/business/agents/${encodeURIComponent(key)}/${action === 'pause' ? 'pause' : 'resume'}`, { method: 'POST', headers: csrfJson(), body: '{}' });
    toast(action === 'pause' ? 'Agent paused.' : 'Agent resumed.');
    closeInspector();
    await refreshAgentCenter();
  } catch (error) {
    toast(error.message);
  }
}

/* One switch for the whole workforce. The server flips the stored enable flags
   and the page is reloaded from it, so the switch never shows an optimistic
   state that the executor would disagree with. */
async function toggleWorkforce(enabled) {
  const buttons = $$('[data-workforce-toggle]');
  buttons.forEach((button) => { button.disabled = true; });
  try {
    const result = await api('/api/business/agents/switch', {
      method: 'POST', headers: csrfJson(), body: JSON.stringify({ enabled })
    });
    const onCount = Number(result.workspace?.agentsOn || 0);
    toast(enabled
      ? `Agent workforce on. ${number(onCount)} agent${onCount === 1 ? '' : 's'} can take work.`
      : 'Agent workforce off. No agent can take work.');
    await loadWorkspace();
  } catch (error) {
    buttons.forEach((button) => { button.disabled = false; });
    toast(error.message);
  }
}

async function deleteAgent(form) {
  const key = form.dataset.agentKey;
  const name = form.dataset.agentName;
  const confirmName = form.elements.confirmName?.value.trim() || '';
  if (confirmName !== name) return toast(`Type ${name} exactly to confirm.`);
  const button = form.querySelector('button[type="submit"]');
  if (button) button.disabled = true;
  try {
    await api(`/api/business/agents/${encodeURIComponent(key)}`, { method: 'DELETE', headers: csrfJson(), body: JSON.stringify({ confirmName }) });
    toast('Agent deleted. Execution history is kept.');
    closeInspector();
    await refreshAgentCenter();
  } catch (error) {
    if (button) button.disabled = false;
    toast(error.message);
  }
}

async function cancelAgentTask(taskId) {
  const button = $(`[data-task-cancel="${taskId}"]`);
  if (button) button.disabled = true;
  try {
    const result = await api(`/api/business/tasks/${encodeURIComponent(taskId)}/cancel`, { method: 'POST', headers: csrfJson(), body: '{}' });
    toast(result.inFlight ? 'Cancellation requested. It stops at the next execution boundary.' : 'Task cancelled.');
    await refreshAgentCenter({ render: false });
    closeInspector();
    renderPage();
  } catch (error) {
    if (button) button.disabled = false;
    toast(error.message);
  }
}

async function retryAgentTask(taskId) {
  const button = $(`[data-task-retry="${taskId}"]`);
  if (button) button.disabled = true;
  try {
    const result = await api(`/api/business/tasks/${encodeURIComponent(taskId)}/retry`, { method: 'POST', headers: csrfJson(), body: '{}' });
    toast(result.ok ? 'Retry completed.' : 'Retry finished with an error. Open the task for the stored code.');
    await refreshAgentCenter({ render: false });
    closeInspector();
    renderPage();
    if (result.taskId || result.task?.id) openTask(result.taskId || result.task.id);
  } catch (error) {
    if (button) button.disabled = false;
    toast(error.message);
  }
}

async function sendAssistant(form) {
  const input = form.elements.instruction;
  const instruction = input?.value.trim() || '';
  if (instruction.length < 2) return toast('Describe what you want Avenoris to do.');
  if (state.chatSending) return;
  const button = form.querySelector('button[type="submit"]');
  const label = button ? button.innerHTML : '';
  const files = chatFiles().slice(0, 3);
  state.chatSending = true;
  if (button) {
    button.disabled = true;
    button.textContent = files.length ? 'Adding files…' : 'Sending…';
  }
  /* The operator's own message and the waiting state appear at once. The server
     response replaces the waiting bubble; the whole page is not rebuilt. */
  const stamp = new Date().toISOString();
  const userMessage = {
    role: 'user',
    content: files.length ? `${instruction}\n\nAttachments: ${files.map((file) => file.name).join(', ')}` : instruction,
    createdAt: stamp,
  };
  const userNode = appendChatMessage(userMessage);
  const pendingNode = appendChatMessage({
    role: 'assistant',
    content: files.length ? 'Reading your photo or file, then answering…' : 'The assistant is working on this message…',
    createdAt: stamp,
    pending: true,
  });
  if (input) input.value = '';
  renderChatFiles();
  try {
    const attachmentIds = files.length ? await uploadChatFiles() : [];
    if (button) button.textContent = 'Waiting for the answer…';
    const result = await api('/api/business/assistant', {
      method: 'POST',
      headers: csrfJson(),
      body: JSON.stringify({ instruction, attachmentIds }),
    });
    pendingNode?.remove();
    const content = result.answer || result.message || result.output || (result.ok ? 'The request completed.' : 'The command layer could not complete the instruction.');
    const reply = {
      role: 'assistant',
      content,
      mode: result.mode,
      agentKey: result.agent?.key || null,
      taskId: result.task?.id || null,
      status: result.ok ? 'completed' : 'failed',
      createdAt: new Date().toISOString(),
    };
    appendChatMessage(reply);
    rememberChatMessage(userMessage);
    rememberChatMessage(reply);
    state.chatFiles = [];
    renderChatFiles();
    toast(result.ok
      ? result.mode === 'orchestration'
        ? 'Plan started.'
        : result.mode === 'agent'
          ? 'Specialist finished the task.'
          : result.mode === 'control'
            ? (result.message || 'Agent state changed.')
            : 'Avenoris answered.'
      : result.message || 'Check the reply for the reason.');
    if (result.task?.id) setTimeout(() => openTask(result.task.id), 150);
    else if (result.orchestration?.id) setTimeout(() => navigate('orchestrator'), 150);
  } catch (error) {
    pendingNode?.remove();
    /* Do not leave a message in the thread that the server never stored. Put
       the text back, so one correction can be sent without a duplicate. */
    userNode?.remove();
    if (input) input.value = instruction;
    const reply = {
      role: 'assistant',
      content: error.message || 'The request failed. Nothing was changed.',
      mode: 'error',
      status: 'failed',
      createdAt: new Date().toISOString(),
    };
    appendChatMessage(reply);
    rememberChatMessage(reply);
    toast(error.message);
  } finally {
    state.chatSending = false;
    if (button?.isConnected) {
      button.disabled = false;
      button.innerHTML = label;
    }
    form.elements.instruction?.focus();
  }
}

function stopAgentPolling() {
  if (state.agentPollTimer) {
    clearInterval(state.agentPollTimer);
    state.agentPollTimer = 0;
  }
}

function startAgentPolling() {
  stopAgentPolling();
  const live = state.route === 'agents' || state.route === 'bot-city';
  if (!live || !agentCenterData()) return;
  state.agentPollTimer = setInterval(async () => {
    if (!['agents', 'bot-city'].includes(state.route) || document.hidden) return;
    if (state.route === 'bot-city') {
      await refreshAgentCenter({ render: false });
      const next = citySignature(agentCenterAgents());
      const busy = $('#inspector')?.classList.contains('open') || state.pointerHeld;
      if (next !== state.citySignature && !busy) renderPage();
      return;
    }
    const since = state.agentFeedCursor || '';
    const payload = await optional(`/api/business/agent-events?since=${encodeURIComponent(since)}&limit=50`);
    if (!payload || payload.__unavailable || !(payload.events || []).length) {
      const label = $('#agent-feed-state');
      if (label) label.textContent = `live · ${timeFormat.format(new Date())}`;
      return;
    }
    state.agentFeedCursor = payload.nextCursor || payload.events[payload.events.length - 1].createdAt;
    const known = new Set((state.data.agentCenter?.recentEvents || []).map((event) => event.id));
    const fresh = payload.events.slice().reverse().filter((event) => !known.has(event.id));
    if (state.data.agentCenter && fresh.length) {
      state.data.agentCenter.recentEvents = [...fresh, ...(state.data.agentCenter.recentEvents || [])].slice(0, 60);
    }
    if (!fresh.length) {
      const label = $('#agent-feed-state');
      if (label) label.textContent = `live · ${timeFormat.format(new Date())}`;
      return;
    }
    const inspectorOpen = $('#inspector')?.classList.contains('open');
    const canRender = !state.pointerHeld && Date.now() - state.pointerReleasedAt > 200;
    if (!inspectorOpen && canRender) renderPage();
    else {
      const feed = $('#agent-feed');
      if (feed) feed.innerHTML = (state.data.agentCenter?.recentEvents || []).slice(0, 20).map(feedRow).join('');
    }
  }, 8000);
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
    if (result.webhookSecret) {
      const secretBox = $('#keys-secret');
      if (secretBox) secretBox.innerHTML = notice(`Webhook signing secret (shown once): ${result.webhookSecret}`, 'warning', 'lock');
    }
    toast(result.webhookSecret
      ? 'n8n saved. Copy the webhook signing secret from the panel; it is shown once.'
      : result.connection?.status === 'connected' ? 'n8n connected and verified.' : `n8n saved: ${result.connection?.health?.note || 'pending'}`);
    await loadWorkspace();
  } catch (error) {
    toast(error.message);
  }
}

function openKeysPanel() {
  if (!isPlatformOwner() && !isOwner()) {
    toast('Owner access is required for keys.');
    return;
  }
  const business = state.me?.activeBusiness;
  const n8n = state.data?.n8n && !state.data.n8n.__unavailable ? state.data.n8n : null;
  const connection = n8n?.connection || null;
  const ai = state.data?.ai?.ai || {};
  const canN8n = Boolean(business) && can('settings.manage');
  openInspector(`
    <p class="detail-kicker">Private owner panel</p>
    <div class="detail-head"><span class="glyph">${icon('lock')}</span><div><h2 id="inspector-title">Keys</h2><p>Encrypted on the server. Values are never shown again.</p></div></div>
    <div class="stack" style="gap:18px">
      <section class="panel">
        <div class="panel-head"><h2>n8n</h2><span class="panel-meta">${esc(connection?.status || 'not connected')}</span></div>
        <div class="panel-body">
          ${connection?.source === 'server' ? `<div style="margin-bottom:10px">${notice('A key from the deploy secrets is ready. Press Test n8n or Save n8n to adopt it. You do not need to type it.', '', 'lock')}</div>` : ''}
          ${connection?.health?.note ? `<div style="margin-bottom:10px">${notice(connection.health.note, connection.health.verified ? '' : 'warning', connection.health.verified ? 'check' : 'lock')}</div>` : ''}
          ${canN8n ? `<form id="keys-n8n-form" class="stack" style="gap:10px">
            <label class="field"><span>Base URL</span><input name="baseUrl" type="url" required value="${esc(connection?.baseUrl || 'https://n8n.avenoris.tech')}"></label>
            <label class="field"><span>API key</span><input name="apiKey" type="password" autocomplete="off" placeholder="${connection?.hasApiKey ? 'Stored - leave empty to keep' : 'Paste n8n API key'}"></label>
            <input type="hidden" name="webhookSecret" value="">
            <div id="keys-secret"></div>
            <div class="form-actions"><button class="button primary small" type="submit">Save n8n</button>${connection ? '<button class="button secondary small" type="button" data-n8n-test>Test n8n</button>' : ''}<button class="button ghost small" type="button" data-n8n-probe>Check host</button></div>
            <div id="keys-n8n-probe"></div>
            <p class="section-note">A test reads the workflow list only. It creates no workflow. Delete any test workflow right after.</p>
          </form>` : notice('n8n needs an active workspace. Finish the owner setup first.', 'warning')}
        </div>
      </section>
      ${isPlatformOwner() ? `<section class="panel">
        <div class="panel-head"><h2>Claude</h2><span class="panel-meta" id="claude-key-state">checking</span></div>
        <div class="panel-body">
          <form id="keys-claude-form" class="stack" style="gap:10px">
            <label class="field"><span>Claude API key</span><input name="apiKey" type="password" autocomplete="off" placeholder="Paste a new key"></label>
            <div class="form-actions"><button class="button primary small" type="submit">Save Claude key</button><button class="button secondary small" type="button" data-claude-check>Check key</button></div>
            <div id="keys-claude-check"></div>
            <p class="section-note">Check key reads the provider's model list. That is free: no message is sent and no tokens are billed. Saving a key never contacts the provider. Provider: ${esc(providerLabel(ai.provider))} · ${esc(ai.model || 'no model')}</p>
          </form>
        </div>
      </section>` : ''}
    </div>`);
  loadClaudeKeyStatus();
}

async function loadClaudeKeyStatus() {
  const element = $('#claude-key-state');
  if (!element) return;
  const status = await optional('/api/owner/ai/credential');
  if (!status || status.__unavailable) {
    element.textContent = status?.status === 403 ? 'owner only' : 'unavailable';
    return;
  }
  element.textContent = status.configured ? `stored ${relative(status.updatedAt)}` : 'not configured';
}

async function checkClaudeCredential() {
  const box = $('#keys-claude-check');
  if (box) box.innerHTML = notice('Reading the provider model list. No tokens are used.', '', 'activity');
  try {
    const result = await api('/api/owner/ai/credential/check', {
      method: 'POST',
      headers: csrfJson(),
      body: '{}'
    });
    const extra = Array.isArray(result.models) && result.models.length
      ? ` Models: ${result.models.slice(0, 6).join(', ')}.`
      : '';
    const text = `${result.note || 'Checked.'}${extra}`;
    if (box) box.innerHTML = notice(text, result.accepted === false ? 'warning' : '', result.accepted === false ? 'lock' : 'check');
    toast(text);
  } catch (error) {
    if (box) box.innerHTML = notice(error.message, 'bad', 'lock');
    toast(error.message);
  }
}

async function saveClaudeCredential(form) {
  const apiKey = form.elements.apiKey?.value.trim() || '';
  if (apiKey.length < 10) {
    toast('Enter the Claude API key.');
    return;
  }
  const button = form.querySelector('button[type="submit"]');
  if (button) button.disabled = true;
  try {
    const result = await api('/api/owner/ai/credential', {
      method: 'POST',
      headers: csrfJson(),
      body: JSON.stringify({ apiKey })
    });
    form.reset();
    toast(result.note || 'Claude key stored. No request was sent.');
    await loadClaudeKeyStatus();
    setTimeout(refresh, 350);
  } catch (error) {
    toast(error.message);
  } finally {
    if (button) button.disabled = false;
  }
}

async function testN8n() {
  try {
    const result = await api('/api/business/n8n/connection/test', { method: 'POST', headers: csrfJson(), body: '{}' });
    if (result.webhookSecret) {
      const secretBox = $('#keys-secret');
      if (secretBox) secretBox.innerHTML = notice(`Webhook signing secret (shown once): ${result.webhookSecret}`, 'warning', 'lock');
    }
    toast(result.health?.verified ? 'n8n answered the workflow API.' : `n8n: ${result.health?.note || 'unverified'}`);
    await loadWorkspace();
  } catch (error) {
    toast(error.message);
  }
}

async function probeN8nHost() {
  const box = $('#keys-n8n-probe');
  if (box) box.innerHTML = notice('Checking the n8n host from the Worker.', '', 'activity');
  try {
    const result = await api('/api/business/n8n/reachability');
    const text = result.ready
      ? `The Worker reached the n8n API. HTTP ${result.status} in ${result.ms} ms. A valid key is the only remaining step.`
      : result.reachable
        ? `The Worker reached the host, but n8n answered HTTP ${result.status}. Check the base URL; it must point at the n8n instance, not at a proxy page.`
        : `The Worker could not reach n8n: ${result.cause || 'no detail reported'}.`;
    if (box) box.innerHTML = notice(text, result.ready ? '' : 'warning', result.ready ? 'check' : 'lock');
    toast(text);
  } catch (error) {
    if (box) box.innerHTML = notice(error.message, 'bad', 'lock');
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
    await api(`/api/business/n8n/workflows/${id}/run`, { method: 'POST', headers: csrfJson(), body: JSON.stringify({ payload: { dryRun: true } }) });
    toast('Dry run queued; no message will be sent. Refreshing the execution record.');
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

function n8nApiFact(label, value, mono = false) {
  return `<div class="fact-row"><span>${esc(label)}</span><strong class="${mono ? 'mono wrap' : 'wrap'}">${value}</strong></div>`;
}

function renderRemoteN8nWorkflows(payload) {
  const box = $('#n8n-api-workflows');
  if (!box) return;
  if (!payload || payload.__unavailable) {
    box.innerHTML = notice(payload?.message || 'Remote workflows could not be read.', 'warning');
    return;
  }
  const workflows = payload.workflows || [];
  box.innerHTML = `
    <div class="section-head" style="margin:0 0 8px"><div><h2 class="section-title" style="font-size:13px">Workflows</h2><p class="section-note">Remote state from n8n. Inspect opens the stored definition; every write is approval-gated.</p></div><span class="head-meta">${plural(workflows.length, 'workflow')}</span></div>
    <div class="table-wrap"><table><thead><tr><th>Name</th><th>State</th><th>Nodes</th><th>Updated</th><th></th></tr></thead><tbody>
      ${workflows.map((workflow) => `<tr><td>${esc(workflow.name)}<div class="panel-meta mono">${esc(workflow.id)}</div></td><td>${workflow.active ? statusPill('live') : statusPill('idle')}</td><td>${workflow.nodeCount === null ? '—' : number(workflow.nodeCount)}</td><td>${esc(workflow.updatedAt ? date(workflow.updatedAt) : '—')}</td><td class="cell-actions">
        <button class="text-link" type="button" data-n8n-api-open="${esc(workflow.id)}">Inspect</button>
        <button class="text-link" type="button" data-n8n-api-action="execute" data-n8n-api-id="${esc(workflow.id)}">Execute</button>
        <button class="text-link" type="button" data-n8n-api-action="${workflow.active ? 'deactivate' : 'activate'}" data-n8n-api-id="${esc(workflow.id)}">${workflow.active ? 'Deactivate' : 'Activate'}</button>
        <button class="text-link danger" type="button" data-n8n-api-action="delete" data-n8n-api-id="${esc(workflow.id)}" data-n8n-api-name="${esc(workflow.name)}">Delete</button>
      </td></tr>`).join('') || '<tr><td colspan="5"><div class="small-empty">No remote workflows returned.</div></td></tr>'}
    </tbody></table></div>
    ${payload.nextCursor ? `<div class="form-actions" style="margin-top:10px"><button class="button small secondary" type="button" data-n8n-load="workflows">Load more workflows</button></div>` : ''}`;
}

function renderRemoteN8nExecutions(payload) {
  const box = $('#n8n-api-executions');
  if (!box) return;
  if (!payload || payload.__unavailable) {
    box.innerHTML = notice(payload?.message || 'Remote executions could not be read.', 'warning');
    return;
  }
  const executions = payload.executions || [];
  box.innerHTML = `
    <div class="section-head" style="margin:0 0 8px"><div><h2 class="section-title" style="font-size:13px">Remote executions</h2><p class="section-note">Retry and stop are approval-gated. A stale execution id returns the real n8n error.</p></div><span class="head-meta">${plural(executions.length, 'execution')}</span></div>
    <div class="table-wrap"><table><thead><tr><th>Status</th><th>Workflow</th><th>Mode</th><th>Started</th><th></th></tr></thead><tbody>
      ${executions.map((execution) => `<tr><td>${statusPill(execution.status)}</td><td class="mono">${esc(execution.workflowId || '—')}</td><td>${esc(execution.mode || '—')}</td><td>${esc(execution.startedAt ? date(execution.startedAt) : '—')}</td><td class="cell-actions">
        <button class="text-link" type="button" data-n8n-exec-action="retry" data-n8n-exec-id="${esc(execution.id)}">Retry</button>
        <button class="text-link" type="button" data-n8n-exec-action="stop" data-n8n-exec-id="${esc(execution.id)}">Stop</button>
      </td></tr>`).join('') || '<tr><td colspan="5"><div class="small-empty">No remote executions returned.</div></td></tr>'}
    </tbody></table></div>
    ${payload.nextCursor ? `<div class="form-actions" style="margin-top:10px"><button class="button small secondary" type="button" data-n8n-load="executions">Load more executions</button></div>` : ''}`;
}

function renderN8nOperations(payload) {
  const box = $('#n8n-api-operations');
  if (!box) return;
  if (!payload || payload.__unavailable) {
    box.innerHTML = notice(payload?.message || 'n8n operations could not be read.', 'warning');
    return;
  }
  const operations = payload.operations || [];
  box.innerHTML = `
    <div class="section-head" style="margin:0 0 8px"><div><h2 class="section-title" style="font-size:13px">n8n operation log</h2><p class="section-note">Stored requests. A pending row waits in Approvals and never reaches n8n before a decision.</p></div><span class="head-meta">${plural(operations.length, 'operation')}</span></div>
    <div class="table-wrap"><table><thead><tr><th>Operation</th><th>Status</th><th>Remote id</th><th>Requested</th><th></th></tr></thead><tbody>
      ${operations.map((operation) => {
        const execution = operation.result?.execution;
        const runLine = operation.kind === 'execute' && operation.result?.executionId
          ? `execution ${esc(operation.result.executionId)} · ${esc(execution?.status || operation.result.executionStatus || 'status not read')}${execution?.error?.message ? ` · ${esc(short(execution.error.message, 60))}` : ''}${operation.result.execution?.readError ? ` · ${esc(short(operation.result.execution.readError, 60))}` : ''}`
          : '';
        return `<tr><td>${esc(operation.label)}${operation.error ? `<div class="panel-meta">${esc(short(operation.error, 70))}</div>` : ''}${runLine ? `<div class="panel-meta mono">${runLine}</div>` : ''}</td><td>${statusPill(operation.status)}</td><td class="mono">${esc(short(operation.remoteId || '—', 24))}</td><td>${esc(date(operation.createdAt))}</td><td>${operation.approvalTaskId ? `<button class="text-link" type="button" data-task="${esc(operation.approvalTaskId)}">Approval</button>` : '—'}</td></tr>`;
      }).join('') || '<tr><td colspan="5"><div class="small-empty">No n8n operations yet.</div></td></tr>'}
    </tbody></table></div>`;
}

async function loadN8nApiSurface() {
  const statusBox = $('#n8n-api-status');
  if (!statusBox) return;
  const head = $('#n8n-api-head');
  statusBox.innerHTML = '<div class="small-empty">Checking the connected n8n instance…</div>';
  const status = await optional('/api/business/n8n/api/status');
  if (status?.__unavailable) {
    if (head) head.textContent = 'unavailable';
    statusBox.innerHTML = notice(status.message || 'The n8n API status is unavailable for this session.', 'warning');
    renderRemoteN8nWorkflows(null);
    renderRemoteN8nExecutions(null);
    renderN8nOperations(await optional('/api/business/n8n/operations'));
    return;
  }
  state.n8nApi = status;
  if (head) head.textContent = status.reachable ? 'reachable' : status.configured ? 'unreachable' : 'not configured';
  statusBox.innerHTML = [
    n8nApiFact('Base URL', esc(status.baseUrl || '—'), true),
    n8nApiFact('API key', status.hasApiKey ? 'stored server-side' : 'absent'),
    n8nApiFact('Reachable', status.reachable ? 'yes' : 'no'),
    n8nApiFact('Workflow count', status.workflowCount === null || status.workflowCount === undefined ? '—' : number(status.workflowCount)),
    n8nApiFact('Note', esc(status.error?.message || status.note || '—')),
  ].join('');
  if (!status.configured) {
    state.n8nWorkflowPayload = { ok: true, workflows: [] };
    state.n8nExecutionPayload = { ok: true, executions: [] };
    renderRemoteN8nWorkflows(state.n8nWorkflowPayload);
    renderRemoteN8nExecutions(state.n8nExecutionPayload);
    renderN8nOperations(await optional('/api/business/n8n/operations'));
    return;
  }
  if (!status.reachable) {
    state.n8nWorkflowPayload = { __unavailable: true, message: status.error?.message || 'n8n is not reachable.' };
    state.n8nExecutionPayload = { __unavailable: true, message: status.error?.message || 'n8n is not reachable.' };
    renderRemoteN8nWorkflows(state.n8nWorkflowPayload);
    renderRemoteN8nExecutions(state.n8nExecutionPayload);
    renderN8nOperations(await optional('/api/business/n8n/operations'));
    return;
  }
  const [workflows, executions, operations] = await Promise.all([
    optional('/api/business/n8n/api/workflows'),
    optional('/api/business/n8n/api/executions?limit=15'),
    optional('/api/business/n8n/operations'),
  ]);
  state.n8nWorkflowPayload = workflows;
  state.n8nExecutionPayload = executions;
  renderRemoteN8nWorkflows(workflows);
  renderRemoteN8nExecutions(executions);
  renderN8nOperations(operations);
}

async function loadMoreN8n(kind) {
  const current = kind === 'workflows' ? state.n8nWorkflowPayload : state.n8nExecutionPayload;
  if (!current?.nextCursor) return;
  const path = kind === 'workflows'
    ? `/api/business/n8n/api/workflows?cursor=${encodeURIComponent(current.nextCursor)}`
    : `/api/business/n8n/api/executions?limit=15&cursor=${encodeURIComponent(current.nextCursor)}`;
  const next = await optional(path);
  if (!next || next.__unavailable) {
    toast(next?.message || 'The next n8n page could not be read.');
    return;
  }
  if (kind === 'workflows') {
    state.n8nWorkflowPayload = {
      ...current,
      ...next,
      workflows: [...(current.workflows || []), ...(next.workflows || [])],
    };
    renderRemoteN8nWorkflows(state.n8nWorkflowPayload);
  } else {
    state.n8nExecutionPayload = {
      ...current,
      ...next,
      executions: [...(current.executions || []), ...(next.executions || [])],
    };
    renderRemoteN8nExecutions(state.n8nExecutionPayload);
  }
}

async function requestN8nApiAction(kind, remoteId, name = '', extra = {}) {
  try {
    let body = { ...extra };
    const labels = { create: 'Creation', update: 'Update', delete: 'Deletion', activate: 'Activation', deactivate: 'Deactivation', execute: 'Execution', retry: 'Retry', stop: 'Stop' };
    if (kind === 'delete') {
      const confirmed = window.prompt(`Type the exact workflow name to request deletion:\n${name}`);
      if (!confirmed) return;
      body = { confirmName: confirmed };
    }
    if (kind === 'execute' && extra.destinationNode === undefined && extra.payload === undefined) {
      const raw = window.prompt('Optional JSON input for this run (sent as the webhook body). Leave {} for a manual workflow.', '{}');
      if (raw === null) return;
      if (raw.trim()) {
        let parsed;
        try { parsed = JSON.parse(raw); } catch { toast('The run input must be valid JSON. Nothing was sent.'); return; }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          toast('The run input must be a JSON object. Nothing was sent.');
          return;
        }
        body.payload = parsed;
      }
    }
    const path = kind === 'delete'
      ? `/api/business/n8n/api/workflows/${encodeURIComponent(remoteId)}`
      : `/api/business/n8n/api/workflows/${encodeURIComponent(remoteId)}/${kind}`;
    const method = kind === 'delete' ? 'DELETE' : 'POST';
    const result = await api(path, { method, headers: csrfJson(), body: JSON.stringify(body) });
    toast(`${labels[kind] || 'Operation'} parked for owner approval.${result.operation?.approvalTaskId ? ' Open Approvals to decide.' : ''}`);
    await loadN8nApiSurface();
    await refreshAgentCenter({ render: false });
  } catch (error) {
    /* A branching workflow has more than one end. Ask which node to run to
       instead of choosing a branch the owner did not see. */
    if (kind === 'execute' && !body.destinationNode && error.detail?.candidates?.length) {
      const typed = window.prompt(`This workflow has several end nodes. Type the node name to run to:\n\n${error.detail.candidates.join('\n')}`);
      if (typed?.trim()) {
        await requestN8nApiAction(kind, remoteId, name, {
          destinationNode: typed.trim(),
          ...(body.payload !== undefined ? { payload: body.payload } : {})
        });
        return;
      }
    }
    toast(error.message);
  }
}

async function requestN8nExecutionAction(kind, executionId) {
  try {
    const body = kind === 'stop' ? { reason: 'Stopped from Avenoris' } : {};
    await api(`/api/business/n8n/api/executions/${encodeURIComponent(executionId)}/${kind}`, {
      method: 'POST', headers: csrfJson(), body: JSON.stringify(body)
    });
    toast(`${kind === 'retry' ? 'Retry' : 'Stop'} parked for owner approval.`);
    await loadN8nApiSurface();
  } catch (error) {
    toast(error.message);
  }
}

async function createRemoteN8nWorkflow(form) {
  const button = form.querySelector('button[type="submit"]');
  if (button) button.disabled = true;
  try {
    const name = form.elements.name?.value.trim() || '';
    if (!name) throw new Error('A workflow name is required.');
    let parsed;
    try { parsed = JSON.parse(form.elements.definition?.value || '{}'); } catch { throw new Error('The workflow definition must be valid JSON.'); }
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.nodes) || !parsed.nodes.length) {
      throw new Error('The definition needs a non-empty nodes array.');
    }
    const result = await api('/api/business/n8n/api/workflows', {
      method: 'POST', headers: csrfJson(),
      body: JSON.stringify({
        name,
        nodes: parsed.nodes,
        connections: parsed.connections || {},
        settings: parsed.settings || {},
        idempotencyKey: crypto.randomUUID()
      })
    });
    toast(result.reused ? 'This workflow request was already parked.' : 'Workflow creation parked for owner approval.');
    form.elements.definition.value = '{\n  "nodes": [],\n  "connections": {},\n  "settings": {}\n}';
    await loadN8nApiSurface();
    await refreshAgentCenter({ render: false });
  } catch (error) {
    toast(error.message);
  } finally {
    if (button) button.disabled = false;
  }
}

async function openRemoteN8nWorkflow(remoteId) {
  try {
    const result = await api(`/api/business/n8n/api/workflows/${encodeURIComponent(remoteId)}`);
    const workflow = result.workflow || {};
    const definition = JSON.stringify({
      name: workflow.name || '',
      nodes: workflow.nodes || [],
      connections: workflow.connections || {},
      settings: workflow.settings || {}
    }, null, 2);
    openInspector(`
      <p class="detail-kicker">n8n remote workflow · ${esc(remoteId)}</p>
      <div class="detail-head"><span class="glyph">${icon('workflows')}</span><div><h2 id="inspector-title">${esc(workflow.name || 'Remote workflow')}</h2><p>${workflow.active ? 'Active in n8n' : 'Inactive in n8n'}</p></div></div>
      <p class="detail-copy">The definition below is read from n8n. Saving creates an approval request; it does not change n8n until the owner approves.</p>
      <form id="n8n-remote-update-form" data-remote-id="${esc(remoteId)}" class="stack" style="gap:10px">
        <label class="field"><span>Workflow definition (JSON)</span><textarea name="definition" rows="18" spellcheck="false">${esc(definition)}</textarea></label>
        <div class="form-actions"><button class="button primary" type="submit">Request update</button><span class="panel-meta">Validated server-side before the request is stored.</span></div>
      </form>`);
  } catch (error) {
    toast(error.message);
  }
}

async function updateRemoteN8nWorkflow(form) {
  const remoteId = form.dataset.remoteId;
  const button = form.querySelector('button[type="submit"]');
  if (button) button.disabled = true;
  try {
    let parsed;
    try { parsed = JSON.parse(form.elements.definition?.value || '{}'); } catch { throw new Error('The workflow definition must be valid JSON.'); }
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.nodes) || !parsed.nodes.length) {
      throw new Error('The definition needs a non-empty nodes array.');
    }
    await api(`/api/business/n8n/api/workflows/${encodeURIComponent(remoteId)}`, {
      method: 'PATCH', headers: csrfJson(),
      body: JSON.stringify({ name: parsed.name || 'Updated workflow', nodes: parsed.nodes, connections: parsed.connections || {}, settings: parsed.settings || {} })
    });
    toast('Workflow update parked for owner approval.');
    closeInspector();
    await loadN8nApiSurface();
    await refreshAgentCenter({ render: false });
  } catch (error) {
    if (button) button.disabled = false;
    toast(error.message);
  }
}

async function listRemoteN8n() {
  await loadN8nApiSurface();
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
  $('#setup-form').addEventListener('submit', submitSetup);
  $('#keys-button').addEventListener('click', openKeysPanel);
  $('#invite-form').addEventListener('submit', submitInvite);
  $('#no-workspace-signout').addEventListener('click', signOut);
  document.addEventListener('pointerdown', () => { state.pointerHeld = true; }, true);
  document.addEventListener('pointerup', () => {
    state.pointerHeld = false;
    state.pointerReleasedAt = Date.now();
  }, true);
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
    const newAgent = target.closest('[data-agent-new]');
    if (newAgent) { event.preventDefault(); openNewAgent(); return; }
    const workforceToggle = target.closest('[data-workforce-toggle]');
    if (workforceToggle) { event.preventDefault(); event.stopPropagation(); toggleWorkforce(workforceToggle.dataset.enabled === 'true'); return; }
    const agentToggle = target.closest('[data-agent-toggle]');
    if (agentToggle) { event.preventDefault(); event.stopPropagation(); toggleAgent(agentToggle.dataset.agentToggle, agentToggle.dataset.agentAction); return; }
    const taskCancel = target.closest('[data-task-cancel]');
    if (taskCancel) { event.preventDefault(); cancelAgentTask(taskCancel.dataset.taskCancel); return; }
    const taskRetry = target.closest('[data-task-retry]');
    if (taskRetry) { event.preventDefault(); retryAgentTask(taskRetry.dataset.taskRetry); return; }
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
    const sheetsApprove = target.closest('[data-sheets-approve]');
    if (sheetsApprove) { event.preventDefault(); approveSheetsWrite(sheetsApprove.dataset.sheetsApprove); return; }
    const googleAppTest = target.closest('[data-google-app-test]');
    if (googleAppTest) { event.preventDefault(); testGoogleApp(); return; }
    const googleAppRemove = target.closest('[data-google-app-remove]');
    if (googleAppRemove) { event.preventDefault(); removeGoogleApp(); return; }
    const googleCopy = target.closest('[data-google-copy-callback]');
    if (googleCopy) { event.preventDefault(); copyGoogleCallback(googleCopy.dataset.googleCopyCallback); return; }
    const documentDelete = target.closest('[data-document-delete]');
    if (documentDelete) { event.preventDefault(); deleteDocument(documentDelete.dataset.documentDelete); return; }
    const claudeCheck = target.closest('[data-claude-check]');
    if (claudeCheck) { event.preventDefault(); checkClaudeCredential(); return; }
    const n8nProbe = target.closest('[data-n8n-probe]');
    if (n8nProbe) { event.preventDefault(); probeN8nHost(); return; }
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
    const n8nApiRefresh = target.closest('[data-n8n-api-refresh]');
    if (n8nApiRefresh) { event.preventDefault(); loadN8nApiSurface(); return; }
    const n8nApiOpen = target.closest('[data-n8n-api-open]');
    if (n8nApiOpen) { event.preventDefault(); openRemoteN8nWorkflow(n8nApiOpen.dataset.n8nApiOpen); return; }
    const n8nApiAction = target.closest('[data-n8n-api-action]');
    if (n8nApiAction) { event.preventDefault(); requestN8nApiAction(n8nApiAction.dataset.n8nApiAction, n8nApiAction.dataset.n8nApiId, n8nApiAction.dataset.n8nApiName || ''); return; }
    const n8nLoad = target.closest('[data-n8n-load]');
    if (n8nLoad) { event.preventDefault(); loadMoreN8n(n8nLoad.dataset.n8nLoad); return; }
    const n8nExecAction = target.closest('[data-n8n-exec-action]');
    if (n8nExecAction) { event.preventDefault(); requestN8nExecutionAction(n8nExecAction.dataset.n8nExecAction, n8nExecAction.dataset.n8nExecId); return; }
    const leadOpen = target.closest('[data-lead-open]');
    if (leadOpen) { event.preventDefault(); openLead(leadOpen.dataset.leadOpen); return; }
    const leadBack = target.closest('[data-lead-back]');
    if (leadBack) { event.preventDefault(); location.hash = 'leads'; return; }
    if (target.closest('[data-lead-retry]')) { event.preventDefault(); loadLeadDetail(state.selectedLeadId, true); return; }
    const leadFilter = target.closest('[data-lead-filter]');
    if (leadFilter) { event.preventDefault(); state.leadStatus = leadFilter.dataset.leadFilter || 'all'; renderPage(); return; }
    if (target.closest('[data-lead-refresh]')) { event.preventDefault(); refreshLeads(); return; }
    if (target.closest('#bell-button')) { event.preventDefault(); navigate('notifications'); return; }
    const notificationOpen = target.closest('[data-notification-open]');
    if (notificationOpen) { event.preventDefault(); openNotification(notificationOpen.dataset.notificationOpen, notificationOpen.dataset.notificationHref); return; }
    const notificationRead = target.closest('[data-notification-read]');
    if (notificationRead) { event.preventDefault(); markNotificationRead(notificationRead.dataset.notificationRead); return; }
    if (target.closest('[data-notification-read-all]')) { event.preventDefault(); markAllNotificationsRead(); return; }
    if (target.closest('[data-push-disable]')) { event.preventDefault(); disablePushNotifications(); return; }
    const customerNew = target.closest('[data-customer-new]');
    if (customerNew) { event.preventDefault(); openCustomerCreate(); return; }
    const customerOpen = target.closest('[data-customer-open]');
    if (customerOpen) { event.preventDefault(); openCustomerDetail(customerOpen.dataset.customerOpen); return; }
    const customerLink = target.closest('[data-customer-link]');
    if (customerLink) { event.preventDefault(); customerLinkAction(customerLink.dataset.customerLink, 'POST'); return; }
    const customerLinkRevoke = target.closest('[data-customer-link-revoke]');
    if (customerLinkRevoke) { event.preventDefault(); customerLinkAction(customerLinkRevoke.dataset.customerLinkRevoke, 'DELETE'); return; }
    if (target.closest('[data-customer-copy-link]')) { event.preventDefault(); copyCustomerLink(); return; }
    const customerTest = target.closest('[data-customer-test]');
    if (customerTest) { event.preventDefault(); runCustomerTest(customerTest.dataset.customerTest); return; }
    const customerApprove = target.closest('[data-customer-approve]');
    if (customerApprove) { event.preventDefault(); decideCustomer(customerApprove.dataset.customerApprove, 'approve'); return; }
    const customerReject = target.closest('[data-customer-reject]');
    if (customerReject) { event.preventDefault(); decideCustomer(customerReject.dataset.customerReject, 'reject'); return; }
    const customerEnable = target.closest('[data-customer-enable]');
    if (customerEnable) { event.preventDefault(); enableCustomerAutomation(customerEnable.dataset.customerEnable); return; }
    const customerExecutionToken = target.closest('[data-customer-execution-token]');
    if (customerExecutionToken) { event.preventDefault(); issueCustomerExecutionToken(customerExecutionToken.dataset.customerExecutionToken); return; }
    const customerLoadWorkflows = target.closest('[data-customer-load-workflows]');
    if (customerLoadWorkflows) { event.preventDefault(); loadCustomerWorkflows(customerLoadWorkflows.dataset.customerLoadWorkflows); return; }
    const customerRevokeCreds = target.closest('[data-customer-revoke-creds]');
    if (customerRevokeCreds) {
      event.preventDefault();
      if (!window.confirm('Revoke every stored credential for this customer?')) return;
      api(`/api/owner/customers/${encodeURIComponent(customerRevokeCreds.dataset.customerRevokeCreds)}/credentials`, { method: 'DELETE', headers: csrfJson() })
        .then(() => { toast('Stored credentials revoked.'); return refreshCustomerDetail(customerRevokeCreds.dataset.customerRevokeCreds); })
        .catch((error) => toast(error.message));
      return;
    }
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
    if (target.closest('#assistant-attach')) {
      event.preventDefault();
      document.getElementById('assistant-files')?.click();
      return;
    }
    const removeAttachment = target.closest('[data-remove-attachment]');
    if (removeAttachment) {
      event.preventDefault();
      chatFiles().splice(Number(removeAttachment.dataset.removeAttachment), 1);
      renderChatFiles();
      return;
    }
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
    const proposalReview = target.closest('[data-proposal-review]');
    if (proposalReview) { event.preventDefault(); reviewAutomationProposal(proposalReview.dataset.proposal, proposalReview.dataset.proposalReview); return; }
    const proposalEdit = target.closest('[data-proposal-edit]');
    if (proposalEdit) { event.preventDefault(); editAutomationProposal(proposalEdit.dataset.proposalEdit); return; }
    const proposalImplement = target.closest('[data-proposal-implement]');
    if (proposalImplement) { event.preventDefault(); implementAutomationProposal(proposalImplement.dataset.proposalImplement); return; }
    const proposalActivate = target.closest('[data-proposal-activate]');
    if (proposalActivate) { event.preventDefault(); activateAutomationProposal(proposalActivate.dataset.proposalActivate); return; }
    const proposalTest = target.closest('[data-proposal-test]');
    if (proposalTest) { event.preventDefault(); testAutomationProposal(proposalTest.dataset.proposalTest); return; }
    const proposalPause = target.closest('[data-proposal-pause]');
    if (proposalPause) { event.preventDefault(); pauseAutomationProposal(proposalPause.dataset.proposalPause); return; }
    const proposalInspect = target.closest('[data-proposal-inspect]');
    if (proposalInspect) { event.preventDefault(); inspectAutomationProposal(proposalInspect.dataset.proposalInspect); return; }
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
    const walletRefresh = target.closest('[data-wallet-refresh]');
    if (walletRefresh) { event.preventDefault(); loadWallet(true); return; }
    const freeCheck = target.closest('[data-agent-free-check]');
    if (freeCheck) { event.preventDefault(); runFreeAgentCheck(freeCheck.dataset.agentFreeCheck); return; }
    const automationToggle = target.closest('[data-automation-toggle]');
    if (automationToggle) { event.preventDefault(); toggleAutomation(automationToggle.dataset.automationToggle, automationToggle.dataset.enabled === 'true'); return; }
    const automationOpen = target.closest('[data-automation-open]');
    if (automationOpen) { event.preventDefault(); openAutomationDetail(automationOpen.dataset.automationOpen); return; }
    const automationRun = target.closest('[data-automation-run]');
    if (automationRun) { event.preventDefault(); runAutomationNow(automationRun.dataset.automationRun); return; }
    const automationDelete = target.closest('[data-automation-delete]');
    if (automationDelete) { event.preventDefault(); deleteAutomationRow(automationDelete.dataset.automationDelete); return; }
    if (target.closest('[data-automation-close]')) { event.preventDefault(); state.automationDetail = null; renderPage(); return; }
    const n8nCenterToggle = target.closest('[data-n8n-center-toggle]');
    if (n8nCenterToggle) { event.preventDefault(); toggleN8nRemoteWorkflow(n8nCenterToggle.dataset.n8nCenterToggle, n8nCenterToggle.dataset.active === 'true'); return; }
    const n8nCenterOpen = target.closest('[data-n8n-center-open]');
    if (n8nCenterOpen) { event.preventDefault(); openN8nCenterWorkflow(n8nCenterOpen.dataset.n8nCenterOpen); return; }
    const n8nCenterRefresh = target.closest('[data-n8n-center-refresh]');
    if (n8nCenterRefresh) { event.preventDefault(); syncN8nCenter(true); return; }
    const n8nRunRequest = target.closest('[data-n8n-run-request]');
    if (n8nRunRequest) { event.preventDefault(); requestN8nApiAction('execute', n8nRunRequest.dataset.n8nRunRequest, n8nRunRequest.dataset.n8nRunName || ''); return; }
    const n8nRetryRequest = target.closest('[data-n8n-retry-request]');
    if (n8nRetryRequest) { event.preventDefault(); requestN8nExecutionAction('retry', n8nRetryRequest.dataset.n8nRetryRequest); return; }
    const n8nExecOpen = target.closest('[data-n8n-exec-open]');
    if (n8nExecOpen) { event.preventDefault(); openN8nExecution(n8nExecOpen.dataset.n8nExecOpen); return; }
    if (target.closest('[data-n8n-center-close]')) { event.preventDefault(); state.n8nCenterDetail = null; state.n8nExecutionDetail = null; renderPage(); return; }
    const metricsToken = target.closest('[data-metrics-token]');
    if (metricsToken) { event.preventDefault(); createMetricsKey(); return; }
    const schedulerIssue = target.closest('[data-scheduler-issue]');
    if (schedulerIssue) { event.preventDefault(); issueSchedulerKey(); return; }
    const automationTick = target.closest('[data-automation-tick]');
    if (automationTick) { event.preventDefault(); runAutomationTick(); return; }
    const pushEnable = target.closest('[data-push-enable]');
    if (pushEnable) { event.preventDefault(); enablePushNotifications(); return; }
    const pushTest = target.closest('[data-push-test]');
    if (pushTest) { event.preventDefault(); sendTestPush(); return; }
    const paidApproval = target.closest('[data-paid-approval]');
    if (paidApproval) { event.preventDefault(); requestPaidApproval(); return; }
    const budgetSave = target.closest('[data-budget-save]');
    if (budgetSave) { event.preventDefault(); saveAiBudget(); return; }
    const budgetResume = target.closest('[data-budget-resume]');
    if (budgetResume) { event.preventDefault(); resumeAiBudgetQueue(); return; }
    const installButton = target.closest('[data-install-app]');
    if (installButton) { event.preventDefault(); installApp(); return; }
    const workflowTemplate = target.closest('[data-workflow-template]');
    if (workflowTemplate) { event.preventDefault(); installWorkflowTemplate(workflowTemplate.dataset.workflowTemplate); return; }
    const workflowRun = target.closest('[data-workflow-run]');
    if (workflowRun) { event.preventDefault(); runWorkflow(workflowRun.dataset.workflowRun); return; }
    const workflowTrigger = target.closest('[data-workflow-trigger]');
    if (workflowTrigger) { event.preventDefault(); workflowDeliveryAction(workflowTrigger.dataset.workflowTrigger, 'trigger'); return; }
    const workflowRotate = target.closest('[data-workflow-rotate]');
    if (workflowRotate) { event.preventDefault(); workflowDeliveryAction(workflowRotate.dataset.workflowRotate, 'rotate'); return; }
    const workflowActivate = target.closest('[data-workflow-activate]');
    if (workflowActivate) { event.preventDefault(); workflowDeliveryAction(workflowActivate.dataset.workflowActivate, 'activate'); return; }
    const workflowPause = target.closest('[data-workflow-pause]');
    if (workflowPause) { event.preventDefault(); workflowDeliveryAction(workflowPause.dataset.workflowPause, 'pause'); return; }
    const workflowVersions = target.closest('[data-workflow-versions]');
    if (workflowVersions) { event.preventDefault(); workflowDeliveryAction(workflowVersions.dataset.workflowVersions, 'versions'); return; }
    const copySecret = target.closest('[data-copy-trigger-secret]');
    if (copySecret) { event.preventDefault(); copyTriggerSecret(copySecret); return; }
  });

  document.addEventListener('submit', (event) => {
    if (event.target.id === 'proposal-form') { event.preventDefault(); submitProposalRequest(event.target); return; }
    if (event.target.id === 'command-form') { event.preventDefault(); submitCommand(event.target); }
    if (event.target.id === 'team-form') { event.preventDefault(); submitTeam(event.target); }
    if (event.target.id === 'settings-form') { event.preventDefault(); submitSettings(event.target); }
    if (event.target.id === 'memory-form') { event.preventDefault(); submitMemory(event.target); }
    if (event.target.id === 'orchestration-form') { event.preventDefault(); startOrchestration(event.target); }
    if (event.target.id === 'google-app-form') { event.preventDefault(); saveGoogleApp(event.target); }
    if (event.target.dataset.integrationForm) { event.preventDefault(); submitIntegrationForm(event.target.dataset.integrationForm, event.target); }
    if (event.target.id === 'document-form') { event.preventDefault(); uploadDocument(event.target); }
    if (event.target.id === 'knowledge-search-form') { event.preventDefault(); searchKnowledge(event.target); }
    if (event.target.id === 'agent-create-form') { event.preventDefault(); createAgentFromForm(event.target); }
    if (event.target.id === 'agent-edit-form') { event.preventDefault(); saveAgentForm(event.target); }
    if (event.target.id === 'agent-task-form') { event.preventDefault(); assignAgentTask(event.target); }
    if (event.target.id === 'agent-delete-form') { event.preventDefault(); deleteAgent(event.target); }
    if (event.target.id === 'assistant-form') { event.preventDefault(); sendAssistant(event.target); }
    if (event.target.id === 'password-form') { event.preventDefault(); changePassword(event.target); }
    if (event.target.id === 'n8n-connection-form') { event.preventDefault(); saveN8nConnection(event.target); }
    if (event.target.id === 'keys-n8n-form') { event.preventDefault(); saveN8nConnection(event.target); }
    if (event.target.id === 'keys-claude-form') { event.preventDefault(); saveClaudeCredential(event.target); }
    if (event.target.id === 'n8n-workflow-form') { event.preventDefault(); registerN8nWorkflow(event.target); }
    if (event.target.id === 'n8n-api-create-form') { event.preventDefault(); createRemoteN8nWorkflow(event.target); }
    if (event.target.id === 'n8n-remote-update-form') { event.preventDefault(); updateRemoteN8nWorkflow(event.target); }
    if (event.target.id === 'sheets-form') { event.preventDefault(); submitSheetsForm(event.target, event.submitter?.dataset.sheetsAction || 'read'); }
    if (event.target.id === 'sheets-write-form') { event.preventDefault(); submitSheetsForm(event.target, event.submitter?.dataset.sheetsAction || 'request'); }
    if (event.target.id === 'tool-run-form') { event.preventDefault(); runTool(event.target); }
    if (event.target.id === 'automation-create-form') { event.preventDefault(); createAutomationFromForm(event.target); }
    if (event.target.id === 'push-preferences-form') { event.preventDefault(); savePushPreferences(event.target); }
    if (event.target.id === 'lead-research-form') { event.preventDefault(); submitLeadResearch(event.target); }
    if (event.target.id === 'lead-update-form') { event.preventDefault(); submitLeadUpdate(event.target); }
    if (event.target.id === 'lead-draft-form') { event.preventDefault(); submitLeadDraft(event.target); }
    if (event.target.id === 'customer-create-form') { event.preventDefault(); createCustomerFromForm(event.target); }
    if (event.target.id === 'customer-workflow-form') { event.preventDefault(); mapCustomerWorkflow(event.target); }
    if (event.target.id === 'customer-delete-form') { event.preventDefault(); deleteCustomerFromForm(event.target); }
  });

  $('#view').addEventListener('input', (event) => {
    if (event.target.id === 'agent-search') applyAgentFilters();
    if (event.target.id === 'task-search') applyTaskFilters();
    if (event.target.id === 'memory-search') applyMemoryFilter();
    if (event.target.id === 'client-search') applyClientFilters();
    if (event.target.id === 'lead-search') applyLeadFilters();
  });

  $('#view').addEventListener('change', (event) => {
    if (event.target.id === 'assistant-files') {
      addChatFiles(event.target.files);
      event.target.value = '';
    }
    if (event.target.id === 'automation-action') {
      const row = $('#automation-workflow-row');
      if (row) row.hidden = event.target.value !== 'n8n_workflow';
    }
    if (event.target.id === 'automation-schedule-type') {
      const type = event.target.value;
      const time = document.querySelector('#automation-create-form input[name="time"]')?.closest('.field');
      const minutes = document.querySelector('#automation-create-form input[name="minutes"]')?.closest('.field');
      if (time) time.hidden = type !== 'daily';
      if (minutes) minutes.hidden = type !== 'interval';
    }
    if (['agent-status'].includes(event.target.id)) applyAgentFilters();
    if (event.target.id === 'task-status') applyTaskFilters();
    if (event.target.id === 'activity-kind') applyActivityFilter();
    if (event.target.matches('[data-agent-level]')) syncAgentToolChoices(event.target.form);
  });

  /* Enter sends a chat message; Shift+Enter adds a line. */
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey) return;
    if (!(event.target instanceof Element) || !event.target.matches('#assistant-form textarea')) return;
    const field = event.target;
    event.preventDefault();
    field.form?.requestSubmit();
  });

  /* An SVG building is a real button for the keyboard too. */
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    if (!(event.target instanceof Element)) return;
    const customerRow = event.target.closest('[data-customer-open]');
    if (customerRow) {
      event.preventDefault();
      openCustomerDetail(customerRow.dataset.customerOpen);
      return;
    }
    const building = event.target.closest('.city-building');
    if (!building) return;
    event.preventDefault();
    openAgent(building.dataset.agent);
  });

  window.addEventListener('hashchange', () => {
    closeInspector();
    showOAuthResult();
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
    const row = event.target.closest('tr[data-agent], tr[data-task], .agent-row[data-agent]');
    if (!row) return;
    event.preventDefault();
    if (row.dataset.agent) openAgent(row.dataset.agent);
    else openTask(row.dataset.task);
  });

  registerPwa();
  bootstrap();
}

init();
