const state = {
  bootstrap: null,
  page: 'import',
  importFilters: {
    viewId: 'view_all',
    status: '',
    workbenchImportStatus: '未导入',
    workbenchProcessStatus: '',
    keyword: ''
  },
  importRecords: [],
  selectedImportIds: new Set(),
  currentBatchId: null,
  batchFilters: {
    processStatus: '',
    qcStatus: '',
    onlyRejected: false,
    onlyFailed: false
  },
  batchData: null,
  selectedAssetIds: new Set(),
  selectedProcessTemplateId: '',
  selectedQcTemplateId: '',
  generationForm: {
    provider: 'jimeng',
    title: '',
    prompt: '',
    size: '1024x1024',
    count: 1
  },
  drawer: {
    open: false,
    assetDetail: null,
    selectedVersionId: '',
    tab: 'processing'
  },
  openaiModelOptions: [],
  generationModelOptions: {
    jimeng: [],
    flux: []
  },
  modal: null,
  toasts: []
};

const GENERATION_PROVIDER_META = {
  jimeng: {
    key: 'jimeng',
    label: '即梦 / Seedream'
  },
  flux: {
    key: 'flux',
    label: 'Flux'
  }
};

const MODEL_LABEL_HINTS = {
  'doubao-seedream-4-5-251128': 'Seedream 4.5（通用推荐）',
  '/v1/flux-2-pro': 'Flux 2 Pro（均衡推荐）',
  '/v1/flux-2.1-pro': 'Flux 2.1 Pro（质量增强）',
  '/v1/flux-2-pro-1.1': 'Flux 2 Pro 1.1（稳定版）',
  '/v1/flux-2-pro-1.1-ultra': 'Flux 2 Pro Ultra（高质量）',
  '/v1/flux-kontext-pro': 'Flux Kontext Pro（偏理解型）',
  '/v1/flux-kontext-max': 'Flux Kontext Max（理解能力更强）'
};

const FLUX_SAFETY_LEVEL_OPTIONS = [
  { value: 0, label: '0 - 最严格' },
  { value: 1, label: '1 - 严格' },
  { value: 2, label: '2 - 标准（推荐）' },
  { value: 3, label: '3 - 宽松' },
  { value: 4, label: '4 - 偏宽松' },
  { value: 5, label: '5 - 很宽松' },
  { value: 6, label: '6 - 最宽松' }
];

function findOptionLabel(options, value) {
  const safe = String(value || '').trim();
  const hit = options.find((item) => String(item.value || '').trim() === safe);
  return hit ? hit.label : safe;
}

function prettyModelLabel(modelId) {
  const id = String(modelId || '').trim();
  if (!id) return '';
  return MODEL_LABEL_HINTS[id] || id;
}

function normalizeGenerationModelOptions(list, providerKey = '') {
  const source = Array.isArray(list) ? list : [];
  const next = [];
  const seen = new Set();
  source.forEach((item) => {
    if (!item) return;
    const value = String((typeof item === 'string' ? item : item.value) || '').trim();
    if (!value || seen.has(value)) return;
    seen.add(value);
    const rawLabel = typeof item === 'object' ? String(item.label || '').trim() : '';
    const label = rawLabel || prettyModelLabel(value);
    next.push({ value, label });
  });
  if (!next.length) {
    if (providerKey === 'jimeng') {
      next.push({ value: 'doubao-seedream-4-5-251128', label: prettyModelLabel('doubao-seedream-4-5-251128') });
    } else if (providerKey === 'flux') {
      next.push({ value: '/v1/flux-2-pro', label: prettyModelLabel('/v1/flux-2-pro') });
    }
  }
  return next;
}

function getGenerationModelOptions(providerKey, currentValue = '') {
  const key = String(providerKey || '').trim();
  const dynamic = normalizeGenerationModelOptions(state.generationModelOptions?.[key] || [], key);
  const current = String(currentValue || '').trim();
  if (!current) return dynamic;
  if (dynamic.find((item) => item.value === current)) return dynamic;
  return [{ value: current, label: prettyModelLabel(current) }, ...dynamic];
}

function formatProviderModelLabel(provider) {
  if (!provider) return '';
  const model = String(provider.model || '').trim();
  if (!model) return '';
  return findOptionLabel(getGenerationModelOptions(provider.key, model), model);
}

const dom = {
  sidebar: document.getElementById('sidebar'),
  main: document.getElementById('main'),
  overlay: document.getElementById('overlay-root')
};

