'use strict';

const fs = require('fs');
const path = require('path');
const { ensureDir, nowISO, deepClone } = require('./helpers');

const DB_PATH = path.resolve(__dirname, '../../data/db.json');

function defaultProcessingTemplates() {
  return [];
}

function defaultGenerationConfig() {
  return {
    defaultProvider: 'jimeng',
    providers: {
      jimeng: {
        key: 'jimeng',
        label: '即梦 / Seedream',
        enabled: false,
        apiKey: '',
        baseUrl: 'https://ark.cn-beijing.volces.com',
        imagesPath: '/api/v3/images/generations',
        model: 'doubao-seedream-4-5-251128',
        responseFormat: 'url',
        watermark: true,
        optimizePrompt: false
      },
      flux: {
        key: 'flux',
        label: 'Flux',
        enabled: false,
        apiKey: '',
        baseUrl: 'https://api.bfl.ai',
        modelPath: '/v1/flux-2-pro',
        outputFormat: 'jpeg',
        safetyTolerance: 2,
        pollPath: '/v1/get_result'
      }
    }
  };
}

function defaultQcTemplates() {
  return [
    {
      id: 'qc_default',
      name: '默认质检规则',
      enabled: true,
      rules: '检查清晰度、风格一致性与合规性。不通过时请给出具体原因和2-5条修改建议。'
    }
  ];
}

function createDefaultDb() {
  return {
    meta: {
      createdAt: nowISO(),
      updatedAt: nowISO()
    },
    config: {
      feishu: {
        appId: '',
        appSecret: '',
        appToken: '',
        tableId: '',
        viewId: 'view_all',
        baseName: '',
        tableName: '',
        fieldMapping: {
          materialField: '素材',
          titleField: '需求/备注',
          promptField: 'Prompt',
          notesField: '需求/备注',
          statusField: '状态'
        },
        writebackFields: {
          processStatus: '工作台-处理状态',
          result: '工作台-处理结果',
          qcConclusion: '工作台-质检结论',
          qcReason: '工作台-质检原因',
          suggestion: '工作台-修改建议',
          version: '工作台-版本号',
          updatedAt: '工作台-最后更新时间',
          detailLink: '工作台-详情链接'
        }
      },
      liblib: {
        accessKey: '',
        secretKey: '',
        baseUrl: '',
        workflowListPath: '/workflow/list',
        workflowExecutePath: '/workflow/execute',
        workflows: []
      },
      openai: {
        apiKey: '',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1-mini'
      },
      generation: defaultGenerationConfig()
    },
    feishuViews: [{ id: 'view_all', name: '全部素材', filters: {} }],
    sourceRecords: [],
    batches: [],
    assets: [],
    versions: [],
    writebackLogs: [],
    processingTemplates: defaultProcessingTemplates(),
    qcTemplates: defaultQcTemplates(),
    uiSettings: {
      role: 'Creator',
      selectedBatchId: null
    }
  };
}

function legacyQcToRules(template = {}) {
  const directRules = String(template.rules || '').trim();
  if (directRules) return directRules;

  const lines = [];
  const minResolution = String(template.clarity?.minResolution || '').trim();
  const issues = Array.isArray(template.clarity?.unacceptableIssues)
    ? template.clarity.unacceptableIssues.map((item) => String(item).trim()).filter(Boolean)
    : [];
  if (minResolution || issues.length) {
    const segments = [];
    if (minResolution) segments.push(`最低分辨率 ${minResolution}`);
    if (issues.length) segments.push(`不可接受问题：${issues.join('、')}`);
    lines.push(`清晰度要求：${segments.join('；')}`);
  }

  const styleDescription = String(template.style?.description || '').trim();
  const styleRequired = String(template.style?.requiredElements || '').trim();
  const styleForbidden = String(template.style?.forbiddenElements || '').trim();
  if (styleDescription || styleRequired || styleForbidden) {
    const segments = [];
    if (styleDescription) segments.push(`风格描述：${styleDescription}`);
    if (styleRequired) segments.push(`必须元素：${styleRequired}`);
    if (styleForbidden) segments.push(`禁止元素：${styleForbidden}`);
    lines.push(`风格要求：${segments.join('；')}`);
  }

  const forbiddenTerms = String(template.compliance?.forbiddenTerms || '').trim();
  const forbiddenElements = String(template.compliance?.forbiddenElements || '').trim();
  const platformNotes = String(template.compliance?.platformNotes || '').trim();
  if (forbiddenTerms || forbiddenElements || platformNotes) {
    const segments = [];
    if (forbiddenTerms) segments.push(`禁用词/承诺：${forbiddenTerms}`);
    if (forbiddenElements) segments.push(`禁用元素：${forbiddenElements}`);
    if (platformNotes) segments.push(`平台说明：${platformNotes}`);
    lines.push(`合规要求：${segments.join('；')}`);
  }

  return lines.join('\n').trim();
}

