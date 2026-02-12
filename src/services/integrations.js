'use strict';

const { sleep } = require('../utils/helpers');

function normalize(str) {
  return String(str || '').trim();
}

function configuredFeishu(config) {
  const feishu = (config && config.feishu) || {};
  return Boolean(normalize(feishu.appId) && normalize(feishu.appSecret) && normalize(feishu.appToken) && normalize(feishu.tableId));
}

function configuredLiblib(config) {
  const liblib = (config && config.liblib) || {};
  return Boolean(normalize(liblib.accessKey) && normalize(liblib.secretKey) && normalize(liblib.baseUrl));
}

function configuredOpenAI(config) {
  const openai = (config && config.openai) || {};
  return Boolean(normalize(openai.apiKey));
}

const SUPPORTED_GENERATION_PROVIDERS = ['jimeng', 'flux'];

function boolWithDefault(value, fallback = true) {
  if (typeof value === 'boolean') return value;
  if (value === null || value === undefined) return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (!normalized) return fallback;
  if (['0', 'false', 'off', 'no'].includes(normalized)) return false;
  if (['1', 'true', 'on', 'yes'].includes(normalized)) return true;
  return fallback;
}

function joinUrl(baseUrl, pathText) {
  const base = normalize(baseUrl).replace(/\/$/, '');
  const path = normalize(pathText);
  if (!base) return '';
  if (!path) return base;
  if (/^https?:\/\//i.test(path)) return path;
  return `${base}${path.startsWith('/') ? '' : '/'}${path}`;
}

function splitSize(rawSize) {
  const sizeText = normalize(rawSize) || '1024x1024';
  const [wText = '', hText = ''] = sizeText.split('x');
  const width = Number(wText);
  const height = Number(hText);
  const safeWidth = Number.isFinite(width) && width > 0 ? Math.round(width) : 1024;
  const safeHeight = Number.isFinite(height) && height > 0 ? Math.round(height) : 1024;
  return { width: safeWidth, height: safeHeight, text: `${safeWidth}x${safeHeight}` };
}

function getGenerationProvider(config, providerKey) {
  const generation = (config && config.generation) || {};
  const providers = generation.providers || {};
  const key = normalize(providerKey || generation.defaultProvider || SUPPORTED_GENERATION_PROVIDERS[0]) || SUPPORTED_GENERATION_PROVIDERS[0];
  if (!SUPPORTED_GENERATION_PROVIDERS.includes(key)) {
    return null;
  }
  const provider = providers[key];
  if (!provider) {
    return null;
  }

  if (key === 'jimeng') {
    return {
      key,
      label: provider.label || '即梦 / Seedream',
      enabled: provider.enabled !== false,
      apiKey: normalize(provider.apiKey),
      baseUrl: normalize(provider.baseUrl || 'https://ark.cn-beijing.volces.com'),
      imagesPath: normalize(provider.imagesPath || provider.generatePath || '/api/v3/images/generations'),
      model: normalize(provider.model || 'doubao-seedream-4-5-251128'),
      responseFormat: normalize(provider.responseFormat || 'url') || 'url',
      watermark: boolWithDefault(provider.watermark, true),
      optimizePrompt: boolWithDefault(provider.optimizePrompt || provider.optimizeMode, false)
    };
  }

  if (key === 'flux') {
    const toleranceRaw = Number(provider.safetyTolerance);
    const tolerance = Number.isFinite(toleranceRaw) ? toleranceRaw : 2;
    return {
      key,
      label: provider.label || 'Flux',
      enabled: provider.enabled !== false,
      apiKey: normalize(provider.apiKey),
      baseUrl: normalize(provider.baseUrl || 'https://api.bfl.ai'),
      modelPath: normalize(provider.modelPath || provider.generatePath || '/v1/flux-2-pro'),
      outputFormat: normalize(provider.outputFormat || 'jpeg') || 'jpeg',
      safetyTolerance: Math.max(0, Math.min(6, tolerance)),
      pollPath: normalize(provider.pollPath || '/v1/get_result'),
      model: normalize(provider.model || provider.modelPath || '/v1/flux-2-pro')
    };
  }

  return null;
}

function generationProviderRequirements(provider) {
  if (!provider) return [];
  if (provider.key === 'jimeng') {
    return ['apiKey', 'baseUrl', 'imagesPath', 'model'];
  }
  if (provider.key === 'flux') {
    return ['apiKey', 'baseUrl', 'modelPath'];
  }
  return [];
}

function configuredGenerationProvider(config, providerKey) {
  const provider = getGenerationProvider(config, providerKey);
  if (!provider || !provider.enabled) return false;
  return generationProviderRequirements(provider).every((field) => Boolean(normalize(provider[field])));
}

async function timeoutFetch(url, options = {}, timeoutMs = 25_000) {
  if (typeof fetch !== 'function') {
    throw new Error('当前 Node 环境不支持 fetch，请升级到 Node 18+');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal
    });
    return response;
  } finally {
    clearTimeout(timer);
  }
}