function escapeHtml(input) {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function formatTime(iso) {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(
    d.getHours()
  ).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function request(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error((data.error && data.error.message) || `请求失败 (${res.status})`);
  }
  return data.data;
}

const api = {
  get: (path) => request(path),
  post: (path, body) => request(path, { method: 'POST', body: JSON.stringify(body || {}) })
};

function showToast(message, type = 'info') {
  const id = `${Date.now()}_${Math.random().toString(16).slice(2)}`;
  state.toasts.push({ id, message, type });
  renderOverlay();
  setTimeout(() => {
    state.toasts = state.toasts.filter((item) => item.id !== id);
    renderOverlay();
  }, 2600);
}

function badge(type, value) {
  const safe = escapeHtml(value || '-');
  return `<span class="badge ${type}-${safe}">${safe}</span>`;
}

function parseHash() {
  const params = new URLSearchParams((location.hash || '').replace('#', ''));
  return {
    page: params.get('page') || 'import',
    batchId: params.get('batchId') || '',
    assetId: params.get('assetId') || ''
  };
}

function pushHash(next) {
  const params = new URLSearchParams();
  if (next.page) params.set('page', next.page);
  if (next.batchId) params.set('batchId', next.batchId);
  if (next.assetId) params.set('assetId', next.assetId);
  location.hash = params.toString();
}

function navigate(page, extra = {}) {
  pushHash({ page, ...extra });
}

function getTemplateById(templateId) {
  const templates = state.bootstrap?.processingTemplates || [];
  return templates.find((item) => item.id === templateId) || null;
}

function getQcTemplateById(templateId) {
  const templates = state.bootstrap?.qcTemplates || [];
  return templates.find((item) => item.id === templateId) || null;
}

function getQcGateReason() {
  const qcTemplate = getQcTemplateById(state.selectedQcTemplateId);
  if (!qcTemplate || !qcTemplate.complete) {
    return '请选择已填写规则的质检模板';
  }
  if (!state.bootstrap?.configStatus?.openai?.configured) {
    return 'OpenAI 未配置，请联系管理员';
  }
  return '';
}

function getGenerationProviders() {
  const list = Array.isArray(state.bootstrap?.generation?.providers) ? state.bootstrap.generation.providers : [];
  if (list.length) return list;
  return Object.values(GENERATION_PROVIDER_META).map((item) => ({
    key: item.key,
    label: item.label,
    enabled: false,
    configured: false,
    baseUrl: ''
  }));
}

function getGenerationProviderFallback() {
  const providers = getGenerationProviders();
  const configured = providers.find((item) => item.configured && item.enabled);
  if (configured) return configured.key;
  const defaultKey = state.bootstrap?.generation?.defaultProvider || providers[0]?.key || 'jimeng';
  return providers.find((item) => item.key === defaultKey) ? defaultKey : providers[0]?.key || 'jimeng';
}

function getFeishuViewName(viewId) {
  const safeId = String(viewId || '').trim();
  const views = Array.isArray(state.bootstrap?.feishuViews) ? state.bootstrap.feishuViews : [];
  const matched = views.find((view) => String(view.id || '').trim() === safeId);
  if (matched && matched.name) return matched.name;
  if (!safeId || safeId === 'view_all') return '全部素材';
  return safeId;
}

function getFeishuSourceLabel() {
  const configured = Boolean(state.bootstrap?.configStatus?.feishu?.configured);
  if (!configured) return '未连接飞书数据源';
  const baseName = String(state.bootstrap?.configStatus?.feishu?.baseName || '').trim() || '飞书素材库';
  const tableName = String(state.bootstrap?.configStatus?.feishu?.tableName || '').trim() || '素材表';
  return `${baseName} / ${tableName}`;
}

function getLiblibPaths() {
  const current = state.bootstrap?.config?.liblib || {};
  return {
    workflowListPath: current.workflowListPath || '/workflow/list',
    workflowExecutePath: current.workflowExecutePath || '/workflow/execute'
  };
}

async function loadOpenAIModelOptions() {
  const models = await api.get('/api/admin/openai/models');
  state.openaiModelOptions = Array.isArray(models) ? models : [];
  return state.openaiModelOptions;
}

async function loadGenerationModelOptions(providerKey, draftProviderConfig = null) {
  const provider = String(providerKey || '').trim();
  if (!provider) {
    throw new Error('请先选择模型');
  }

  const payload = { provider };
  if (draftProviderConfig && typeof draftProviderConfig === 'object') {
    payload.generation = {
      defaultProvider: provider,
      providers: {
        [provider]: draftProviderConfig
      }
    };
  }

  const result = await api.post('/api/admin/generation/models', payload);
  const normalized = normalizeGenerationModelOptions(result, provider);
  state.generationModelOptions[provider] = normalized;
  return normalized;
}

async function refreshBootstrap() {
  state.bootstrap = await api.get('/api/bootstrap');
  const enabledWorkflows = (state.bootstrap.processingTemplates || []).filter((item) => item.enabled);
  if (!enabledWorkflows.find((item) => item.id === state.selectedProcessTemplateId)) {
    state.selectedProcessTemplateId = enabledWorkflows[0] ? enabledWorkflows[0].id : '';
  }
  if (!state.selectedQcTemplateId) {
    const firstQc = (state.bootstrap.qcTemplates || []).find((item) => item.enabled);
    state.selectedQcTemplateId = firstQc ? firstQc.id : '';
  }

  const providers = getGenerationProviders();
  const fallbackProvider = getGenerationProviderFallback();
  if (!providers.find((item) => item.key === state.generationForm.provider)) {
    state.generationForm.provider = fallbackProvider;
  }
}

async function loadImportRecords() {
  const query = new URLSearchParams();
  Object.entries(state.importFilters).forEach(([key, value]) => {
    if (value) query.set(key, String(value));
  });
  state.importRecords = await api.get(`/api/feishu/records?${query.toString()}`);

  const nextSelected = new Set();
  for (const id of state.selectedImportIds) {
    if (state.importRecords.find((item) => item.id === id)) nextSelected.add(id);
  }
  state.selectedImportIds = nextSelected;
}

async function ensureBatchSelected(preferredBatchId = '') {
  if (preferredBatchId) {
    state.currentBatchId = preferredBatchId;
    return;
  }
  if (state.currentBatchId) return;

  const batches = state.bootstrap?.batches || [];
  if (batches.length > 0) {
    state.currentBatchId = state.bootstrap?.uiSettings?.selectedBatchId || batches[0].id;
  }
}

async function loadBatchData() {
  await ensureBatchSelected();
  if (!state.currentBatchId) {
    state.batchData = null;
    return;
  }

  const query = new URLSearchParams();
  if (state.batchFilters.processStatus) query.set('processStatus', state.batchFilters.processStatus);
  if (state.batchFilters.qcStatus) query.set('qcStatus', state.batchFilters.qcStatus);
  if (state.batchFilters.onlyRejected) query.set('onlyRejected', '1');
  if (state.batchFilters.onlyFailed) query.set('onlyFailed', '1');

  state.batchData = await api.get(`/api/batches/${state.currentBatchId}?${query.toString()}`);

  const alive = new Set();
  for (const item of state.batchData.assets) {
    if (state.selectedAssetIds.has(item.id)) {
      alive.add(item.id);
    }
  }
  state.selectedAssetIds = alive;
}

async function openDrawer(assetId) {
  const detail = await api.get(`/api/assets/${assetId}`);
  state.drawer.open = true;
  state.drawer.assetDetail = detail;
  state.drawer.selectedVersionId = detail.asset.currentVersionId;
  state.drawer.tab = 'processing';
  renderOverlay();
}

function closeDrawer() {
  state.drawer.open = false;
  state.drawer.assetDetail = null;
  state.drawer.selectedVersionId = '';
  state.drawer.tab = 'processing';
  renderOverlay();
}

function summarizeConfigStatus() {
  if (!state.bootstrap) return '';
  const generationReady = (state.bootstrap.configStatus.generation?.providers || []).some((item) => item.configured);
  const statuses = [
    { label: '飞书', ok: state.bootstrap.configStatus.feishu.configured },
    { label: '工作流', ok: state.bootstrap.configStatus.liblib.configured },
    { label: '质检', ok: state.bootstrap.configStatus.openai.configured },
    { label: '生图', ok: generationReady }
  ];
  return statuses
    .map(
      (item) => `
      <div class="config-pill ${item.ok ? 'ok' : 'bad'}">
        <span class="dot"></span>
        <span>${item.label}</span>
        <strong>${item.ok ? '已就绪' : '未连接'}</strong>
      </div>
    `
    )
    .join('');
}

function renderSidebar() {
  const boot = state.bootstrap;
  const feishuMeta = boot ? getFeishuSourceLabel() : '-';
  const feishuViewName = boot ? getFeishuViewName(boot?.configStatus?.feishu?.viewId) : '-';
  const batchCount = boot?.batches?.length || 0;
  const importCount = (state.importRecords || []).length;
  const selectedCount = state.page === 'import' ? state.selectedImportIds.size : state.page === 'batch' ? state.selectedAssetIds.size : 0;
  const currentDate = new Date().toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' });

  dom.sidebar.innerHTML = `
    <div class="side-topline">${escapeHtml(currentDate)}</div>

    <div class="brand">
      <div class="brand-mark">FP</div>
      <div>
        <h1>FramePilot</h1>
        <p>飞书导入 · AI 生图 · 处理质检</p>
      </div>
    </div>

    <div class="nav">
      <button data-action="nav" data-page="import" class="${state.page === 'import' ? 'active' : ''}">
        <span class="nav-step">01</span>
        <span class="nav-body">
          <strong>导入中心</strong>
          <small>同步飞书并选择素材</small>
        </span>
      </button>
      <button data-action="nav" data-page="generate" class="${state.page === 'generate' ? 'active' : ''}">
        <span class="nav-step">02</span>
        <span class="nav-body">
          <strong>AI 生图</strong>
          <small>即梦 / Flux</small>
        </span>
      </button>
      <button data-action="nav" data-page="batch" class="${state.page === 'batch' ? 'active' : ''}">
        <span class="nav-step">03</span>
        <span class="nav-body">
          <strong>批次工作台</strong>
          <small>处理、质检、回写</small>
        </span>
      </button>
      <button data-action="nav" data-page="admin" class="${state.page === 'admin' ? 'active' : ''}">
        <span class="nav-step">04</span>
        <span class="nav-body">
          <strong>系统配置</strong>
          <small>连接与模板管理</small>
        </span>
      </button>
    </div>

    <div class="side-section">
      <h3>当前数据源</h3>
      <p class="mono">${feishuMeta}</p>
      <p>筛选视图：${escapeHtml(feishuViewName)}</p>
    </div>

    <div class="side-section">
      <h3>连接状态</h3>
      ${summarizeConfigStatus()}
    </div>

    <div class="side-stats">
      <div>
        <span>批次数</span>
        <strong>${batchCount}</strong>
      </div>
      <div>
        <span>当前列表</span>
        <strong>${importCount}</strong>
      </div>
      <div>
        <span>已选项</span>
        <strong>${selectedCount}</strong>
      </div>
    </div>
  `;
}

function renderImportPage() {
  const views = state.bootstrap?.feishuViews || [];
  const selectedCount = state.selectedImportIds.size;
  const totalCount = state.importRecords.length;
  const readyCount = state.importRecords.filter((item) => item.workbenchImportStatus !== '已导入').length;
  const importedCount = state.importRecords.filter((item) => item.workbenchImportStatus === '已导入').length;
  const failedCount = state.importRecords.filter((item) => item.workbenchImportStatus === '导入失败').length;
  const feishuReady = Boolean(state.bootstrap?.configStatus?.feishu?.configured);
  const viewName = getFeishuViewName(state.importFilters.viewId || state.bootstrap?.configStatus?.feishu?.viewId);
  const sourceName = getFeishuSourceLabel();
  const showGuide = !feishuReady || totalCount === 0;

  return `
    <section class="page page-import">
      <div class="hero">
        <div class="hero-main">
          <p class="hero-kicker">飞书同步</p>
          <h2>飞书导入中心</h2>
          <div class="meta">当前数据源：${escapeHtml(sourceName)} · 视图：${escapeHtml(viewName)}</div>
        </div>
        <div class="hero-metrics">
          <div><span>总记录</span><strong>${totalCount}</strong></div>
          <div><span>待导入</span><strong>${readyCount}</strong></div>
          <div><span>已导入</span><strong>${importedCount}</strong></div>
          <div><span>导入失败</span><strong>${failedCount}</strong></div>
        </div>
      </div>

      ${
        showGuide
          ? `
          <div class="card setup-guide">
            <h3>首次使用指引</h3>
            <ol>
              <li>先在「系统配置」完成飞书、Liblib、OpenAI 连接。</li>
              <li>在「导入中心」同步飞书素材，或到「AI 生图」直接生成素材。</li>
              <li>进入批次工作台执行处理、质检、回写。</li>
            </ol>
            <div class="inline">
              ${!feishuReady ? '<button class="btn-primary" data-action="nav" data-page="admin">去系统配置</button>' : ''}
              ${
                feishuReady
                  ? '<button class="btn-secondary" data-action="import-sync">同步飞书</button>'
                  : '<button class="btn-ghost" data-action="import-sync" disabled>同步飞书</button>'
              }
            </div>
          </div>
        `
          : ''
      }

      <div class="import-layout">
        <div class="card filters filter-panel">
          <div class="panel-title">
            <h3>筛选</h3>
            <div class="inline">
              <button class="btn-secondary" data-action="import-sync">同步飞书</button>
              <button class="btn-ghost" data-action="import-refresh">刷新</button>
            </div>
          </div>

          <label class="field">
            <span>筛选视图</span>
            <select data-action="import-filter" data-key="viewId" class="glass-input">
              ${views
                .map(
                  (view) =>
                    `<option value="${escapeHtml(view.id)}" ${state.importFilters.viewId === view.id ? 'selected' : ''}>${escapeHtml(
                      view.name
                    )}</option>`
                )
                .join('')}
            </select>
          </label>

          <label class="field">
            <span>飞书状态</span>
            <select data-action="import-filter" data-key="status" class="glass-input">
              <option value="">全部</option>
              ${['待生成', '已生成', '待处理', '处理中', '已处理', '待质检', '已质检', '打回']
                .map((status) => `<option value="${status}" ${state.importFilters.status === status ? 'selected' : ''}>${status}</option>`)
                .join('')}
            </select>
          </label>

          <label class="field">
            <span>导入状态</span>
            <select data-action="import-filter" data-key="workbenchImportStatus" class="glass-input">
              <option value="">全部</option>
              ${['未导入', '已导入', '导入失败']
                .map(
                  (status) =>
                    `<option value="${status}" ${state.importFilters.workbenchImportStatus === status ? 'selected' : ''}>${status}</option>`
                )
                .join('')}
            </select>
          </label>

          <label class="field">
            <span>关键词检索</span>
            <input class="glass-input" data-action="import-filter-input" data-key="keyword" value="${escapeHtml(
              state.importFilters.keyword
            )}" placeholder="按需求/备注/Prompt 搜索" />
          </label>
        </div>

        <div class="card table-wrap record-stage">
          <div class="records-toolbar">
            <label class="inline select-all">
              <input type="checkbox" data-action="import-select-all" ${
                selectedCount > 0 && selectedCount === state.importRecords.length ? 'checked' : ''
              } />
              全选
            </label>
            <div class="tip">共 ${totalCount} 条 · 当前已选 ${selectedCount} 条</div>
          </div>

          <div class="record-list">
            ${
              state.importRecords.length === 0
                ? '<div class="empty-state"><h4>暂无可导入记录</h4><p>请先点击左侧“同步飞书”，拉取真实记录。</p></div>'
                : state.importRecords
                    .map((item) => {
                      const thumb = item.attachments?.[0]?.thumbUrl || item.attachments?.[0]?.url || '';
                      const selected = state.selectedImportIds.has(item.id);
                      return `
                        <article class="record-card ${selected ? 'selected' : ''}">
                          <div class="record-check">
                            <input type="checkbox" data-action="import-select-row" data-id="${item.id}" ${selected ? 'checked' : ''} />
                          </div>
                          ${
                            thumb
                              ? `<img class="record-thumb" src="${escapeHtml(thumb)}" alt="thumb" />`
                              : '<div class="record-thumb empty-thumb">无预览</div>'
                          }
                          <div class="record-body">
                            <h4>${escapeHtml(item.notes || item.title || '-')}</h4>
                            <p>${escapeHtml(item.prompt || '无 Prompt')}</p>
                            <div class="record-meta">
                              <span>附件 ${item.attachments?.length || 0}</span>
                              <span>${formatTime(item.updatedAt)}</span>
                            </div>
                          </div>
                          <div class="record-state">
                            ${badge('process', item.status)}
                            ${badge('process', item.workbenchImportStatus)}
                          </div>
                        </article>
                      `;
                    })
                    .join('')
            }
          </div>

          ${
            `<div class="bottom-action modern">
               <div>
                 <strong>已选择 ${selectedCount} 条记录</strong>
                 <p>将创建批次并生成 V1 初始版本。</p>
               </div>
               <button class="btn-primary" data-action="import-start" ${selectedCount ? '' : 'disabled'}>导入所选</button>
             </div>`
          }
        </div>
      </div>
    </section>
  `;
}

function renderGeneratePage() {
  const generation = state.bootstrap?.generation || {};
  const providers = getGenerationProviders();
  const provider = providers.find((item) => item.key === state.generationForm.provider) || providers[0] || null;
  const providerModelLabel = formatProviderModelLabel(provider);
  const providerReady = Boolean(provider && provider.enabled && provider.configured);
  const modelBatches = (state.bootstrap?.batches || []).filter((item) => item.source === 'model').slice(0, 8);

  return `
    <section class="page page-generate">
      <div class="hero">
        <div class="hero-main">
          <p class="hero-kicker">AI 生图</p>
          <h2>AI 生图中心</h2>
          <div class="meta">可直接调用 即梦与 Flux，生成后自动进入批次与版本链。</div>
        </div>
        <div class="hero-actions">
          <button class="btn-secondary" data-action="admin-open-config" data-kind="generation">配置生图连接</button>
          <button class="btn-primary" data-action="generate-start" ${providerReady ? '' : 'disabled'}>立即生图</button>
        </div>
      </div>

      <div class="generate-layout">
        <div class="card generation-form-card">
          <div class="split">
            <h3>新建生图任务</h3>
            <span class="tip">生成后自动创建 AI 批次</span>
          </div>

          <div class="form-grid">
            <label>模型
              <select class="glass-input" data-action="generate-provider">
                ${providers
                  .map(
                    (item) =>
                      `<option value="${escapeHtml(item.key)}" ${item.key === state.generationForm.provider ? 'selected' : ''}>${escapeHtml(
                        item.label
                      )}${item.configured ? '' : '（未连接）'}</option>`
                  )
                  .join('')}
              </select>
            </label>
            <label>标题（可选）
              <input class="text-input glass-input" data-action="generate-input" data-key="title" value="${escapeHtml(
                state.generationForm.title
              )}" placeholder="例如：海报主视觉 A 方案" />
            </label>
          </div>

          <label class="qc-rules-label">Prompt（必填）
            <textarea class="text-area glass-input" data-action="generate-input" data-key="prompt" placeholder="描述你想生成的画面">${escapeHtml(
              state.generationForm.prompt
            )}</textarea>
          </label>

          <div class="form-grid">
            <label>尺寸
              <select class="glass-input" data-action="generate-size">
                ${(generation.sizeOptions || ['1024x1024'])
                  .map(
                    (size) =>
                      `<option value="${escapeHtml(size)}" ${size === state.generationForm.size ? 'selected' : ''}>${escapeHtml(size)}</option>`
                  )
                  .join('')}
              </select>
            </label>
            <label>数量
              <select class="glass-input" data-action="generate-count">
                ${[1, 2, 3, 4]
                  .map(
                    (count) =>
                      `<option value="${count}" ${Number(state.generationForm.count) === count ? 'selected' : ''}>${count} 张</option>`
                  )
                  .join('')}
              </select>
            </label>
          </div>

          <div class="inline process-submit-row">
            <button class="btn-secondary" data-action="admin-open-config" data-kind="generation">管理连接</button>
            <button class="btn-primary" data-action="generate-start" ${providerReady ? '' : 'disabled'}>开始生图</button>
          </div>
          ${
            providerReady
              ? `<p class="tip">当前通道：${escapeHtml(provider.label)}${providerModelLabel ? ` · ${escapeHtml(providerModelLabel)}` : ''}</p>`
              : '<p class="tip danger-tip">当前模型未连接，请先在系统配置填写 API 信息。</p>'
          }
        </div>

        <div class="card generation-side-card">
          <h3>连接状态</h3>
          <div class="provider-grid">
            ${providers
              .map(
                (item) => `
                <button class="provider-item ${item.key === state.generationForm.provider ? 'active' : ''}" data-action="generate-provider-quick" data-provider="${
                  item.key
                }">
                  <strong>${escapeHtml(item.label)}</strong>
                  <span class="${item.configured ? 'template-ok' : 'template-bad'}">${item.configured ? '已连接' : '未连接'}</span>
                  <small>${item.enabled ? '可用' : '未启用'}</small>
                </button>
              `
              )
              .join('')}
          </div>

          <h3>最近 AI 批次</h3>
          ${
            modelBatches.length
              ? `<div class="generation-batch-list">
                ${modelBatches
                  .map(
                    (batch) => `
                    <button class="generation-batch-item" data-action="generate-open-batch" data-id="${batch.id}">
                      <strong>${escapeHtml(batch.name)}</strong>
                      <small>${escapeHtml(batch.summary.total)} 张 · ${escapeHtml(formatTime(batch.updatedAt))}</small>
                    </button>
                  `
                  )
                  .join('')}
              </div>`
              : '<div class="empty-state"><h4>还没有 AI 生图批次</h4><p>填写 Prompt 后点击“开始生图”。</p></div>'
          }
        </div>
      </div>
    </section>
  `;
}

