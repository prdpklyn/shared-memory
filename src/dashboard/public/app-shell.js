const tabModules = {
  knowledge: () => import('./app-knowledge.js'),
  tryit: () => import('./app-tryit.js'),
  health: () => import('./app-health.js'),
  activity: () => import('./app-activity.js')
};

const state = {
  activeTab: 'knowledge',
  devViewEnabled: false,
  renderGeneration: 0,
  moduleCache: new Map(),
  devViewModule: null
};

const elements = {
  refreshButton: document.querySelector('#refresh-button'),
  devViewButton: document.querySelector('#devview-button'),
  statusLine: document.querySelector('#status-line'),
  tabContent: document.querySelector('#tab-content'),
  devViewContainer: document.querySelector('#devview-container'),
  tabButtons: Array.from(document.querySelectorAll('[data-tab]'))
};

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asRecord(value) {
  return isRecord(value) ? value : {};
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatNumber(value) {
  return new Intl.NumberFormat().format(Number.isFinite(value) ? value : 0);
}

function formatPercent(value, fractionDigits = 0) {
  if (!Number.isFinite(value)) {
    return 'n/a';
  }

  return `${(value * 100).toFixed(fractionDigits)}%`;
}

function formatTimestamp(value) {
  if (typeof value !== 'string' || value.length === 0) {
    return 'n/a';
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(date);
}

function shortenText(value, maxLength = 120) {
  const text = String(value ?? '').trim();
  if (text.length <= maxLength) {
    return text;
  }

  return `${text.slice(0, Math.max(0, maxLength - 1))}...`;
}

function emptyState(title, body) {
  return `
    <article class="empty-state">
      <h2>${escapeHtml(title)}</h2>
      <p>${escapeHtml(body)}</p>
    </article>
  `;
}

function setStatus(message, tone = 'neutral') {
  elements.statusLine.textContent = message;
  elements.statusLine.classList.toggle('is-error', tone === 'error');
}

async function parseJsonResponse(response) {
  const text = await response.text();
  if (text.length === 0) {
    return null;
  }

  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function fetchJson(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      accept: 'application/json',
      ...(isRecord(options.headers) ? options.headers : {})
    }
  });
  const body = await parseJsonResponse(response);

  if (!response.ok) {
    const record = asRecord(body);
    const message = typeof record.error === 'string' ? record.error : `${response.status} ${response.statusText}`;
    throw new Error(message);
  }

  return body;
}

async function postJson(path, payload) {
  return fetchJson(path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json; charset=utf-8'
    },
    body: JSON.stringify(payload ?? {})
  });
}

function setActiveTab(tabId) {
  state.activeTab = tabId;
  for (const button of elements.tabButtons) {
    button.classList.toggle('is-active', button.dataset.tab === tabId);
  }
}

async function loadTabModule(tabId) {
  if (state.moduleCache.has(tabId)) {
    return state.moduleCache.get(tabId);
  }

  const loader = tabModules[tabId];
  if (!loader) {
    throw new Error(`Unknown tab: ${tabId}`);
  }

  const module = await loader();
  state.moduleCache.set(tabId, module);
  return module;
}

async function renderTab(tabId, forceRefresh = false) {
  const generation = ++state.renderGeneration;
  setActiveTab(tabId);
  elements.devViewContainer.classList.add('is-hidden');
  elements.tabContent.classList.remove('is-hidden');

  if (!forceRefresh) {
    setStatus(`Loading ${tabId}...`);
  }

  try {
    const module = await loadTabModule(tabId);
    if (generation !== state.renderGeneration) {
      return;
    }

    if (typeof module.render !== 'function') {
      throw new Error(`Tab module ${tabId} does not export render(container, shell).`);
    }

    await module.render(elements.tabContent, shellApi);
    if (generation !== state.renderGeneration) {
      return;
    }

    setStatus(`Showing ${tabId}.`);
  } catch (error) {
    if (generation !== state.renderGeneration) {
      return;
    }

    elements.tabContent.innerHTML = emptyState(
      'Dashboard section unavailable',
      error instanceof Error ? error.message : 'Unable to load this dashboard section.'
    );
    setStatus(
      error instanceof Error ? error.message : `Unable to load ${tabId}.`,
      'error'
    );
  }
}

async function toggleDevView() {
  state.devViewEnabled = !state.devViewEnabled;
  elements.devViewButton.setAttribute('aria-pressed', state.devViewEnabled ? 'true' : 'false');
  elements.devViewButton.textContent = state.devViewEnabled ? 'Question View' : 'Dev View';

  if (!state.devViewEnabled) {
    elements.devViewContainer.classList.add('is-hidden');
    elements.tabContent.classList.remove('is-hidden');
    await renderTab(state.activeTab, true);
    return;
  }

  elements.tabContent.classList.add('is-hidden');
  elements.devViewContainer.classList.remove('is-hidden');
  setStatus('Loading developer view...');

  try {
    if (state.devViewModule === null) {
      state.devViewModule = await import('./app-devview.js');
    }

    if (typeof state.devViewModule.render !== 'function') {
      throw new Error('Developer view module does not export render(container, shell).');
    }

    await state.devViewModule.render(elements.devViewContainer, shellApi);
    setStatus('Showing developer view.');
  } catch (error) {
    elements.devViewContainer.innerHTML = emptyState(
      'Developer view unavailable',
      error instanceof Error ? error.message : 'Unable to load the developer view.'
    );
    setStatus(
      error instanceof Error ? error.message : 'Unable to load developer view.',
      'error'
    );
  }
}

for (const button of elements.tabButtons) {
  button.addEventListener('click', () => {
    const tabId = button.dataset.tab;
    if (typeof tabId !== 'string' || tabId.length === 0) {
      return;
    }

    if (state.devViewEnabled) {
      void toggleDevView().then(() => renderTab(tabId));
      return;
    }

    void renderTab(tabId);
  });
}

elements.refreshButton?.addEventListener('click', () => {
  if (state.devViewEnabled) {
    void toggleDevView().then(() => toggleDevView());
    return;
  }

  void renderTab(state.activeTab, true);
});

elements.devViewButton?.addEventListener('click', () => {
  void toggleDevView();
});

const shellApi = Object.freeze({
  asRecord,
  emptyState,
  escapeHtml,
  fetchJson,
  formatNumber,
  formatPercent,
  formatTimestamp,
  postJson,
  setStatus,
  shortenText
});

window.UnifiedContextDashboard = shellApi;

void renderTab(state.activeTab);