function parseMaybeJSON(text) {
  try {
    return JSON.parse(text);
  } catch (_) {
    return null;
  }
}

function extractFeishuError(status, text, payload) {
  const code = payload && payload.code;
  const msg = payload && payload.msg;
  if (code || msg) {
    return `飞书接口失败：${code || status} ${msg || ''}`.trim();
  }
  return `飞书接口失败：${status} ${String(text || '').slice(0, 220)}`.trim();
}

async function fetchFeishuTenantToken(config) {
  if (!configuredFeishu(config)) {
    throw new Error('飞书未配置完整 AppID / AppSecret / AppToken / TableID');
  }

  const feishu = config.feishu;
  const url = 'https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal';
  const res = await timeoutFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      app_id: feishu.appId,
      app_secret: feishu.appSecret
    })
  }, 12_000);

  const text = await res.text().catch(() => '');
  const data = parseMaybeJSON(text) || {};
  if (!res.ok || data.code !== 0 || !data.tenant_access_token) {
    throw new Error(extractFeishuError(res.status, text, data));
  }

  return data.tenant_access_token;
}

async function feishuRequest(config, tenantToken, { method = 'GET', path, query = null, body = null, timeoutMs = 20_000 }) {
  const queryString = query ? `?${new URLSearchParams(query).toString()}` : '';
  const url = `https://open.feishu.cn${path}${queryString}`;
  const headers = {
    Authorization: `Bearer ${tenantToken}`
  };
  if (body !== null) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await timeoutFetch(url, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined
  }, timeoutMs);

  const text = await res.text().catch(() => '');
  const data = parseMaybeJSON(text) || {};
  if (!res.ok || data.code !== 0) {
    throw new Error(extractFeishuError(res.status, text, data));
  }

  return data.data || {};
}

async function fetchFeishuRecords(config, options = {}) {
  const feishu = config.feishu || {};
  const tenantToken = await fetchFeishuTenantToken(config);
  const viewId = normalize(options.viewId || feishu.viewId);
  const appToken = normalize(feishu.appToken);
  const tableId = normalize(feishu.tableId);

  const items = [];
  let pageToken = '';

  do {
    const query = {
      page_size: '200'
    };
    if (viewId) query.view_id = viewId;
    if (pageToken) query.page_token = pageToken;

    const data = await feishuRequest(config, tenantToken, {
      method: 'GET',
      path: `/open-apis/bitable/v1/apps/${encodeURIComponent(appToken)}/tables/${encodeURIComponent(tableId)}/records`,
      query
    });

    const chunk = Array.isArray(data.items) ? data.items : [];
    items.push(...chunk);
    pageToken = data.has_more ? String(data.page_token || '') : '';
  } while (pageToken && items.length < 1000);

  return items;
}

async function writebackFeishuRecord(config, payload) {
  if (!configuredFeishu(config)) {
    throw new Error('飞书未配置，无法回写');
  }

  const recordId = normalize(payload.recordId);
  if (!recordId) {
    throw new Error('飞书记录 ID 为空，无法回写');
  }

  const fields = payload.fields || {};
  const tenantToken = await fetchFeishuTenantToken(config);
  const feishu = config.feishu || {};

  await feishuRequest(config, tenantToken, {
    method: 'PUT',
    path: `/open-apis/bitable/v1/apps/${encodeURIComponent(normalize(feishu.appToken))}/tables/${encodeURIComponent(
      normalize(feishu.tableId)
    )}/records/${encodeURIComponent(recordId)}`,
    body: {
      fields
    },
    timeoutMs: 30_000
  });
}