function renderBatchPage() {
  const batches = state.bootstrap?.batches || [];

  if (!state.currentBatchId || !state.batchData) {
    return `
      <section class="page">
        <div class="page-title">
          <h2>批次详情</h2>
        </div>
        <div class="card" style="padding:20px;">
          <p>当前没有可用批次。请先导入素材。</p>
          <button class="btn-primary" data-action="nav" data-page="import">去导入</button>
        </div>
      </section>
    `;
  }

  const current = state.batchData.batch;
  const selectedCount = state.selectedAssetIds.size;
  const gateReason = getQcGateReason();
  const assets = state.batchData.assets || [];
  const enabledWorkflows = (state.batchData.processingTemplates || []).filter((item) => item.enabled);
  const workflowReady = enabledWorkflows.length > 0;

  return `
    <section class="page page-batch">
      <div class="hero">
        <div class="hero-main">
          <p class="hero-kicker">批次工作台</p>
          <h2>${escapeHtml(current.name)}</h2>
          <div class="meta">版本管理、批量处理、质检与回写统一完成。</div>
        </div>
        <div class="hero-actions">
          <div class="hero-metrics compact">
            <div><span>素材</span><strong>${current.summary.total}</strong></div>
            <div><span>完成</span><strong>${current.summary.completed}</strong></div>
            <div><span>失败</span><strong>${current.summary.failed}</strong></div>
            <div><span>打回</span><strong>${current.summary.rejected}</strong></div>
          </div>
          <button class="btn-secondary" data-action="nav" data-page="import">返回导入</button>
          <button class="btn-primary" data-action="batch-writeback">回写飞书</button>
        </div>
      </div>

      <div class="batch-layout modern">
        <div class="card filters filter-panel">
          <label class="field">
            <span>批次选择</span>
            <select data-action="batch-switch" class="glass-input">
              ${batches
                .map(
                  (batch) =>
                    `<option value="${batch.id}" ${batch.id === state.currentBatchId ? 'selected' : ''}>${escapeHtml(
                      batch.name
                    )} (${batch.summary.total})</option>`
                )
                .join('')}
            </select>
          </label>

          <label class="field">
            <span>处理状态</span>
            <select data-action="batch-filter" data-key="processStatus" class="glass-input">
              <option value="">全部</option>
              ${['未处理', '排队中', '执行中', '审核中', '已完成', '失败']
                .map(
                  (status) => `<option value="${status}" ${state.batchFilters.processStatus === status ? 'selected' : ''}>${status}</option>`
                )
                .join('')}
            </select>
          </label>

          <label class="field">
            <span>质检结论</span>
            <select data-action="batch-filter" data-key="qcStatus" class="glass-input">
              <option value="">全部</option>
              ${['未质检', '质检中', '通过', '打回', '质检失败']
                .map((status) => `<option value="${status}" ${state.batchFilters.qcStatus === status ? 'selected' : ''}>${status}</option>`)
                .join('')}
            </select>
          </label>

          <label class="inline toggle-row"><input type="checkbox" data-action="batch-toggle" data-key="onlyRejected" ${
            state.batchFilters.onlyRejected ? 'checked' : ''
          } />仅看打回</label>

          <label class="inline toggle-row"><input type="checkbox" data-action="batch-toggle" data-key="onlyFailed" ${
            state.batchFilters.onlyFailed ? 'checked' : ''
          } />仅看失败</label>
        </div>

        <div class="batch-main">
          <div class="card batch-top elevated">
            <div class="split">
              <div>
                <strong>批次摘要</strong>
                <p class="tip">总数 ${current.summary.total} / 已完成 ${current.summary.completed} / 失败 ${current.summary.failed} / 打回 ${current.summary.rejected}</p>
              </div>
              <button class="btn-secondary" data-action="batch-refresh">刷新</button>
            </div>
          </div>

          <div class="batch-bar modern">
            <div class="batch-selected">
              <strong>已选 ${selectedCount} 项</strong>
              <p>先选工作流处理，再执行质检与回写</p>
            </div>
            <select data-action="batch-select-process-template" class="glass-input">
              ${
                workflowReady
                  ? enabledWorkflows
                      .map(
                        (tpl) =>
                          `<option value="${tpl.id}" ${state.selectedProcessTemplateId === tpl.id ? 'selected' : ''}>${escapeHtml(
                            tpl.type
                          )} / ${escapeHtml(tpl.name)}</option>`
                      )
                      .join('')
                  : '<option value="">请先在系统配置中拉取 Liblib 工作流</option>'
              }
            </select>
            <button class="btn-primary" data-action="batch-start-process" ${selectedCount && workflowReady ? '' : 'disabled'}>开始处理</button>

            <select data-action="batch-select-qc-template" class="glass-input">
              ${(state.batchData.qcTemplates || [])
                .filter((item) => item.enabled)
                .map(
                  (tpl) =>
                    `<option value="${tpl.id}" ${state.selectedQcTemplateId === tpl.id ? 'selected' : ''}>${escapeHtml(
                      tpl.name
                    )}${tpl.complete ? '' : '（不可用）'}</option>`
                )
                .join('')}
            </select>
            <button class="btn-primary" data-action="batch-start-qc" ${selectedCount && !gateReason ? '' : 'disabled'} title="${escapeHtml(
    gateReason
  )}">开始质检</button>

            <button class="btn-secondary" data-action="batch-writeback" ${selectedCount ? '' : 'disabled'}>回写飞书</button>
            ${gateReason ? `<span class="tip danger-tip">${escapeHtml(gateReason)}</span>` : ''}
            ${workflowReady ? '' : '<span class="tip danger-tip">未检测到可用工作流，请先到系统配置同步 Liblib 工作流。</span>'}
          </div>

          <div class="asset-grid">
            ${
              assets.length === 0
                ? '<div class="empty-state"><h4>当前筛选下没有素材</h4><p>调整状态筛选，或回到导入页新增批次。</p></div>'
                : assets
              .map((asset) => {
                const selected = state.selectedAssetIds.has(asset.id);
                const preview = asset.currentVersion?.url || asset.resultUrl || '';
                return `
                  <div class="asset-card ${selected ? 'selected' : ''}" data-action="asset-open" data-id="${asset.id}">
                    <div class="asset-head">
                      <h3 class="asset-title">${escapeHtml(asset.title)}</h3>
                      <input type="checkbox" data-action="asset-select" data-id="${asset.id}" ${selected ? 'checked' : ''} />
                    </div>

                    ${
                      preview
                        ? `<img class="asset-preview" src="${escapeHtml(preview)}" alt="asset" />`
                        : '<div class="asset-preview empty-thumb">无预览</div>'
                    }

                    <div class="inline">
                      ${badge('process', asset.processStatus)}
                      ${badge('qc', asset.qcStatus)}
                    </div>
                    <div class="tip">版本号：${escapeHtml(asset.versionLabel || 'V1')} · 更新时间 ${formatTime(asset.updatedAt)}</div>

                    <div class="asset-actions">
                      <button class="btn-secondary" data-action="asset-quick-process" data-id="${asset.id}">处理</button>
                      <button class="btn-secondary" data-action="asset-quick-qc" data-id="${asset.id}">质检</button>
                    </div>
                  </div>
                `;
              })
              .join('')
            }
          </div>
        </div>
      </div>
    </section>
  `;
}

