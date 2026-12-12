/* Private customer app page. The link token lives in the URL fragment, then in
   this tab's sessionStorage. It is sent only in a request header, never in a
   query string, a page source, or a log. */

const LINK_KEY = 'avenoris.composio.link.v1';
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{20,128}$/;

const el = (id) => document.getElementById(id);
const state = { token: '', payload: null, notice: null, busy: false, loadError: '' };

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).format(date);
}

function relative(value) {
  if (!value) return '';
  const then = new Date(value).getTime();
  if (!Number.isFinite(then)) return '';
  const seconds = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} h ago`;
  return `${Math.round(seconds / 86400)} d ago`;
}

function toast(message) {
  const node = el('toast');
  if (!node) return;
  node.textContent = message;
  node.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { node.hidden = true; }, 4200);
}

function showNotice(message, tone = '') {
  const node = el('notice');
  if (!node) return;
  node.textContent = message;
  node.className = `notice${tone ? ` ${tone}` : ''}`;
  node.hidden = !message;
}

function readToken() {
  const raw = String(location.hash || '').replace(/^#/, '');
  if (raw.startsWith('status=') || raw.includes('&app=')) {
    const params = new URLSearchParams(raw);
    const status = params.get('status');
    const app = String(params.get('app') || '').replaceAll('_', ' ');
    const error = params.get('error');
    if (status === 'connected') {
      showNotice(`${app ? app[0].toUpperCase() + app.slice(1) : 'The app'} returned. Avenoris checks the connection and runs a harmless read before it calls the app healthy.`, 'live');
    } else if (status === 'failed') {
      showNotice(`The sign-in did not complete${error ? ` (${String(error).replaceAll('_', ' ')})` : ''}. Try again from this page.`, 'bad');
    }
    try { history.replaceState(null, '', location.pathname); } catch { /* no history */ }
    try { return sessionStorage.getItem(LINK_KEY) || ''; } catch { return ''; }
  }
  if (TOKEN_PATTERN.test(raw)) {
    try { sessionStorage.setItem(LINK_KEY, raw); } catch { /* private mode */ }
    try { history.replaceState(null, '', location.pathname); } catch { /* no history */ }
    return raw;
  }
  try { return sessionStorage.getItem(LINK_KEY) || ''; } catch { return ''; }
}

async function api(path, { method = 'GET', body } = {}) {
  if (!state.token) throw new Error('Open your private Avenoris link again.');
  const response = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: {
      'x-avenoris-apps': state.token,
      accept: 'application/json',
      ...(body !== undefined ? { 'content-type': 'application/json' } : {})
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.ok === false) {
    const error = new Error(payload?.error?.message || 'The request failed.');
    error.status = response.status;
    error.code = payload?.error?.code;
    if ([401, 410].includes(response.status)) {
      state.token = '';
      try { sessionStorage.removeItem(LINK_KEY); } catch { /* private mode */ }
    }
    throw error;
  }
  return payload;
}

function statusMeta(status) {
  const map = {
    verified: { label: 'Connected and tested', tone: 'live' },
    active: { label: 'Connected · test pending', tone: 'attention' },
    pending: { label: 'Waiting for sign-in', tone: 'attention' },
    failed: { label: 'Needs attention', tone: 'failed' },
    expired: { label: 'Expired · reconnect', tone: 'failed' },
    revoked: { label: 'Access revoked', tone: 'failed' },
    disconnected: { label: 'Disconnected', tone: 'idle' },
    not_connected: { label: 'Not connected', tone: 'idle' }
  };
  return map[status] || { label: String(status || 'Not connected').replaceAll('_', ' '), tone: 'idle' };
}

function connectionFor(toolkit) {
  return (state.payload?.connections || []).find((row) => row.toolkit === toolkit) || null;
}

function appRow(app) {
  const connection = connectionFor(app.id);
  const status = connection?.status || 'not_connected';
  const meta = statusMeta(status);
  const hasAccount = Boolean(connection?.accountConfigured);
  const canConnect = state.payload?.configured !== false && !['active', 'verified'].includes(status);
  const connectLabel = status === 'not_connected' || status === 'disconnected'
    ? `Connect ${app.name}`
    : status === 'pending'
      ? 'Start again'
      : 'Reconnect';
  const checkLabel = status === 'verified' ? 'Check again' : 'Test read';
  return `<article class="app-row" data-app="${escapeHtml(app.id)}">
    <span class="app-mark" aria-hidden="true">${escapeHtml(app.mark)}</span>
    <div class="app-body">
      <div class="app-title"><h3>${escapeHtml(app.name)}</h3><span class="app-category">${escapeHtml(app.category)}${app.google ? ' · optional' : ''}</span></div>
      <p class="app-copy">${escapeHtml(app.description)}</p>
      <div class="app-status"><span class="status-dot ${meta.tone}"></span><span>${escapeHtml(meta.label)}</span>${connection?.lastCheckedAt ? `<small>${escapeHtml(relative(connection.lastCheckedAt))}</small>` : ''}</div>
      ${connection?.label ? `<small class="app-note">${escapeHtml(connection.label)}</small>` : ''}
      ${connection?.lastTestDetail ? `<small class="app-note">${escapeHtml(connection.lastTestDetail)}</small>` : ''}
      ${connection?.statusReason ? `<small class="app-note">${escapeHtml(connection.statusReason)}</small>` : ''}
      <small class="app-note">${escapeHtml(app.note || '')}</small>
      <div class="app-actions">
        ${state.payload?.configured === false
          ? '<button class="button small" type="button" disabled>Connections are not configured</button>'
          : canConnect
            ? `<button class="button primary small" type="button" data-connect="${escapeHtml(app.id)}">${escapeHtml(connectLabel)}</button>`
            : `<button class="button secondary small" type="button" data-check="${escapeHtml(app.id)}">${escapeHtml(checkLabel)}</button>`}
        ${hasAccount && status !== 'disconnected' ? `<button class="button ghost small" type="button" data-disconnect="${escapeHtml(app.id)}">Disconnect</button>` : ''}
        ${app.requiresTestInput && hasAccount && ['active', 'verified'].includes(status) ? `<label class="app-test-input"><span>${escapeHtml(app.requiresTestInput)}</span><input data-test-input="${escapeHtml(app.id)}" autocomplete="off" placeholder="Sheet id"></label>` : ''}
      </div>
    </div>
  </article>`;
}

function render() {
  if (!state.token) {
    el('status-band').hidden = true;
    el('content').innerHTML = `<section class="empty-panel">
      <p class="kicker">Private link required</p>
      <h2>Open the link from Avenoris.</h2>
      <p class="muted">This page needs the private link that Avenoris sent to your company. The link opens one customer only and expires after 30 days.</p>
      <button class="button primary wide" type="button" data-reload>Open the link again</button>
    </section>`;
    return;
  }
  const payload = state.payload;
  if (!payload) {
    el('content').innerHTML = state.loadError
      ? `<section class="empty-panel">
          <p class="kicker">The app page could not load</p>
          <h2>Nothing was changed.</h2>
          <p class="muted">${escapeHtml(state.loadError)}</p>
          <button class="button primary wide" type="button" data-retry>Try again</button>
        </section>`
      : `<section class="empty-panel"><p class="kicker">Reading the private link</p><h2>Opening your app list</h2><p class="muted">The link is checked against one customer. No other company is loaded.</p></section>`;
    return;
  }
  const connections = payload.connections || [];
  const connected = connections.filter((row) => ['active', 'verified'].includes(row.status)).length;
  el('business-name').textContent = payload.business?.name || 'Your company';
  el('connected-count').textContent = `${connected} app${connected === 1 ? '' : 's'}`;
  el('link-expires').textContent = formatDate(payload.link?.expiresAt);
  el('status-band').hidden = false;
  el('content').innerHTML = `
    <div class="apps-head"><h2>Applications</h2><span>${connections.length} account${connections.length === 1 ? '' : 's'} on record</span></div>
    <div class="app-list">${(payload.catalog || []).map(appRow).join('')}</div>
    <p class="app-note" style="margin-top:16px">No write action is enabled. Avenoris can read only the apps you connect, and only through the actions shown here.</p>`;
}

async function load() {
  if (!state.token) { render(); return; }
  try {
    state.payload = await api('/api/public/composio');
    state.loadError = '';
    if (state.payload?.configured === false) {
      showNotice('App connections are not configured yet. Ask your Avenoris contact to finish the server setup.', 'bad');
    }
    render();
  } catch (error) {
    state.payload = null;
    if ([401, 410].includes(error.status)) {
      state.loadError = '';
      showNotice(error.message, 'bad');
      render();
      return;
    }
    state.loadError = error.message || 'The app page could not be loaded. No connection was changed.';
    showNotice(state.loadError, 'bad');
    render();
  }
}

async function connect(toolkit) {
  if (state.busy) return;
  state.busy = true;
  const button = document.querySelector(`[data-connect="${toolkit}"]`);
  if (button) { button.disabled = true; button.textContent = 'Opening…'; }
  try {
    const result = await api(`/api/public/composio/connections/${encodeURIComponent(toolkit)}/connect`, { method: 'POST', body: {} });
    if (!result.redirectUrl) throw new Error('The provider did not return a sign-in page.');
    window.location.assign(result.redirectUrl);
  } catch (error) {
    state.busy = false;
    const app = (state.payload?.catalog || []).find((row) => row.id === toolkit);
    if (button) { button.disabled = false; button.textContent = `Connect ${app?.name || toolkit}`; }
    toast(error.message);
  }
}

async function check(toolkit) {
  const input = document.querySelector(`[data-test-input="${toolkit}"]`);
  const body = input?.value.trim() ? { spreadsheetId: input.value.trim() } : {};
  try {
    const result = await api(`/api/public/composio/connections/${encodeURIComponent(toolkit)}/check`, { method: 'POST', body });
    toast(result.connection?.status === 'verified' ? 'Read test passed. The app is healthy.' : `The app is ${statusMeta(result.connection?.status).label.toLowerCase()}.`);
    await load();
  } catch (error) {
    toast(error.message);
    await load();
  }
}

async function disconnect(toolkit) {
  if (!window.confirm('Disconnect this app and remove its account from Composio?')) return;
  try {
    await api(`/api/public/composio/connections/${encodeURIComponent(toolkit)}/disconnect`, { method: 'POST', body: {} });
    toast('The app account was removed. You can connect it again.');
    await load();
  } catch (error) {
    toast(error.message);
  }
}

document.addEventListener('click', (event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  const connectButton = target.closest('[data-connect]');
  if (connectButton) { event.preventDefault(); connect(connectButton.dataset.connect); return; }
  const checkButton = target.closest('[data-check]');
  if (checkButton) { event.preventDefault(); check(checkButton.dataset.check); return; }
  const disconnectButton = target.closest('[data-disconnect]');
  if (disconnectButton) { event.preventDefault(); disconnect(disconnectButton.dataset.disconnect); return; }
  if (target.closest('[data-reload]')) { event.preventDefault(); window.location.reload(); }
  if (target.closest('[data-retry]')) { event.preventDefault(); state.loadError = ''; render(); load(); }
});

el('refresh-button')?.addEventListener('click', load);

state.token = readToken();
render();
load();