async function testFeishuConnection(config) {
  if (!configuredFeishu(config)) {
    return {
      ok: false,
      message: '飞书未配置完整 AppID / AppSecret / AppToken / TableID'
    };
  }

  try {
    await fetchFeishuTenantToken(config);
    return {
      ok: true,
      message: '飞书连接成功'
    };
  } catch (error) {
    return {
      ok: false,
      message: error.message
    };
  }
}

async function testOpenAIConnection(config) {
  if (!configuredOpenAI(config)) {
    return {
      ok: false,
      message: 'OpenAI 未配置 API Key'
    };
  }

  const openai = config.openai;
  const baseUrl = normalize(openai.baseUrl) || 'https://api.openai.com/v1';

  try {
    const response = await timeoutFetch(`${baseUrl}/models`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${openai.apiKey}`
      }
    }, 12_000);

    if (response.status === 401) {
      return { ok: false, message: 'OpenAI 认证失败（401）' };
    }
    if (response.status === 429) {
      return { ok: false, message: 'OpenAI 触发限流（429）' };
    }
    if (!response.ok) {
      return { ok: false, message: `OpenAI 测试失败（${response.status}）` };
    }
    return { ok: true, message: 'OpenAI 可用' };
  } catch (error) {
    return {
      ok: false,
      message: `OpenAI 测试失败：${error.message}`
    };
  }
}

async function testLiblibConnection(config) {
  if (!configuredLiblib(config)) {
    return {
      ok: false,
      message: 'Liblib 未配置 AK/SK/BASE_URL'
    };
  }

  const liblib = config.liblib;
  const url = `${normalize(liblib.baseUrl).replace(/\/$/, '')}/health`;
  try {
    const response = await timeoutFetch(url, {
      method: 'GET',
      headers: {
        'X-Access-Key': liblib.accessKey,
        'X-Secret-Key': liblib.secretKey
      }
    }, 10_000);

    if (!response.ok) {
      return { ok: false, message: `Liblib 连通失败（${response.status}）` };
    }
    return { ok: true, message: 'Liblib 可用' };
  } catch (error) {
    return {
      ok: false,
      message: `Liblib 连通失败：${error.message}`
    };
  }
}

async function testGenerationProvider(config, providerKey) {
  const provider = getGenerationProvider(config, providerKey);
  if (!provider) {
    return {
      ok: false,
      message: `未知生图模型：${String(providerKey || '') || '-'}`
    };
  }
  if (!configuredGenerationProvider(config, provider.key)) {
    return {
      ok: false,
      message: `${provider.label} 配置不完整，请检查必填字段`
    };
  }

  if (provider.key === 'jimeng') {
    return testJimengProvider(provider);
  }
  if (provider.key === 'flux') {
    return testFluxProvider(provider);
  }
  return {
    ok: false,
    message: `暂不支持的生图模型：${provider.key}`
  };
}

async function testJimengProvider(provider) {
  const endpoint = joinUrl(provider.baseUrl, provider.imagesPath);
  try {
    const response = await timeoutFetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${provider.apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({})
    }, 10_000);

    if (response.status === 401 || response.status === 403) {
      return { ok: false, message: `${provider.label} 认证失败（${response.status}）` };
    }
    if (response.status === 404) {
      return { ok: false, message: `${provider.label} 接口地址无效（404）` };
    }
    if (response.status === 429) {
      return { ok: true, message: `${provider.label} 已连通（当前限流 429）` };
    }
    if (response.status >= 500) {
      return { ok: false, message: `${provider.label} 服务异常（${response.status}）` };
    }

    if (response.status >= 400) {
      return { ok: true, message: `${provider.label} 已连通（返回 ${response.status}，鉴权与接口地址可用）` };
    }
    return { ok: true, message: `${provider.label} 连接可用` };
  } catch (error) {
    return {
      ok: false,
      message: `${provider.label} 连接失败：${error.message}`
    };
  }
}

async function testFluxProvider(provider) {
  const endpoint = joinUrl(provider.baseUrl, provider.modelPath);
  try {
    const response = await timeoutFetch(endpoint, {
      method: 'POST',
      headers: {
        'x-key': provider.apiKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({})
    }, 10_000);

    if (response.status === 401 || response.status === 403) {
      return { ok: false, message: `${provider.label} 认证失败（${response.status}）` };
    }
    if (response.status === 404) {
      return { ok: false, message: `${provider.label} 接口地址无效（404）` };
    }
    if (response.status === 429) {
      return { ok: true, message: `${provider.label} 已连通（当前限流 429）` };
    }
    if (response.status >= 500) {
      return { ok: false, message: `${provider.label} 服务异常（${response.status}）` };
    }
    if (response.status >= 400) {
      return { ok: true, message: `${provider.label} 已连通（返回 ${response.status}，鉴权与接口地址可用）` };
    }

    return { ok: true, message: `${provider.label} 连接可用` };
  } catch (error) {
    return {
      ok: false,
      message: `${provider.label} 连接失败：${error.message}`
    };
  }
}

async function fetchLiblibWorkflows(config) {
  if (!configuredLiblib(config)) {
    throw new Error('Liblib 未配置 AK/SK/BASE_URL');
  }

  const liblib = config.liblib || {};
  const baseUrl = normalize(liblib.baseUrl).replace(/\/$/, '');
  const listPath = normalize(liblib.workflowListPath || '/workflow/list');
  const endpoint = `${baseUrl}${listPath.startsWith('/') ? '' : '/'}${listPath}`;

  const response = await timeoutFetch(endpoint, {
    method: 'GET',
    headers: {
      'X-Access-Key': liblib.accessKey,
      'X-Secret-Key': liblib.secretKey
    }
  }, 25_000);

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`Liblib 工作流列表获取失败：${response.status} ${text}`);
  }

  const data = await response.json().catch(() => ({}));
  const candidates =
    (Array.isArray(data.items) && data.items) ||
    (Array.isArray(data.workflows) && data.workflows) ||
    (Array.isArray(data.list) && data.list) ||
    (Array.isArray(data.data?.items) && data.data.items) ||
    (Array.isArray(data.data?.workflows) && data.data.workflows) ||
    (Array.isArray(data.data?.list) && data.data.list) ||
    [];

  const normalized = candidates
    .map((item, idx) => {
      if (!item || typeof item !== 'object') return null;
      const uuid = normalize(item.templateUuid || item.workflowUuid || item.uuid || item.id);
      if (!uuid) return null;
      const name = normalize(item.name || item.title || item.templateName || `工作流 ${idx + 1}`);
      return {
        uuid,
        name,
        inputImageParam: normalize(item.inputImageParam || item.imageParam || item.input_param || ''),
        maskParam: normalize(item.maskParam || item.mask_param || ''),
        promptParam: normalize(item.promptParam || item.prompt_param || '')
      };
    })
    .filter(Boolean);

  if (!normalized.length) {
    throw new Error('Liblib 返回为空，未发现可用工作流');
  }

  return normalized;
}

async function listOpenAIModels(config) {
  if (!configuredOpenAI(config)) {
    throw new Error('OpenAI 未配置 API Key');
  }

  const openai = config.openai || {};
  const baseUrl = normalize(openai.baseUrl) || 'https://api.openai.com/v1';
  const response = await timeoutFetch(`${baseUrl}/models`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${openai.apiKey}`
    }
  }, 15_000);

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`OpenAI 模型列表获取失败：${response.status} ${text}`);
  }

  const json = await response.json().catch(() => ({}));
  const list = Array.isArray(json.data) ? json.data : [];
  const ids = list
    .map((item) => normalize(item && item.id))
    .filter(Boolean)
    .filter((id) => /^(gpt-|o\d|o\d+-|o[34]-|omni-|text-)/i.test(id))
    .sort((a, b) => a.localeCompare(b));

  if (!ids.length) {
    throw new Error('未获取到可用 OpenAI 模型');
  }

  return ids;
}