function renderAdminPage() {
  const cfg = state.bootstrap?.config || {};
  const status = state.bootstrap?.configStatus || {};
  const connectorCard = (kind, title, desc, ok, extra) => `
    <button class="admin-option" data-action="admin-open-config" data-kind="${kind}">
      <div class="admin-option-head">
        <h4>${title}</h4>
        <span class="${ok ? 'template-ok' : 'template-bad'}">${ok ? '已配置' : '未配置'}</span>
      </div>
      <p>${desc}</p>
      <div class="admin-option-foot">
        <span>${extra}</span>
        <strong>点击配置</strong>
      </div>
    </button>
  `;

  return `
    <section class="page page-admin">
      <div class="hero">
        <div class="hero-main">
          <p class="hero-kicker">系统设置</p>
          <h2>系统配置</h2>
          <div class="meta">只保留必要配置：连接信息、工作流同步、质检标准。</div>
        </div>
      </div>

      <div class="admin-grid">
        <div class="card admin-card admin-overview">
          <div class="split">
            <h3>连接中心</h3>
            <span class="tip">每个连接只保留可直接理解的必填项</span>
          </div>
          <div class="admin-option-grid">
            ${connectorCard(
              'feishu',
              '飞书连接',
              '填入飞书应用信息后即可导入/回写。',
              Boolean(status.feishu?.configured),
              Boolean(status.feishu?.configured)
                ? `${escapeHtml(cfg.feishu?.baseName || '飞书素材库')} / ${escapeHtml(cfg.feishu?.tableName || '素材表')}`
                : '未连接飞书'
            )}
            ${connectorCard(
              'liblib',
              'Liblib 工作流连接',
              '填写 AK/SK 与地址后，一键拉取工作流。',
              Boolean(status.liblib?.configured),
              escapeHtml(cfg.liblib?.baseUrl || '未设置接口地址')
            )}
            ${connectorCard(
              'openai',
              'OpenAI 质检连接',
              '连接 OpenAI 后即可启用质检。',
              Boolean(status.openai?.configured),
              escapeHtml(cfg.openai?.model || '未设置模型')
            )}
            ${connectorCard(
              'generation',
              'AI 生图连接',
              '接入即梦 / Flux，工作台可直接生图。',
              (status.generation?.providers || []).some((item) => item.configured),
              `${(status.generation?.providers || []).filter((item) => item.configured).length} / ${
                Math.max((status.generation?.providers || []).length, 1)
              } 已连接`
            )}
          </div>
        </div>

        <div class="card admin-card">
          <div class="split">
            <h3>Liblib 工作流</h3>
            <div class="inline">
              <button class="btn-secondary" data-action="admin-open-config" data-kind="liblib">连接与拉取</button>
            </div>
          </div>
          ${
            (state.bootstrap?.processingTemplates || []).length
              ? (state.bootstrap.processingTemplates || [])
                  .map(
                    (tpl) => `
                  <div class="template-item">
                    <div class="template-head">
                      <h4>${escapeHtml(tpl.name)}</h4>
                      <span class="tip">${escapeHtml(tpl.type)}</span>
                    </div>
                    <div class="tip">UUID：${escapeHtml(tpl.templateUuid || '-')}</div>
                  </div>
                `
                  )
                  .join('')
              : '<div class="empty-state"><h4>尚未拉取工作流</h4><p>请先完成 Liblib 连接，然后在弹窗内点击“拉取工作流”。</p></div>'
          }
        </div>

        <div class="card admin-card">
          <div class="split">
            <h3>质检规则模板</h3>
            <button class="btn-secondary" data-action="admin-add-qc-template">新增质检模板</button>
          </div>

          ${(state.bootstrap?.qcTemplates || [])
            .map(
              (tpl) => `
              <div class="template-item" data-qc-template-id="${tpl.id}">
                <div class="template-head">
                  <h4>${escapeHtml(tpl.name)}</h4>
                  <span class="${tpl.complete ? 'template-ok' : 'template-bad'}">${tpl.complete ? '可用' : '待填写规则'}</span>
                </div>

                <div class="form-grid">
                  <label>模板名<input class="text-input glass-input qc-name" value="${escapeHtml(tpl.name)}" /></label>
                  <label class="check-chip"><input type="checkbox" class="qc-enabled" ${tpl.enabled ? 'checked' : ''}/><span>启用</span></label>
                </div>
                <label class="qc-rules-label">质检规则（必填）<textarea class="text-area glass-input qc-rules" placeholder="例如：检查清晰度、风格一致性和合规风险，不通过时给出2-5条建议。">${escapeHtml(
                  tpl.rules || ''
                )}</textarea></label>
                <p class="tip">只需要填写规则文本，系统会按这段规则执行质检。</p>

                <button class="btn-primary" data-action="admin-save-qc-template" data-template-id="${tpl.id}">保存质检模板</button>
              </div>
            `
            )
            .join('')}
        </div>
      </div>
    </section>
  `;
}

function renderMain() {
  let html = '';
  if (state.page === 'import') {
    html = renderImportPage();
  } else if (state.page === 'generate') {
    html = renderGeneratePage();
  } else if (state.page === 'batch') {
    html = renderBatchPage();
  } else {
    html = renderAdminPage();
  }
  dom.main.innerHTML = html;
}

function renderJobModal() {
  const job = state.modal?.job;
  const progress = job ? job.progress : 0;
  const done = job && (job.status === 'completed' || job.status === 'failed');

  return `
    <div class="modal modal-surface" data-action="modal-close-bg">
      <div class="modal-card job-modal">
        <div class="modal-head">
          <div>
            <p class="hero-kicker">任务进度</p>
            <h3>${escapeHtml(state.modal?.title || '任务执行中')}</h3>
          </div>
          ${done ? '<button type="button" class="btn-ghost" data-action="modal-close">关闭</button>' : ''}
        </div>

        <div class="progress-bar"><span style="width:${progress}%;"></span></div>
        <p class="tip">状态：${escapeHtml(job?.status || 'pending')} · 进度 ${progress}%</p>

        <div class="log-list">
          ${(job?.logs || [])
            .map((line) => `<div>[${formatTime(line.at)}] ${escapeHtml(line.message)}</div>`)
            .join('')}
        </div>

        ${job?.error ? `<p style="color:#DC2626;">${escapeHtml(job.error)}</p>` : ''}
        ${done ? '<p class="tip">任务结束后，页面数据会自动刷新。</p>' : '<p class="tip">请保持页面打开，任务按队列执行。</p>'}
      </div>
    </div>
  `;
}