function sanitizeLoadedDb(parsed) {
  const safe = parsed && typeof parsed === 'object' ? parsed : createDefaultDb();
  safe.config = safe.config || createDefaultDb().config;
  safe.config.feishu = safe.config.feishu || createDefaultDb().config.feishu;
  const hasFeishuCoreConfig = ['appId', 'appSecret', 'appToken', 'tableId'].every((key) =>
    String(safe.config.feishu[key] || '').trim()
  );
  if (!hasFeishuCoreConfig) {
    if (String(safe.config.feishu.baseName || '').trim() === '创意素材库') {
      safe.config.feishu.baseName = '';
    }
    if (String(safe.config.feishu.tableName || '').trim() === '素材产出表') {
      safe.config.feishu.tableName = '';
    }
  }
  const oldMapping = safe.config.feishu.fieldMapping || {};
  safe.config.feishu.fieldMapping = {
    materialField: oldMapping.materialField || '素材',
    titleField: oldMapping.titleField || '需求/备注',
    promptField: oldMapping.promptField || 'Prompt',
    notesField: oldMapping.notesField || oldMapping.titleField || '需求/备注',
    statusField: oldMapping.statusField || '状态'
  };
  safe.config.feishu.writebackFields = {
    processStatus: '工作台-处理状态',
    result: '工作台-处理结果',
    qcConclusion: '工作台-质检结论',
    qcReason: '工作台-质检原因',
    suggestion: '工作台-修改建议',
    version: '工作台-版本号',
    updatedAt: '工作台-最后更新时间',
    detailLink: '工作台-详情链接',
    ...(safe.config.feishu.writebackFields || {})
  };

  safe.config.liblib = safe.config.liblib || createDefaultDb().config.liblib;
  safe.config.liblib.workflowListPath = safe.config.liblib.workflowListPath || '/workflow/list';
  safe.config.liblib.workflowExecutePath = safe.config.liblib.workflowExecutePath || '/workflow/execute';
  safe.config.liblib.workflows = Array.isArray(safe.config.liblib.workflows) ? safe.config.liblib.workflows : [];
  safe.config.openai = {
    ...createDefaultDb().config.openai,
    ...(safe.config.openai || {})
  };

  const generationDefaults = defaultGenerationConfig();
  const incomingGeneration = safe.config.generation || {};
  const incomingProviders = incomingGeneration.providers || {};
  const incomingJimeng = incomingProviders.jimeng || {};
  const incomingFlux = incomingProviders.flux || {};

  const mergedJimeng = {
    ...generationDefaults.providers.jimeng,
    ...incomingJimeng
  };
  if (!String(mergedJimeng.label || '').trim() || ['jimeng', '即梦'].includes(String(mergedJimeng.label).trim().toLowerCase())) {
    mergedJimeng.label = generationDefaults.providers.jimeng.label;
  }
  if (!String(mergedJimeng.imagesPath || '').trim() && String(incomingJimeng.generatePath || '').trim()) {
    mergedJimeng.imagesPath = String(incomingJimeng.generatePath).trim();
  }
  const oldJimengBase = 'https://operator.las.cn-beijing.volces.com';
  const oldJimengPath = '/api/v1/online/images/generations';
  if (!String(mergedJimeng.apiKey || '').trim() && String(mergedJimeng.baseUrl || '').trim() === oldJimengBase) {
    mergedJimeng.baseUrl = generationDefaults.providers.jimeng.baseUrl;
  }
  if (!String(mergedJimeng.apiKey || '').trim() && String(mergedJimeng.imagesPath || '').trim() === oldJimengPath) {
    mergedJimeng.imagesPath = generationDefaults.providers.jimeng.imagesPath;
  }
  if (typeof mergedJimeng.optimizePrompt !== 'boolean') {
    mergedJimeng.optimizePrompt = Boolean(
      incomingJimeng.optimizePrompt ||
      (String(incomingJimeng.optimizeMode || '').trim() && String(incomingJimeng.optimizeMode).trim() !== 'off')
    );
  }
  if (!String(mergedJimeng.model || '').trim()) {
    mergedJimeng.model = generationDefaults.providers.jimeng.model;
  }
  if (!String(mergedJimeng.baseUrl || '').trim()) {
    mergedJimeng.baseUrl = '';
  }
  if (!String(mergedJimeng.imagesPath || '').trim()) {
    mergedJimeng.imagesPath = generationDefaults.providers.jimeng.imagesPath;
  }
  delete mergedJimeng.generatePath;
  delete mergedJimeng.optimizeMode;
  delete mergedJimeng.modelPath;

  const mergedFlux = {
    ...generationDefaults.providers.flux,
    ...incomingFlux
  };
  if (!String(mergedFlux.label || '').trim() || String(mergedFlux.label).trim().toLowerCase() === 'flux') {
    mergedFlux.label = generationDefaults.providers.flux.label;
  }
  if (!String(mergedFlux.modelPath || '').trim() && String(incomingFlux.generatePath || '').trim()) {
    mergedFlux.modelPath = String(incomingFlux.generatePath).trim();
  }
  if (!String(mergedFlux.modelPath || '').trim() && String(incomingFlux.model || '').trim()) {
    const modelId = String(incomingFlux.model).trim();
    mergedFlux.modelPath = modelId.startsWith('/v1/') ? modelId : `/v1/${modelId}`;
  }
  if (!String(mergedFlux.pollPath || '').trim()) {
    mergedFlux.pollPath = generationDefaults.providers.flux.pollPath;
  }
  if (!String(mergedFlux.modelPath || '').trim()) {
    mergedFlux.modelPath = generationDefaults.providers.flux.modelPath;
  }
  if (!String(mergedFlux.outputFormat || '').trim()) {
    mergedFlux.outputFormat = generationDefaults.providers.flux.outputFormat;
  }
  delete mergedFlux.generatePath;
  delete mergedFlux.imagesPath;
  delete mergedFlux.responseFormat;
  delete mergedFlux.watermark;
  delete mergedFlux.optimizePrompt;
  delete mergedFlux.optimizeMode;
  delete mergedFlux.model;

  const incomingDefaultProvider = String(incomingGeneration.defaultProvider || generationDefaults.defaultProvider).trim();
  const allowedProviders = new Set(['jimeng', 'flux']);
  const safeDefaultProvider = allowedProviders.has(incomingDefaultProvider) ? incomingDefaultProvider : generationDefaults.defaultProvider;

  safe.config.generation = {
    defaultProvider: safeDefaultProvider,
    providers: {
      jimeng: mergedJimeng,
      flux: mergedFlux
    }
  };

  const rawViews = Array.isArray(safe.feishuViews) ? safe.feishuViews : [];
  safe.feishuViews = rawViews
    .map((view) => ({
      id: String(view && view.id ? view.id : '').trim(),
      name: String(view && view.name ? view.name : '').trim()
    }))
    .filter((view) => view.id && !['view_ready', 'view_need_qc'].includes(view.id));
  if (!safe.feishuViews.length) {
    safe.feishuViews = [{ id: 'view_all', name: '全部素材', filters: {} }];
  }
  const configuredViewId = String(safe.config.feishu.viewId || 'view_all').trim() || 'view_all';
  if (!safe.feishuViews.find((view) => view.id === 'view_all')) {
    safe.feishuViews.unshift({ id: 'view_all', name: '全部素材', filters: {} });
  }
  if (configuredViewId !== 'view_all' && !safe.feishuViews.find((view) => view.id === configuredViewId)) {
    safe.feishuViews.push({ id: configuredViewId, name: `View ${configuredViewId}`, filters: {} });
  }

  // Purge historical mock/demo records and assets.
  const isMockUrl = (url) => String(url || '').startsWith('/mock/image/');
  const sourceRecords = Array.isArray(safe.sourceRecords) ? safe.sourceRecords : [];
  safe.sourceRecords = sourceRecords.filter((record) => {
    const rowUrl = String(record && record.feishuRowUrl || '');
    if (rowUrl.includes('/mock/bitable/')) return false;
    const attachments = Array.isArray(record && record.attachments) ? record.attachments : [];
    return !attachments.some((att) => isMockUrl(att && att.url));
  });

  const versions = Array.isArray(safe.versions) ? safe.versions : [];
  const validVersions = versions.filter((version) => !isMockUrl(version && version.url));
  const validVersionIds = new Set(validVersions.map((version) => version.id));
  safe.versions = validVersions;

  const assets = Array.isArray(safe.assets) ? safe.assets : [];
  safe.assets = assets.filter((asset) => validVersionIds.has(asset.currentVersionId));

  const assetIds = new Set(safe.assets.map((asset) => asset.id));
  safe.writebackLogs = (Array.isArray(safe.writebackLogs) ? safe.writebackLogs : []).filter((log) => assetIds.has(log.assetId));
  safe.batches = (Array.isArray(safe.batches) ? safe.batches : []).map((batch) => ({
    ...batch,
    assetIds: (batch.assetIds || []).filter((assetId) => assetIds.has(assetId))
  })).filter((batch) => (batch.assetIds || []).length > 0);
  const rawQcTemplates = Array.isArray(safe.qcTemplates) ? safe.qcTemplates : [];
  safe.qcTemplates = rawQcTemplates
    .filter((tpl) => tpl && tpl.id !== 'qc_incomplete_demo')
    .map((tpl, index) => {
      const nameText = String(tpl.name || '').trim();
      const ruleText = String(tpl.rules || '').trim();
      const isLegacyPreset =
        nameText === '电商主视觉质检标准（完整）' ||
        String(tpl.id || '') === 'qc_standard_default' ||
        ruleText.startsWith('清晰度要求：最低分辨率');
      return {
        id: String(tpl.id || `qc_${index + 1}`),
        name: isLegacyPreset ? '默认质检规则' : String(tpl.name || `质检规则 ${index + 1}`),
        enabled: tpl.enabled !== false,
        rules: isLegacyPreset
          ? '检查清晰度、风格一致性与合规性。不通过时请给出具体原因和2-5条修改建议。'
          : legacyQcToRules(tpl)
      };
    });
  if (!safe.qcTemplates.length) {
    safe.qcTemplates = defaultQcTemplates();
  }
  safe.processingTemplates = (Array.isArray(safe.processingTemplates) ? safe.processingTemplates : [])
    .filter((tpl) => String(tpl.templateUuid || '').trim())
    .map((tpl) => ({
      id: tpl.id,
      name: tpl.name,
      type: tpl.type || '通用',
      templateUuid: tpl.templateUuid,
      enabled: tpl.enabled !== false,
      enableComfyWorkflow: tpl.enableComfyWorkflow !== false,
      apiPath: tpl.apiPath || safe.config.liblib.workflowExecutePath || '/workflow/execute',
      inputImageParam: tpl.inputImageParam || 'image_url',
      maskParam: tpl.maskParam || 'mask_url',
      promptParam: tpl.promptParam || 'prompt',
      source: tpl.source || 'liblib',
      syncedAt: tpl.syncedAt || nowISO()
    }));

  safe.uiSettings = safe.uiSettings || {};
  const selectedBatchId = String(safe.uiSettings.selectedBatchId || '').trim();
  const hasSelectedBatch = selectedBatchId && Array.isArray(safe.batches) && safe.batches.some((batch) => String(batch.id || '') === selectedBatchId);
  if (!hasSelectedBatch) {
    safe.uiSettings.selectedBatchId = null;
  }

  return safe;
}