function normalizeModelId(rawId, { ensureFluxPath = false } = {}) {
  const id = normalize(rawId);
  if (!id) return '';
  if (!ensureFluxPath) return id;
  if (/^https?:\/\//i.test(id)) return id;
  if (id.startsWith('/')) return id;
  return `/v1/${id}`;
}

function extractModelCandidates(payload, { ensureFluxPath = false } = {}) {
  const result = [];
  const seen = new Set();

  const push = (value, label = '') => {
    const normalized = normalizeModelId(value, { ensureFluxPath });
    if (!normalized || seen.has(normalized)) return;
    seen.add(normalized);
    result.push({
      value: normalized,
      label: normalize(label) || normalized
    });
  };

  const walkArray = (arr) => {
    if (!Array.isArray(arr)) return;
    arr.forEach((item) => {
      if (!item) return;
      if (typeof item === 'string') {
        push(item);
        return;
      }
      if (typeof item !== 'object') return;
      const id =
        item.id ||
        item.model ||
        item.model_id ||
        item.modelId ||
        item.name ||
        item.path ||
        item.endpoint;
      const label = item.display_name || item.displayName || item.title || item.label || item.name || '';
      push(id, label);
    });
  };

  if (!payload || typeof payload !== 'object') {
    return result;
  }

  walkArray(payload.data);
  walkArray(payload.items);
  walkArray(payload.models);
  walkArray(payload.list);
  if (payload.data && typeof payload.data === 'object') {
    walkArray(payload.data.items);
    walkArray(payload.data.models);
    walkArray(payload.data.list);
  }

  return result;
}

async function listJimengModels(provider) {
  const endpoint = joinUrl(provider.baseUrl, '/api/v3/models');
  const response = await timeoutFetch(endpoint, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${provider.apiKey}`
    }
  }, 20_000);

  if (response.status === 401 || response.status === 403) {
    throw new Error(`${provider.label} 认证失败（${response.status}）`);
  }
  if (response.status === 404) {
    throw new Error(`${provider.label} 模型列表接口不存在（404）`);
  }
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`${provider.label} 模型列表获取失败：${response.status} ${text}`);
  }

  const payload = await response.json().catch(() => ({}));
  const all = extractModelCandidates(payload);
  const imageModels = all.filter((item) => /seedream|image|vision|doubao-seedream/i.test(item.value));
  const models = imageModels.length ? imageModels : all;
  if (!models.length) {
    throw new Error(`${provider.label} 未返回可用模型`);
  }
  return models;
}

async function listFluxModels(provider) {
  const endpoints = ['/v1/models', '/models'];
  let lastError = '';

  for (const path of endpoints) {
    const endpoint = joinUrl(provider.baseUrl, path);
    try {
      const response = await timeoutFetch(endpoint, {
        method: 'GET',
        headers: {
          'x-key': provider.apiKey
        }
      }, 20_000);

      if (response.status === 401 || response.status === 403) {
        throw new Error(`${provider.label} 认证失败（${response.status}）`);
      }
      if (response.status === 404) {
        throw new Error(`${provider.label} 模型列表接口不存在（404）`);
      }
      if (!response.ok) {
        const text = await response.text().catch(() => '');
        throw new Error(`${provider.label} 模型列表获取失败：${response.status} ${text}`);
      }

      const payload = await response.json().catch(() => ({}));
      const all = extractModelCandidates(payload, { ensureFluxPath: true });
      const fluxModels = all.filter((item) => /flux/i.test(item.value));
      const models = fluxModels.length ? fluxModels : all;
      if (models.length) {
        return models;
      }
      throw new Error(`${provider.label} 未返回可用模型`);
    } catch (error) {
      lastError = String(error && error.message ? error.message : error);
    }
  }

  throw new Error(lastError || `${provider.label} 模型列表获取失败`);
}

async function listGenerationModels(config, providerKey) {
  const provider = getGenerationProvider(config, providerKey);
  if (!provider) {
    throw new Error(`未知生图模型：${String(providerKey || '') || '-'}`);
  }
  if (!provider.apiKey || !provider.baseUrl) {
    throw new Error(`${provider.label} 需先填写 API Key 与接口地址`);
  }

  if (provider.key === 'jimeng') {
    return listJimengModels(provider);
  }
  if (provider.key === 'flux') {
    return listFluxModels(provider);
  }
  throw new Error(`暂不支持的生图模型：${provider.key}`);
}

function buildQcPrompt({ asset, version, qcTemplate }) {
  const suggestionsHint = [
    '请严格返回 JSON，字段包含：conclusion, reason, suggestions, rerunSuggestion。',
    'conclusion 只能是 通过 或 打回。',
    'suggestions 必须是 2-5 条中文建议数组。'
  ].join('\n');

  const templatePart = String(qcTemplate.rules || '').trim() || '未提供具体规则';

  return `你是素材质检专家。\n素材信息：\n- 标题：${asset.title}\n- Prompt：${asset.prompt || '（空）'}\n- 素材 URL：${version.url}\n\n质检标准模板：\n${templatePart}\n\n${suggestionsHint}`;
}

function normalizeQcResult(parsed) {
  const fallback = {
    conclusion: '打回',
    reason: '质检结果解析失败',
    suggestions: ['请检查质检模板内容', '重试质检任务'],
    rerunSuggestion: '请先修正质检条件后重新执行。'
  };

  if (!parsed || typeof parsed !== 'object') {
    return fallback;
  }

  const rawConclusion = String(parsed.conclusion || '').trim();
  const conclusion = rawConclusion === '通过' ? '通过' : '打回';
  const reason = String(parsed.reason || fallback.reason).trim();
  const suggestions = Array.isArray(parsed.suggestions)
    ? parsed.suggestions.map((item) => String(item).trim()).filter(Boolean).slice(0, 5)
    : [];
  const rerunSuggestion = String(parsed.rerunSuggestion || fallback.rerunSuggestion).trim();

  return {
    conclusion,
    reason,
    suggestions: suggestions.length >= 2 ? suggestions : fallback.suggestions,
    rerunSuggestion
  };
}

async function evaluateWithOpenAI(config, payload) {
  const openai = config.openai;
  const baseUrl = normalize(openai.baseUrl) || 'https://api.openai.com/v1';
  const model = normalize(openai.model) || 'gpt-4.1-mini';

  const prompt = buildQcPrompt(payload);
  const body = {
    model,
    input: [
      {
        role: 'user',
        content: [
          {
            type: 'input_text',
            text: prompt
          }
        ]
      }
    ],
    text: {
      format: {
        type: 'json_schema',
        name: 'qc_result',
        schema: {
          type: 'object',
          properties: {
            conclusion: { type: 'string', enum: ['通过', '打回'] },
            reason: { type: 'string' },
            suggestions: {
              type: 'array',
              items: { type: 'string' },
              minItems: 2,
              maxItems: 5
            },
            rerunSuggestion: { type: 'string' }
          },
          required: ['conclusion', 'reason', 'suggestions', 'rerunSuggestion'],
          additionalProperties: false
        }
      }
    }
  };

  const response = await timeoutFetch(`${baseUrl}/responses`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${openai.apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  }, 35_000);

  if (response.status === 401) {
    throw new Error('OpenAI 401：API Key 无效');
  }
  if (response.status === 429) {
    throw new Error('OpenAI 429：请求过于频繁');
  }
  if (!response.ok) {
    const txt = await response.text().catch(() => '');
    throw new Error(`OpenAI 调用失败：${response.status} ${txt}`);
  }

  const data = await response.json();
  const text = data.output_text || '';
  const parsed = parseMaybeJSON(text);
  return normalizeQcResult(parsed);
}

async function runQc(config, payload) {
  if (!configuredOpenAI(config)) {
    throw new Error('OpenAI 未配置，请联系管理员');
  }
  return evaluateWithOpenAI(config, payload);
}

function extractImageUrls(data) {
  const candidates = [];

  const pushIfUrl = (value) => {
    const url = normalize(value);
    if (!url) return;
    if (/^https?:\/\//i.test(url) || /^data:image\//i.test(url)) {
      candidates.push(url);
    }
  };

  const fromArray = (arr) => {
    if (!Array.isArray(arr)) return;
    arr.forEach((item) => {
      if (typeof item === 'string') {
        pushIfUrl(item);
        return;
      }
      if (!item || typeof item !== 'object') return;
      pushIfUrl(item.url || item.image_url || item.output_url || item.src || item.sample || item.image);
      const b64 = normalize(item.b64_json || item.base64 || item.image_base64);
      if (b64) {
        pushIfUrl(`data:image/png;base64,${b64}`);
      }
    });
  };

  fromArray(data && data.data);
  fromArray(data && data.images);
  fromArray(data && data.output);
  fromArray(data && data.results);

  pushIfUrl(data && data.url);
  pushIfUrl(data && data.image_url);
  pushIfUrl(data && data.outputUrl);
  pushIfUrl(data && data.data && data.data.url);
  pushIfUrl(data && data.result && data.result.url);
  pushIfUrl(data && data.result && data.result.sample);
  pushIfUrl(data && data.result && data.result.image);
  pushIfUrl(data && data.sample);

  return [...new Set(candidates)];
}

async function runModelGeneration(config, payload) {
  const provider = getGenerationProvider(config, payload.provider);
  if (!provider) {
    throw new Error('未找到生图模型');
  }
  if (!provider.enabled) {
    throw new Error(`${provider.label} 未启用`);
  }
  if (!configuredGenerationProvider(config, provider.key)) {
    throw new Error(`${provider.label} 配置不完整，请检查必填字段`);
  }

  const prompt = normalize(payload.prompt);
  if (!prompt) {
    throw new Error('Prompt 不能为空');
  }

  if (provider.key === 'jimeng') {
    return runJimengGeneration(provider, payload);
  }
  if (provider.key === 'flux') {
    return runFluxGeneration(provider, payload);
  }

  throw new Error(`暂不支持的生图模型：${provider.key}`);
}

function parseProviderError(provider, response, text) {
  if (response.status === 401 || response.status === 403) {
    return `${provider.label} 认证失败（${response.status}）`;
  }
  if (response.status === 404) {
    return `${provider.label} 接口地址无效（404）`;
  }
  if (response.status === 429) {
    return `${provider.label} 触发限流（429）`;
  }
  return `${provider.label} 调用失败：${response.status} ${text}`;
}

async function runJimengGeneration(provider, payload) {
  const prompt = normalize(payload.prompt);
  const count = Math.max(1, Math.min(4, Number(payload.count) || 1));
  const { text: sizeText } = splitSize(payload.size);
  const endpoint = joinUrl(provider.baseUrl, provider.imagesPath);

  const body = {
    model: provider.model,
    prompt,
    size: sizeText,
    response_format: provider.responseFormat === 'b64_json' ? 'b64_json' : 'url',
    max_images: count,
    watermark: provider.watermark
  };
  if (count > 1) {
    body.sequential_image_generation = true;
  }
  if (provider.optimizePrompt) {
    body.optimize_prompt_options = {};
  }

  const startedAt = Date.now();
  const response = await timeoutFetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${provider.apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  }, 95_000);

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(parseProviderError(provider, response, text));
  }

  const data = await response.json().catch(() => ({}));
  const imageUrls = extractImageUrls(data);
  if (!imageUrls.length) {
    throw new Error(`${provider.label} 未返回可用图片地址`);
  }

  return {
    provider: provider.key,
    providerLabel: provider.label,
    model: provider.model,
    imageUrls,
    durationMs: Date.now() - startedAt,
    raw: data
  };
}

function fluxPendingStatus(data) {
  const raw = normalize((data && (data.status || data.state || data.task_status || data.result?.status)) || '').toLowerCase();
  if (!raw) return false;
  return ['pending', 'processing', 'running', 'queued', 'submitted', 'created', 'in_progress'].includes(raw);
}

function resolveFluxPollingUrl(provider, initData) {
  const direct = normalize(initData && (initData.polling_url || initData.result_url || initData.poll_url));
  if (direct) {
    return /^https?:\/\//i.test(direct) ? direct : joinUrl(provider.baseUrl, direct);
  }
  const jobId = normalize(initData && (initData.id || initData.request_id || initData.task_id));
  if (!jobId) return '';
  const pollPath = normalize(provider.pollPath || '/v1/get_result');
  const basePath = pollPath.includes('?') ? pollPath : `${pollPath}?id=${encodeURIComponent(jobId)}`;
  return joinUrl(provider.baseUrl, basePath);
}

async function pollFluxResult(provider, initialData, timeoutMs = 150_000) {
  const pollingUrl = resolveFluxPollingUrl(provider, initialData);
  if (!pollingUrl) {
    return extractImageUrls(initialData);
  }

  const startedAt = Date.now();
  let lastText = '';

  while (Date.now() - startedAt < timeoutMs) {
    const response = await timeoutFetch(pollingUrl, {
      method: 'GET',
      headers: {
        'x-key': provider.apiKey
      }
    }, 35_000);

    if (response.status === 401 || response.status === 403) {
      throw new Error(`${provider.label} 轮询认证失败（${response.status}）`);
    }
    if (response.status === 429 || response.status === 202) {
      await sleep(1200);
      continue;
    }
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`${provider.label} 轮询失败：${response.status} ${text}`);
    }

    const text = await response.text().catch(() => '');
    lastText = text;
    const data = parseMaybeJSON(text) || {};
    const urls = extractImageUrls(data);
    if (urls.length) return urls;

    const errMsg = normalize(data.error || data.message || data.msg || data.result?.error || data.result?.message);
    if (errMsg) {
      throw new Error(`${provider.label} 返回错误：${errMsg}`);
    }
    if (fluxPendingStatus(data)) {
      await sleep(1300);
      continue;
    }
    await sleep(1300);
  }

  throw new Error(`${provider.label} 轮询超时：${lastText.slice(0, 200)}`);
}

async function runFluxGeneration(provider, payload) {
  const prompt = normalize(payload.prompt);
  const count = Math.max(1, Math.min(4, Number(payload.count) || 1));
  const { width, height } = splitSize(payload.size);
  const endpoint = joinUrl(provider.baseUrl, provider.modelPath);
  const startedAt = Date.now();

  const imageUrls = [];
  for (let i = 0; i < count; i += 1) {
    const body = {
      prompt,
      width,
      height,
      output_format: provider.outputFormat || 'jpeg',
      safety_tolerance: provider.safetyTolerance
    };

    const response = await timeoutFetch(endpoint, {
      method: 'POST',
      headers: {
        'x-key': provider.apiKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    }, 95_000);

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(parseProviderError(provider, response, text));
    }

    const data = await response.json().catch(() => ({}));
    const directUrls = extractImageUrls(data);
    if (directUrls.length) {
      imageUrls.push(...directUrls.slice(0, 1));
      continue;
    }

    const polledUrls = await pollFluxResult(provider, data);
    if (!polledUrls.length) {
      throw new Error(`${provider.label} 未返回可用图片地址`);
    }
    imageUrls.push(polledUrls[0]);
  }

  return {
    provider: provider.key,
    providerLabel: provider.label,
    model: provider.modelPath || provider.model,
    imageUrls: [...new Set(imageUrls)],
    durationMs: Date.now() - startedAt,
    raw: {
      count: imageUrls.length
    }
  };
}

function mapProcessError(error) {
  const message = String((error && error.message) || error || '');
  if (/mask/i.test(message)) {
    return '参数不符合要求：请检查【重绘区域】';
  }
  if (/429|rate|频繁/i.test(message)) {
    return '处理服务繁忙：已触发限流，请稍后重试';
  }
  if (/audit|moderation|合规|safety/i.test(message)) {
    return '内容审核未通过：请更换素材或调整描述';
  }
  return `处理失败：${message || '未知错误'}`;
}

async function runLiblibWorkflow(config, payload) {
  const { template, params, useComfyWorkflow, fallbackInputUrl } = payload;

  if (useComfyWorkflow === false || template.enableComfyWorkflow === false) {
    if (!fallbackInputUrl) {
      throw new Error('ComfyUI 已关闭且无可用素材地址');
    }
    await sleep(80);
    return {
      outputUrl: fallbackInputUrl,
      durationMs: 0,
      raw: {
        mode: 'comfy-bypassed'
      }
    };
  }

  if (!configuredLiblib(config)) {
    throw new Error('Liblib 未配置，无法执行工作流');
  }
  if (!template.templateUuid) {
    throw new Error('工作流模板未配置 templateUuid');
  }

  const liblib = config.liblib;
  const baseUrl = normalize(liblib.baseUrl).replace(/\/$/, '');
  const apiPath = normalize(template.apiPath || '/workflow/execute');
  const endpoint = `${baseUrl}${apiPath.startsWith('/') ? '' : '/'}${apiPath}`;

  const requestBody = {
    templateUuid: template.templateUuid,
    workflowType: template.type,
    params
  };

  const startedAt = Date.now();
  const response = await timeoutFetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Access-Key': liblib.accessKey,
      'X-Secret-Key': liblib.secretKey
    },
    body: JSON.stringify(requestBody)
  }, 45_000);

  if (response.status === 429) {
    throw new Error('429');
  }
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`Liblib ${response.status}: ${text}`);
  }

  const data = await response.json().catch(() => ({}));
  const outputUrl = data.outputUrl || data.image_url || data.data?.output_url;
  if (!outputUrl) {
    throw new Error('Liblib 未返回 outputUrl');
  }

  return {
    outputUrl,
    durationMs: Date.now() - startedAt,
    raw: data
  };
}

module.exports = {
  configuredFeishu,
  configuredLiblib,
  configuredOpenAI,
  configuredGenerationProvider,
  testFeishuConnection,
  testOpenAIConnection,
  testLiblibConnection,
  testGenerationProvider,
  fetchLiblibWorkflows,
  listGenerationModels,
  listOpenAIModels,
  fetchFeishuRecords,
  writebackFeishuRecord,
  runQc,
  runModelGeneration,
  runLiblibWorkflow,
  mapProcessError
};