function renderAdminConfigModal() {
  if (state.modal?.type !== 'admin-config') return '';

  const kind = state.modal.kind || 'feishu';
  const cfg = state.bootstrap?.config || {};
  const modelOptions = state.openaiModelOptions || [];

  let title = '';
  let subtitle = '';
  let formHtml = '';

  if (kind === 'feishu') {
    title = '飞书连接';
    subtitle = '仅需 5 项即可接通；其余字段由系统自动识别。';
    formHtml = `
      <div class="form-grid">
        <label>飞书应用 ID（App ID）<input id="modal-feishu-appid" class="text-input glass-input" value="${escapeHtml(cfg.feishu?.appId || '')}" /></label>
        <label>飞书应用密钥（App Secret）<input id="modal-feishu-secret" class="text-input glass-input" value="${escapeHtml(cfg.feishu?.appSecret || '')}" /></label>
        <label>数据库 Token（App Token）<input id="modal-feishu-token" class="text-input glass-input" value="${escapeHtml(cfg.feishu?.appToken || '')}" /></label>
        <label>数据表 ID（Table ID）<input id="modal-feishu-tableid" class="text-input glass-input" value="${escapeHtml(cfg.feishu?.tableId || '')}" /></label>
        <label>视图 ID（可选）<input id="modal-feishu-viewid" class="text-input glass-input" value="${escapeHtml(cfg.feishu?.viewId || '')}" /></label>
      </div>
      <p class="tip">系统默认读取：素材、需求/备注、Prompt、状态。</p>
      <p class="tip">回写列使用工作台标准字段，无需额外配置。</p>
    `;
  }

  if (kind === 'liblib') {
    title = 'Liblib 工作流连接';
    subtitle = '仅需 AK/SK 与接口地址，保存后即可一键拉取工作流。';
    formHtml = `
      <div class="form-grid">
        <label>访问密钥 AK<input id="modal-liblib-ak" class="text-input glass-input" value="${escapeHtml(cfg.liblib?.accessKey || '')}" /></label>
        <label>私钥 SK<input id="modal-liblib-sk" class="text-input glass-input" value="${escapeHtml(cfg.liblib?.secretKey || '')}" /></label>
        <label>接口地址<input id="modal-liblib-url" class="text-input glass-input" value="${escapeHtml(cfg.liblib?.baseUrl || '')}" /></label>
      </div>
      <p class="tip">当前已拉取 ${(state.bootstrap?.processingTemplates || []).length} 条工作流。</p>
    `;
  }

  if (kind === 'openai') {
    title = 'OpenAI 质检连接';
    subtitle = '模型仅可从官方列表选择。';
    const currentModel = String(cfg.openai?.model || '').trim();
    const hasModels = modelOptions.length > 0;
    const selectedModel = hasModels ? (modelOptions.includes(currentModel) ? currentModel : modelOptions[0]) : '';
    formHtml = `
      <div class="form-grid">
        <label>API Key<input id="modal-openai-key" class="text-input glass-input" value="${escapeHtml(cfg.openai?.apiKey || '')}" /></label>
        <label>质检模型（官方）
          <select id="modal-openai-model" class="glass-input" ${hasModels ? '' : 'disabled'}>
            ${
              hasModels
                ? modelOptions
                    .map(
                      (model) =>
                        `<option value="${escapeHtml(model)}" ${model === selectedModel ? 'selected' : ''}>${escapeHtml(model)}</option>`
                    )
                    .join('')
                : '<option value="">请先填写 API Key 并拉取官方模型</option>'
            }
          </select>
        </label>
      </div>
      <details class="advanced-settings">
        <summary>高级项（可选）</summary>
        <div class="form-grid">
          <label>服务地址<input id="modal-openai-url" class="text-input glass-input" value="${escapeHtml(cfg.openai?.baseUrl || '')}" /></label>
        </div>
      </details>
      <div class="inline">
        <button class="btn-secondary" data-action="openai-load-models">拉取官方模型</button>
      </div>
      ${hasModels ? '' : '<p class="tip danger-tip">尚未拉取到官方模型，暂不可保存质检模型。</p>'}
    `;
  }

  if (kind === 'generation') {
    const generation = cfg.generation || {};
    const allProviders = getGenerationProviders();
    const initialProviderKey = state.modal.provider || generation.defaultProvider || allProviders[0]?.key || 'jimeng';
    const providerOptions = allProviders.map((item) => ({
      key: item.key,
      label: item.label || GENERATION_PROVIDER_META[item.key]?.label || item.key
    }));
    const providerKey = providerOptions.find((item) => item.key === initialProviderKey)
      ? initialProviderKey
      : (providerOptions[0]?.key || 'jimeng');
    const provider = (generation.providers && generation.providers[providerKey]) || {};
    const currentJimengModel = String(provider.model || 'doubao-seedream-4-5-251128');
    const currentFluxModelPath = String(provider.modelPath || '/v1/flux-2-pro');
    const modelOptions =
      providerKey === 'jimeng'
        ? getGenerationModelOptions('jimeng', currentJimengModel)
        : getGenerationModelOptions('flux', currentFluxModelPath);

    title = 'AI 生图连接';
    subtitle = '只保留可理解、必要的配置项。';

    let providerFields = '';
    if (providerKey === 'jimeng') {
      providerFields = `
        <div class="form-grid">
          <label>接口密钥 API Key<input id="modal-generation-jimeng-key" class="text-input glass-input" value="${escapeHtml(provider.apiKey || '')}" /></label>
          <label>模型（官方）
            <select id="modal-generation-jimeng-model" class="glass-input">
              ${modelOptions.map(
                (model) =>
                  `<option value="${escapeHtml(model.value)}" ${currentJimengModel === model.value ? 'selected' : ''}>${escapeHtml(
                    model.label
                  )}</option>`
              ).join('')}
            </select>
          </label>
          <label>返回格式
            <select id="modal-generation-jimeng-response-format" class="glass-input">
              <option value="url" ${String(provider.responseFormat || 'url') === 'url' ? 'selected' : ''}>在线链接（推荐）</option>
              <option value="b64_json" ${String(provider.responseFormat || '') === 'b64_json' ? 'selected' : ''}>Base64 数据（高级）</option>
            </select>
          </label>
          <label class="inline modal-inline-toggle"><input type="checkbox" id="modal-generation-jimeng-watermark" ${
            provider.watermark !== false ? 'checked' : ''
          } />自动水印</label>
          <label class="inline modal-inline-toggle"><input type="checkbox" id="modal-generation-jimeng-optimize" ${
            provider.optimizePrompt ? 'checked' : ''
          } />自动优化提示词</label>
        </div>
        <details class="advanced-settings">
          <summary>高级项（可选）</summary>
          <div class="form-grid">
            <label>服务地址<input id="modal-generation-jimeng-url" class="text-input glass-input" value="${escapeHtml(
              provider.baseUrl || 'https://ark.cn-beijing.volces.com'
            )}" /></label>
          </div>
        </details>
        <p class="tip">返回格式建议使用“在线链接”，便于后续自动流转到处理和质检。</p>
      `;
    } else if (providerKey === 'flux') {
      providerFields = `
        <div class="form-grid">
          <label>接口密钥 API Key<input id="modal-generation-flux-key" class="text-input glass-input" value="${escapeHtml(provider.apiKey || '')}" /></label>
          <label>模型版本
            <select id="modal-generation-flux-model-path" class="glass-input">
              ${modelOptions.map(
                (model) =>
                  `<option value="${escapeHtml(model.value)}" ${model.value === currentFluxModelPath ? 'selected' : ''}>${escapeHtml(
                    model.label
                  )}</option>`
              ).join('')}
            </select>
          </label>
          <label>输出格式
            <select id="modal-generation-flux-output-format" class="glass-input">
              <option value="jpeg" ${String(provider.outputFormat || 'jpeg') === 'jpeg' ? 'selected' : ''}>JPG（体积小）</option>
              <option value="png" ${String(provider.outputFormat || '') === 'png' ? 'selected' : ''}>PNG（无损清晰）</option>
            </select>
          </label>
          <label>内容审核强度
            <select id="modal-generation-flux-safety-tolerance" class="glass-input">
              ${FLUX_SAFETY_LEVEL_OPTIONS
                .map(
                  (item) =>
                    `<option value="${item.value}" ${Number(provider.safetyTolerance ?? 2) === item.value ? 'selected' : ''}>${escapeHtml(
                      item.label
                    )}</option>`
                )
                .join('')}
            </select>
          </label>
        </div>
        <details class="advanced-settings">
          <summary>高级项（可选）</summary>
          <div class="form-grid">
            <label>服务地址<input id="modal-generation-flux-url" class="text-input glass-input" value="${escapeHtml(
              provider.baseUrl || 'https://api.bfl.ai'
            )}" /></label>
          </div>
        </details>
        <p class="tip">审核强度：0 最严格，6 最宽松。推荐先用 2（标准）。</p>
      `;
    }

    formHtml = `
      <div class="form-grid">
        <label>模型
          <select id="modal-generation-provider" class="glass-input" data-action="generation-modal-provider">
            ${providerOptions
              .map(
                (item) =>
                  `<option value="${item.key}" ${item.key === providerKey ? 'selected' : ''}>${item.label}</option>`
              )
              .join('')}
          </select>
        </label>
        <label class="inline modal-inline-toggle">
          <input type="checkbox" id="modal-generation-enabled" ${provider.enabled !== false ? 'checked' : ''} />
          启用当前模型
        </label>
      </div>
      ${providerFields}
      <div class="inline">
        <button type="button" class="btn-secondary" data-action="generation-load-models">拉取模型列表</button>
      </div>
      <p class="tip">如果你刚更新了密钥，请先点击“拉取模型列表”再保存。</p>
      <p class="tip">接口细节由系统自动维护，只需管理业务可见配置。</p>
    `;
  }

  return `
    <div class="modal modal-surface" data-action="modal-close-bg">
      <div class="modal-card admin-config-modal">
        <div class="modal-head">
          <div>
            <p class="hero-kicker">连接配置</p>
            <h3>${escapeHtml(title)}</h3>
            <p class="tip">${escapeHtml(subtitle)}</p>
          </div>
          <button type="button" class="btn-ghost" data-action="modal-close">关闭</button>
        </div>

        ${formHtml}

        <div class="inline process-submit-row">
          <button type="button" class="btn-secondary" data-action="admin-config-test" data-kind="${kind}">测试连接</button>
          ${kind === 'liblib' ? '<button type="button" class="btn-secondary" data-action="liblib-sync-workflows">拉取工作流</button>' : ''}
          <button type="button" class="btn-primary" data-action="admin-config-save" data-kind="${kind}">保存配置</button>
        </div>
      </div>
    </div>
  `;
}

function renderProcessConfirmModal() {
  if (state.modal?.type !== 'process-confirm') return '';
  const template = getTemplateById(state.modal.templateId);
  if (!template) return '';
  const qcTemplate = getQcTemplateById(state.modal.qcTemplateId || '');
  const qcGateReason = state.modal.qcGateReason || '';

  const assetCount = (state.modal.assetIds || []).length;
  const assetTitle = state.modal.assetTitle || `已选择 ${assetCount} 个素材`;

  return `
    <div class="modal modal-surface" data-action="modal-close-bg">
      <div class="modal-card process-confirm-modal">
        <div class="modal-head">
          <div>
            <p class="hero-kicker">处理确认</p>
            <h3>一键调用工作流</h3>
            <p class="tip">${escapeHtml(assetTitle)}</p>
          </div>
          <button type="button" class="btn-ghost" data-action="modal-close">关闭</button>
        </div>

        <div class="card" style="padding:12px;">
          <div class="form-grid">
            <label>工作流名称<input class="text-input glass-input" value="${escapeHtml(template.name)}" disabled /></label>
            <label>工作流类型<input class="text-input glass-input" value="${escapeHtml(template.type)}" disabled /></label>
          </div>
          <div class="inline" style="margin-top:10px;">
            <label class="inline"><input type="checkbox" data-action="process-confirm-toggle" ${state.modal.useComfyWorkflow ? 'checked' : ''}/> 启用 ComfyUI 工作流</label>
          </div>
          <div class="inline" style="margin-top:8px;"><span class="tip">${qcTemplate ? `质检模板：${escapeHtml(qcTemplate.name)}` : '未选择质检模板'}</span></div>
          ${qcGateReason ? `<p class="tip danger-tip" style="margin-top:6px;">${escapeHtml(qcGateReason)}</p>` : ''}
          <p class="tip" style="margin-top:8px;">工作流参数由 Liblib 自动管理，无需在此手动填写。</p>
        </div>

        <div class="inline process-submit-row">
          <button class="btn-primary" data-action="process-confirm-submit">开始处理</button>
        </div>
      </div>
    </div>
  `;
}