function loadDb() {
  ensureDir(DB_PATH);
  if (!fs.existsSync(DB_PATH)) {
    const seed = createDefaultDb();
    fs.writeFileSync(DB_PATH, JSON.stringify(seed, null, 2), 'utf8');
    return seed;
  }
  const raw = fs.readFileSync(DB_PATH, 'utf8');
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('Invalid db format');
    }
    const sanitized = sanitizeLoadedDb(parsed);
    fs.writeFileSync(DB_PATH, JSON.stringify(sanitized, null, 2), 'utf8');
    return sanitized;
  } catch (_) {
    const seed = createDefaultDb();
    fs.writeFileSync(DB_PATH, JSON.stringify(seed, null, 2), 'utf8');
    return seed;
  }
}

let dbCache = loadDb();

function saveDb(nextDb) {
  dbCache = nextDb;
  dbCache.meta = dbCache.meta || {};
  dbCache.meta.updatedAt = nowISO();
  ensureDir(DB_PATH);
  fs.writeFileSync(DB_PATH, JSON.stringify(dbCache, null, 2), 'utf8');
  return dbCache;
}

function getDb() {
  return dbCache;
}

function withDb(mutator) {
  const snapshot = deepClone(dbCache);
  const next = mutator(snapshot) || snapshot;
  saveDb(next);
  return next;
}

function resetDb() {
  const seed = createDefaultDb();
  saveDb(seed);
  return seed;
}

module.exports = {
  DB_PATH,
  getDb,
  saveDb,
  withDb,
  resetDb,
  createDefaultDb
};