function renderDrawer() {
  if (!state.drawer.open || !state.drawer.assetDetail) {
    return '';
  }

  const detail = state.drawer.assetDetail;
  const asset = detail.asset;
  const versions = detail.versions || [];
  const currentVersion = versions.find((item) => item.id === state.drawer.selectedVersionId) || versions[versions.length - 1];
  const tab = state.drawer.tab;

  const processingLogs = asset.processingLogs || [];
  const qcLogs = asset.qcLogs || [];
  const writebackLogs = detail.writebacks || [];

  const tabItems =
    tab === 'processing'
      ? processingLogs
      : tab === 'qc'
      ? qcLogs
      : writebackLogs;

  const tabHtml = tabItems
    .map((item) => {
      if (tab === 'processing') {
        return `
          <div class="log-item modern">
            <div><strong>${escapeHtml(item.templateName || item.type)}</strong> · ${escapeHtml(item.status || '-')}</div>
            <div class="tip">${escapeHtml(item.paramsSummary || '')}</div>
            <div class="tip">耗时：${escapeHtml(item.durationMs || 0)} ms · ${formatTime(item.createdAt)}</div>
            ${item.error ? `<div style="color:#DC2626">${escapeHtml(item.error)}</div>` : ''}
          </div>
        `;
      }
      if (tab === 'qc') {
        return `
          <div class="log-item modern">
            <div><strong>${escapeHtml(item.templateName || '-')}</strong> · ${escapeHtml(item.conclusion || '-')}</div>
            <div>${escapeHtml(item.reason || '')}</div>
            <div class="tip">建议：${escapeHtml((item.suggestions || []).join('；'))}</div>
            <div class="tip">${formatTime(item.createdAt)}</div>
          </div>
        `;
      }
      return `
        <div class="log-item modern">
          <div><strong>${item.success ? '成功' : '失败'}</strong> · ${escapeHtml(item.message || '-')}</div>
          <div class="tip">字段：${escapeHtml((item.fields || []).join('、'))}</div>
          <div class="tip">${formatTime(item.createdAt)}</div>
        </div>
      `;
    })
    .join('');

  return `
    <aside class="drawer glass-drawer">
        <div class="drawer-head">
          <div>
          <p class="hero-kicker">素材详情</p>
          <strong>${escapeHtml(asset.title)}</strong>
          <div class="tip">${
            asset.feishuRowUrl
              ? `飞书行链接：<a href="${escapeHtml(asset.feishuRowUrl)}" target="_blank" rel="noreferrer">打开原行</a>`
              : '来源：工作台 AI 生图'
          }</div>
          </div>
        <button class="btn-ghost" data-action="drawer-close">关闭</button>
      </div>

      <div class="drawer-body">
        <div class="drawer-grid">
          <div class="timeline">
            ${versions
              .map(
                (version) => `
                <div class="timeline-item ${version.id === currentVersion?.id ? 'active' : ''}" data-action="drawer-select-version" data-id="${version.id}">
                  <div><strong>${escapeHtml(version.label)}</strong> · ${escapeHtml(version.type)}</div>
                  <div class="tip">${escapeHtml(version.templateName || '-')}</div>
                  <div class="tip">${formatTime(version.createdAt)}</div>
                </div>
              `
              )
              .join('')}
          </div>

          <div>
            ${
              currentVersion?.url
                ? `<img class="preview-large" src="${escapeHtml(currentVersion.url)}" alt="preview" />`
                : '<div class="preview-large empty-thumb">无预览</div>'
            }
            <div class="tabs">
              <div class="tab-head">
                <button class="${tab === 'processing' ? 'active' : ''}" data-action="drawer-tab" data-tab="processing">处理记录</button>
                <button class="${tab === 'qc' ? 'active' : ''}" data-action="drawer-tab" data-tab="qc">质检结果</button>
                <button class="${tab === 'writeback' ? 'active' : ''}" data-action="drawer-tab" data-tab="writeback">回写记录</button>
              </div>
              <div class="tab-body">
                ${tabHtml || '<p class="tip">暂无记录</p>'}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="drawer-foot">
        <button class="btn-secondary" data-action="drawer-process">处理</button>
        <button class="btn-secondary" data-action="drawer-qc">质检</button>
        <button class="btn-danger" data-action="drawer-rerun">一键复跑</button>
        <button class="btn-primary" data-action="drawer-writeback">回写飞书</button>
      </div>
    </aside>
  `;
}

function renderToasts() {
  if (!state.toasts.length) return '';
  return `
    <div class="toast-stack">
      ${state.toasts
        .map(
          (toast) => `<div class="toast-item ${escapeHtml(toast.type || 'info')}">${escapeHtml(toast.message)}</div>`
        )
        .join('')}
    </div>
  `;
}

function renderOverlay() {
  let html = '';
  if (state.drawer.open) {
    html += renderDrawer();
  }
  if (state.modal) {
    if (state.modal.type === 'job') {
      html += renderJobModal();
    }
    if (state.modal.type === 'process-confirm') {
      html += renderProcessConfirmModal();
    }
    if (state.modal.type === 'admin-config') {
      html += renderAdminConfigModal();
    }
  }
  html += renderToasts();

  dom.overlay.innerHTML = html;
}

function renderAll() {
  renderSidebar();
  renderMain();
  renderOverlay();
}

function openProcessModal(assetIdOrIds, preferredTemplateId = '') {
  const assetIds = Array.isArray(assetIdOrIds) ? assetIdOrIds : [assetIdOrIds];
  const validIds = assetIds.map((id) => String(id)).filter(Boolean);
  if (!validIds.length) {
    showToast('请先选择素材', 'error');
    return;
  }

  const templateId = preferredTemplateId || state.selectedProcessTemplateId;
  const template = getTemplateById(templateId);
  if (!template) {
    showToast('未找到可用工作流，请先在系统配置拉取 Liblib 工作流', 'error');
    return;
  }

  let assetTitle = `已选择 ${validIds.length} 个素材`;
  if (validIds.length === 1) {
    const detail = state.drawer.assetDetail;
    const asset = detail?.asset || (state.batchData?.assets || []).find((item) => item.id === validIds[0]);
    if (asset) {
      assetTitle = asset.title;
    }
  }

  state.modal = {
    type: 'process-confirm',
    templateId,
    assetIds: validIds,
    assetTitle,
    useComfyWorkflow: template.enableComfyWorkflow !== false
  };
  renderOverlay();
}

async function watchJob(jobId, title, onDone) {
  state.modal = {
    type: 'job',
    jobId,
    title,
    job: null
  };
  renderOverlay();

  while (state.modal && state.modal.type === 'job' && state.modal.jobId === jobId) {
    const job = await api.get(`/api/jobs/${jobId}`);
    if (!state.modal || state.modal.jobId !== jobId) break;
    state.modal.job = job;
    renderOverlay();

    if (job.status === 'completed' || job.status === 'failed') {
      break;
    }
    await sleep(900);
  }

  const finalJob = await api.get(`/api/jobs/${jobId}`);
  if (state.modal && state.modal.type === 'job' && state.modal.jobId === jobId) {
    state.modal.job = finalJob;
    renderOverlay();
  }

  if (finalJob.status === 'completed' && typeof onDone === 'function') {
    await onDone(finalJob);
  }

  await refreshBootstrap();
  if (state.page === 'import') {
    await loadImportRecords();
  }
  if (state.page === 'batch') {
    await loadBatchData();
    if (state.drawer.open && state.drawer.assetDetail?.asset?.id) {
      await openDrawer(state.drawer.assetDetail.asset.id);
    }
  }

  renderAll();
}

async function applyRouteFromHash(initial = false) {
  const route = parseHash();
  state.page = route.page;

  if (state.page === 'import') {
    await loadImportRecords();
  }

  if (state.page === 'batch') {
    await ensureBatchSelected(route.batchId || '');
    await loadBatchData();
    if (route.assetId) {
      await openDrawer(route.assetId);
    }
  }

  if (state.page === 'generate') {
    closeDrawer();
  }

  if (state.page === 'admin') {
    closeDrawer();
  }

  renderAll();

  if (initial && !location.hash) {
    navigate('import');
  }
}

function buildGenerationProviderDraft(providerKey) {
  if (providerKey === 'jimeng') {
    return {
      key: 'jimeng',
      label: GENERATION_PROVIDER_META.jimeng.label,
      enabled: Boolean(document.getElementById('modal-generation-enabled')?.checked),
      apiKey: document.getElementById('modal-generation-jimeng-key')?.value || '',
      baseUrl: document.getElementById('modal-generation-jimeng-url')?.value || '',
      imagesPath: '/api/v3/images/generations',
      model: document.getElementById('modal-generation-jimeng-model')?.value || 'doubao-seedream-4-5-251128',
      responseFormat: document.getElementById('modal-generation-jimeng-response-format')?.value || 'url',
      watermark: Boolean(document.getElementById('modal-generation-jimeng-watermark')?.checked),
      optimizePrompt: Boolean(document.getElementById('modal-generation-jimeng-optimize')?.checked)
    };
  }

  if (providerKey === 'flux') {
    return {
      key: 'flux',
      label: GENERATION_PROVIDER_META.flux.label,
      enabled: Boolean(document.getElementById('modal-generation-enabled')?.checked),
      apiKey: document.getElementById('modal-generation-flux-key')?.value || '',
      baseUrl: document.getElementById('modal-generation-flux-url')?.value || '',
      modelPath: document.getElementById('modal-generation-flux-model-path')?.value || '/v1/flux-2-pro',
      outputFormat: document.getElementById('modal-generation-flux-output-format')?.value || 'jpeg',
      safetyTolerance: Number(document.getElementById('modal-generation-flux-safety-tolerance')?.value || 2),
      pollPath: '/v1/get_result'
    };
  }

  return {};
}

async function handleClick(actionEl, event) {
  const action = actionEl.dataset.action;

  if (action === 'nav') {
    navigate(actionEl.dataset.page);
    return;
  }

  if (action === 'import-refresh') {
    await loadImportRecords();
    renderAll();
    return;
  }

  if (action === 'generate-provider-quick') {
    state.generationForm.provider = actionEl.dataset.provider || state.generationForm.provider;
    renderAll();
    return;
  }

  if (action === 'generate-open-batch') {
    const batchId = actionEl.dataset.id;
    if (!batchId) return;
    state.currentBatchId = batchId;
    navigate('batch', { batchId });
    return;
  }

  if (action === 'generate-start') {
    const prompt = String(state.generationForm.prompt || '').trim();
    if (!prompt) {
      showToast('请先填写 Prompt', 'error');
      return;
    }

    const providers = state.bootstrap?.generation?.providers || [];
    const provider = providers.find((item) => item.key === state.generationForm.provider);
    if (!provider || !provider.configured || !provider.enabled) {
      showToast('当前模型未连接，请先到系统配置完成连接', 'error');
      return;
    }

    try {
      const data = await api.post('/api/generate/start', {
        provider: state.generationForm.provider,
        title: state.generationForm.title || '',
        prompt,
        size: state.generationForm.size || '1024x1024',
        count: Number(state.generationForm.count || 1)
      });
      await watchJob(data.jobId, `${provider.label} 生图任务`, async (job) => {
        const batchId = job.result?.batchId || '';
        if (batchId) {
          state.currentBatchId = batchId;
          navigate('batch', { batchId });
        }
      });
    } catch (error) {
      showToast(error.message, 'error');
    }
    return;
  }

  if (action === 'import-sync') {
    try {
      const result = await api.post('/api/feishu/sync', {
        viewId: state.importFilters.viewId
      });
      await loadImportRecords();
      renderAll();
      showToast(`同步完成，拉取 ${result.count || 0} 条记录`, 'success');
    } catch (error) {
      showToast(error.message, 'error');
    }
    return;
  }

  if (action === 'import-select-all') {
    if (state.selectedImportIds.size === state.importRecords.length) {
      state.selectedImportIds.clear();
    } else {
      state.selectedImportIds = new Set(state.importRecords.map((item) => item.id));
    }
    renderAll();
    return;
  }

  if (action === 'import-select-row') {
    const id = actionEl.dataset.id;
    if (state.selectedImportIds.has(id)) {
      state.selectedImportIds.delete(id);
    } else {
      state.selectedImportIds.add(id);
    }
    renderAll();
    return;
  }

  if (action === 'import-start') {
    if (!state.selectedImportIds.size) {
      showToast('请先选择要导入的记录');
      return;
    }
    try {
      const data = await api.post('/api/import/start', {
        recordIds: Array.from(state.selectedImportIds),
        viewId: state.importFilters.viewId
      });
      await watchJob(data.jobId, '导入所选素材', async (job) => {
        state.selectedImportIds.clear();
        const batchId = job.result?.batchId || '';
        state.currentBatchId = batchId;
        navigate('batch', { batchId });
      });
    } catch (error) {
      showToast(error.message, 'error');
    }
    return;
  }

  if (action === 'batch-refresh') {
    await refreshBootstrap();
    await loadBatchData();
    renderAll();
    return;
  }

  if (action === 'asset-select') {
    event.stopPropagation();
    const assetId = actionEl.dataset.id;
    if (state.selectedAssetIds.has(assetId)) {
      state.selectedAssetIds.delete(assetId);
    } else {
      state.selectedAssetIds.add(assetId);
    }
    renderAll();
    return;
  }

  if (action === 'asset-open') {
    const assetId = actionEl.dataset.id;
    navigate('batch', { batchId: state.currentBatchId, assetId });
    await openDrawer(assetId);
    renderOverlay();
    return;
  }

  if (action === 'asset-quick-process') {
    event.stopPropagation();
    const assetId = actionEl.dataset.id;
    openProcessModal(assetId, state.selectedProcessTemplateId);
    return;
  }

  if (action === 'asset-quick-qc') {
    event.stopPropagation();
    const assetId = actionEl.dataset.id;
    const reason = getQcGateReason();
    if (reason) {
      showToast(reason, 'error');
      return;
    }
    try {
      const data = await api.post('/api/qc/start', {
        assetIds: [assetId],
        qcTemplateId: state.selectedQcTemplateId
      });
      await watchJob(data.jobId, '单素材质检', async () => {
        await loadBatchData();
      });
    } catch (error) {
      showToast(error.message, 'error');
    }
    return;
  }

  if (action === 'batch-start-process') {
    if (!state.selectedAssetIds.size) {
      showToast('请先选择素材');
      return;
    }

    const template = getTemplateById(state.selectedProcessTemplateId);
    if (!template) {
      showToast('请先在系统配置同步 Liblib 工作流');
      return;
    }

    openProcessModal(Array.from(state.selectedAssetIds), template.id);
    return;
  }

  if (action === 'batch-start-qc') {
    if (!state.selectedAssetIds.size) {
      showToast('请先选择素材');
      return;
    }
    const reason = getQcGateReason();
    if (reason) {
      showToast(reason, 'error');
      return;
    }

    try {
      const data = await api.post('/api/qc/start', {
        assetIds: Array.from(state.selectedAssetIds),
        qcTemplateId: state.selectedQcTemplateId
      });
      await watchJob(data.jobId, '批量质检任务', async () => {
        await loadBatchData();
      });
    } catch (error) {
      showToast(error.message, 'error');
    }
    return;
  }

  if (action === 'batch-writeback') {
    const pool = state.selectedAssetIds.size
      ? (state.batchData?.assets || []).filter((item) => state.selectedAssetIds.has(item.id))
      : state.batchData?.assets || [];
    const ids = pool.filter((item) => item.sourceRecordId).map((item) => item.id);
    if (!ids.length) {
      showToast('当前批次没有可回写的飞书素材');
      return;
    }
    if (pool.length !== ids.length) {
      showToast('已自动跳过非飞书来源素材，仅回写飞书导入素材', 'info');
    }

    try {
      const data = await api.post('/api/writeback/start', { assetIds: ids });
      await watchJob(data.jobId, '回写飞书', async () => {
        await loadBatchData();
      });
    } catch (error) {
      showToast(error.message, 'error');
    }
    return;
  }

  if (action === 'drawer-close') {
    closeDrawer();
    navigate('batch', { batchId: state.currentBatchId });
    return;
  }

  if (action === 'drawer-select-version') {
    state.drawer.selectedVersionId = actionEl.dataset.id;
    renderOverlay();
    return;
  }

  if (action === 'drawer-tab') {
    state.drawer.tab = actionEl.dataset.tab;
    renderOverlay();
    return;
  }

  if (action === 'drawer-process') {
    if (!state.drawer.assetDetail?.asset?.id) return;
    openProcessModal(state.drawer.assetDetail.asset.id, state.selectedProcessTemplateId);
    return;
  }

  if (action === 'drawer-qc') {
    if (!state.drawer.assetDetail?.asset?.id) return;
    const reason = getQcGateReason();
    if (reason) {
      showToast(reason, 'error');
      return;
    }

    try {
      const data = await api.post('/api/qc/start', {
        assetIds: [state.drawer.assetDetail.asset.id],
        qcTemplateId: state.selectedQcTemplateId
      });
      await watchJob(data.jobId, '单素材质检', async () => {
        await openDrawer(state.drawer.assetDetail.asset.id);
        await loadBatchData();
      });
    } catch (error) {
      showToast(error.message, 'error');
    }
    return;
  }

  if (action === 'drawer-rerun') {
    if (!state.drawer.assetDetail?.asset?.id) return;
    try {
      const data = await api.post(`/api/assets/${state.drawer.assetDetail.asset.id}/rerun`, {});
      await watchJob(data.jobId, '一键复跑', async () => {
        await openDrawer(state.drawer.assetDetail.asset.id);
        await loadBatchData();
      });
    } catch (error) {
      showToast(error.message, 'error');
    }
    return;
  }

  if (action === 'drawer-writeback') {
    if (!state.drawer.assetDetail?.asset?.id) return;
    if (!state.drawer.assetDetail.asset.sourceRecordId) {
      showToast('该素材来源于工作台生图，不支持回写飞书', 'error');
      return;
    }
    try {
      const data = await api.post('/api/writeback/start', {
        assetIds: [state.drawer.assetDetail.asset.id]
      });
      await watchJob(data.jobId, '单素材回写', async () => {
        await openDrawer(state.drawer.assetDetail.asset.id);
        await loadBatchData();
      });
    } catch (error) {
      showToast(error.message, 'error');
    }
    return;
  }

  if (action === 'modal-close-bg') {
    if (event.target !== actionEl) {
      return;
    }
    state.modal = null;
    renderOverlay();
    return;
  }

  if (action === 'modal-close') {
    state.modal = null;
    renderOverlay();
    return;
  }

  if (action === 'process-confirm-submit') {
    if (!state.modal || state.modal.type !== 'process-confirm') return;
    const template = getTemplateById(state.modal.templateId);
    if (!template) {
      showToast('工作流不存在', 'error');
      return;
    }

    const assetIds = Array.isArray(state.modal.assetIds) ? state.modal.assetIds.slice() : [];
    if (!assetIds.length) {
      showToast('请先选择素材', 'error');
      return;
    }

    const useComfyWorkflow = state.modal.useComfyWorkflow !== false;
    const focusAssetId = assetIds.length === 1 ? assetIds[0] : '';
    state.modal = null;
    renderOverlay();

    try {
      const data = await api.post('/api/process/start', {
        assetIds,
        templateId: template.id,
        formData: {
          useComfyWorkflow
        }
      });
      await watchJob(data.jobId, `处理任务 · ${template.name}`, async () => {
        await loadBatchData();
        if (focusAssetId && state.drawer.open && state.drawer.assetDetail?.asset?.id === focusAssetId) {
          await openDrawer(focusAssetId);
        }
      });
    } catch (err) {
      showToast(err.message, 'error');
    }
    return;
  }

  if (action === 'admin-open-config') {
    const kind = actionEl.dataset.kind || 'feishu';
    state.modal = {
      type: 'admin-config',
      kind,
      provider: kind === 'generation' ? state.generationForm.provider || getGenerationProviderFallback() : ''
    };
    if (kind === 'openai') {
      try {
        const savedApiKey = String(state.bootstrap?.config?.openai?.apiKey || '').trim();
        if (savedApiKey) {
          await loadOpenAIModelOptions();
        } else {
          state.openaiModelOptions = [];
        }
      } catch (_) {
        state.openaiModelOptions = [];
      }
    }
    if (kind === 'generation') {
      const provider = state.modal.provider || getGenerationProviderFallback();
      try {
        await loadGenerationModelOptions(provider);
      } catch (_) {
        // ignore and let user pull manually
      }
    }
    renderOverlay();
    return;
  }

  if (action === 'admin-config-test') {
    const kind = actionEl.dataset.kind || state.modal?.kind || 'feishu';
    try {
      let payload = {};
      if (kind === 'feishu') {
        payload = {
          feishu: {
            appId: document.getElementById('modal-feishu-appid')?.value || '',
            appSecret: document.getElementById('modal-feishu-secret')?.value || '',
            appToken: document.getElementById('modal-feishu-token')?.value || '',
            tableId: document.getElementById('modal-feishu-tableid')?.value || '',
            viewId: document.getElementById('modal-feishu-viewid')?.value || '',
            baseName: state.bootstrap?.config?.feishu?.baseName || '',
            tableName: state.bootstrap?.config?.feishu?.tableName || '',
            fieldMapping: state.bootstrap?.config?.feishu?.fieldMapping || {}
          }
        };
      } else if (kind === 'liblib') {
        const liblibPaths = getLiblibPaths();
        payload = {
          liblib: {
            accessKey: document.getElementById('modal-liblib-ak')?.value || '',
            secretKey: document.getElementById('modal-liblib-sk')?.value || '',
            baseUrl: document.getElementById('modal-liblib-url')?.value || '',
            workflowListPath: liblibPaths.workflowListPath,
            workflowExecutePath: liblibPaths.workflowExecutePath
          }
        };
      } else if (kind === 'openai') {
        payload = {
          openai: {
            apiKey: document.getElementById('modal-openai-key')?.value || '',
            baseUrl: document.getElementById('modal-openai-url')?.value || '',
            model: document.getElementById('modal-openai-model')?.value || ''
          }
        };
      } else if (kind === 'generation') {
        const provider = document.getElementById('modal-generation-provider')?.value || state.modal?.provider || 'jimeng';
        payload = {
          provider,
          generation: {
            defaultProvider: provider,
            providers: {
              [provider]: buildGenerationProviderDraft(provider)
            }
          }
        };
      }
      const result = await api.post(`/api/admin/test/${kind}`, payload);
      showToast(result.message || (result.ok ? '测试成功' : '测试失败'), result.ok ? 'success' : 'error');
    } catch (error) {
      showToast(error.message, 'error');
    }
    return;
  }

  if (action === 'admin-config-save') {
    const kind = actionEl.dataset.kind || state.modal?.kind || 'feishu';

    let payload = {};

    if (kind === 'feishu') {
      const existingMapping = state.bootstrap?.config?.feishu?.fieldMapping || {};
      payload = {
        feishu: {
          baseName: state.bootstrap?.config?.feishu?.baseName || '',
          tableName: state.bootstrap?.config?.feishu?.tableName || '',
          appId: document.getElementById('modal-feishu-appid')?.value || '',
          appSecret: document.getElementById('modal-feishu-secret')?.value || '',
          appToken: document.getElementById('modal-feishu-token')?.value || '',
          tableId: document.getElementById('modal-feishu-tableid')?.value || '',
          viewId: document.getElementById('modal-feishu-viewid')?.value || '',
          fieldMapping: {
            materialField: existingMapping.materialField || '素材',
            titleField: existingMapping.titleField || '需求/备注',
            promptField: existingMapping.promptField || 'Prompt',
            notesField: existingMapping.notesField || existingMapping.titleField || '需求/备注',
            statusField: existingMapping.statusField || '状态'
          }
        }
      };
    }

    if (kind === 'liblib') {
      const liblibPaths = getLiblibPaths();
      payload = {
        liblib: {
          accessKey: document.getElementById('modal-liblib-ak')?.value || '',
          secretKey: document.getElementById('modal-liblib-sk')?.value || '',
          baseUrl: document.getElementById('modal-liblib-url')?.value || '',
          workflowListPath: liblibPaths.workflowListPath,
          workflowExecutePath: liblibPaths.workflowExecutePath
        }
      };
    }

    if (kind === 'openai') {
      const selectedModel = document.getElementById('modal-openai-model')?.value || '';
      if (!selectedModel || !state.openaiModelOptions.includes(selectedModel)) {
        showToast('请先拉取官方模型并选择其中一个', 'error');
        return;
      }
      payload = {
        openai: {
          apiKey: document.getElementById('modal-openai-key')?.value || '',
          baseUrl: document.getElementById('modal-openai-url')?.value || '',
          model: selectedModel
        }
      };
    }

    if (kind === 'generation') {
      const provider = document.getElementById('modal-generation-provider')?.value || state.modal?.provider || 'jimeng';
      const providerPayload = buildGenerationProviderDraft(provider);
      payload = {
        generation: {
          defaultProvider: provider,
          providers: {
            [provider]: providerPayload
          }
        }
      };
    }

    try {
      await api.post('/api/admin/config', payload);
      await refreshBootstrap();
      renderAll();
      showToast('配置已保存', 'success');
      state.modal = null;
      renderOverlay();
    } catch (error) {
      showToast(error.message, 'error');
    }
    return;
  }

  if (action === 'liblib-sync-workflows') {
    try {
      const liblibPaths = getLiblibPaths();
      const draftPayload = {
        liblib: {
          accessKey: document.getElementById('modal-liblib-ak')?.value || '',
          secretKey: document.getElementById('modal-liblib-sk')?.value || '',
          baseUrl: document.getElementById('modal-liblib-url')?.value || '',
          workflowListPath: liblibPaths.workflowListPath,
          workflowExecutePath: liblibPaths.workflowExecutePath
        }
      };
      await api.post('/api/admin/config', draftPayload);
      const result = await api.post('/api/admin/liblib/workflows/sync', {});
      await refreshBootstrap();
      renderAll();
      showToast(`已拉取 ${result.count || 0} 条工作流`, 'success');
    } catch (error) {
      showToast(error.message, 'error');
    }
    return;
  }

  if (action === 'openai-load-models') {
    try {
      const draftApiKey = String(document.getElementById('modal-openai-key')?.value || '').trim();
      const draftBaseUrl = document.getElementById('modal-openai-url')?.value || '';
      if (!draftApiKey) {
        showToast('请先填写 OpenAI API Key', 'error');
        return;
      }
      await api.post('/api/admin/config', {
        openai: {
          apiKey: draftApiKey,
          baseUrl: draftBaseUrl || state.bootstrap?.config?.openai?.baseUrl || 'https://api.openai.com/v1'
        }
      });
      await refreshBootstrap();
      const models = await loadOpenAIModelOptions();
      renderOverlay();
      showToast(`已拉取 ${models.length} 个官方模型`, 'success');
    } catch (error) {
      showToast(error.message, 'error');
    }
    return;
  }

  if (action === 'generation-load-models') {
    try {
      const provider = document.getElementById('modal-generation-provider')?.value || state.modal?.provider || 'jimeng';
      const draftProvider = buildGenerationProviderDraft(provider);
      if (!String(draftProvider.apiKey || '').trim()) {
        showToast('请先填写对应模型的 API Key', 'error');
        return;
      }
      const models = await loadGenerationModelOptions(provider, draftProvider);
      state.modal = {
        ...(state.modal || {}),
        provider
      };
      renderOverlay();
      showToast(`已拉取 ${models.length} 个可用模型`, 'success');
    } catch (error) {
      showToast(error.message, 'error');
    }
    return;
  }

  if (action === 'admin-save-qc-template') {
    const card = actionEl.closest('.template-item');
    if (!card) return;
    const templateId = actionEl.dataset.templateId;

    try {
      await api.post('/api/admin/templates/qc', {
        id: templateId,
        name: card.querySelector('.qc-name')?.value || '',
        enabled: Boolean(card.querySelector('.qc-enabled')?.checked),
        rules: card.querySelector('.qc-rules')?.value || ''
      });
      await refreshBootstrap();
      renderAll();
      showToast('质检模板已保存');
    } catch (error) {
      showToast(error.message, 'error');
    }
    return;
  }

  if (action === 'admin-add-qc-template') {
    const existing = state.bootstrap?.qcTemplates?.length || 0;
    const name = `质检规则 ${existing + 1}`;

    try {
      await api.post('/api/admin/templates/qc', {
        name,
        enabled: true,
        rules: ''
      });
      await refreshBootstrap();
      renderAll();
      showToast('已新增质检模板');
    } catch (error) {
      showToast(error.message, 'error');
    }
    return;
  }
}

async function handleChange(actionEl) {
  const action = actionEl.dataset.action;

  if (action === 'import-filter') {
    const key = actionEl.dataset.key;
    state.importFilters[key] = actionEl.value;
    await loadImportRecords();
    renderAll();
    return;
  }

  if (action === 'batch-switch') {
    state.currentBatchId = actionEl.value;
    await api.post('/api/ui-state', { selectedBatchId: state.currentBatchId });
    navigate('batch', { batchId: state.currentBatchId });
    await loadBatchData();
    renderAll();
    return;
  }

  if (action === 'batch-filter') {
    const key = actionEl.dataset.key;
    state.batchFilters[key] = actionEl.value;
    await loadBatchData();
    renderAll();
    return;
  }

  if (action === 'batch-toggle') {
    const key = actionEl.dataset.key;
    state.batchFilters[key] = actionEl.checked;
    await loadBatchData();
    renderAll();
    return;
  }

  if (action === 'batch-select-process-template') {
    state.selectedProcessTemplateId = actionEl.value;
    return;
  }

  if (action === 'batch-select-qc-template') {
    state.selectedQcTemplateId = actionEl.value;
    renderAll();
    return;
  }

  if (action === 'generate-provider') {
    state.generationForm.provider = actionEl.value;
    renderAll();
    return;
  }

  if (action === 'generate-size') {
    state.generationForm.size = actionEl.value;
    return;
  }

  if (action === 'generate-count') {
    state.generationForm.count = Number(actionEl.value || 1);
    return;
  }

  if (action === 'generation-modal-provider') {
    if (!state.modal || state.modal.type !== 'admin-config') return;
    state.modal.provider = actionEl.value || getGenerationProviderFallback();
    renderOverlay();
    return;
  }

  if (action === 'process-confirm-toggle') {
    if (!state.modal || state.modal.type !== 'process-confirm') return;
    state.modal.useComfyWorkflow = Boolean(actionEl.checked);
    return;
  }
}

let importKeywordTimer = null;
async function handleInput(actionEl) {
  const action = actionEl.dataset.action;

  if (action === 'import-filter-input') {
    const key = actionEl.dataset.key;
    state.importFilters[key] = actionEl.value;
    clearTimeout(importKeywordTimer);
    importKeywordTimer = setTimeout(async () => {
      await loadImportRecords();
      renderAll();
    }, 240);
    return;
  }

  if (action === 'generate-input') {
    const key = actionEl.dataset.key;
    if (!key) return;
    state.generationForm[key] = actionEl.value;
    return;
  }
}

document.addEventListener('click', (event) => {
  const actionEl = event.target.closest('[data-action]');
  if (!actionEl) return;
  handleClick(actionEl, event).catch((error) => {
    showToast(error.message || '操作失败', 'error');
  });
});

document.addEventListener('change', (event) => {
  const actionEl = event.target.closest('[data-action]');
  if (!actionEl) return;
  handleChange(actionEl).catch((error) => {
    showToast(error.message || '操作失败', 'error');
  });
});

document.addEventListener('input', (event) => {
  const actionEl = event.target.closest('[data-action]');
  if (!actionEl) return;
  handleInput(actionEl).catch((error) => {
    showToast(error.message || '操作失败', 'error');
  });
});

window.addEventListener('hashchange', () => {
  applyRouteFromHash(false).catch((error) => {
    showToast(error.message || '路由加载失败', 'error');
  });
});

async function bootstrap() {
  await refreshBootstrap();
  await applyRouteFromHash(true);
  renderAll();
}

bootstrap().catch((error) => {
  dom.main.innerHTML = `<div class="card" style="padding:18px; color:#DC2626;">初始化失败：${escapeHtml(error.message)}</div>`;
});
