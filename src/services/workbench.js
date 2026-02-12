'use strict';

const { id, nowISO, sleep, deepClone } = require('../utils/helpers');
const {
  getDb,
  withDb
} = require('../utils/store');
const {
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
} = require('./integrations');

const PROCESS_STATUS = ['未处理', '排队中', '执行中', '审核中', '已完成', '失败'];
const QC_STATUS = ['未质检', '质检中', '通过', '打回', '质检失败'];
const DEFAULT_WRITEBACK_FIELDS = {
  processStatus: '工作台-处理状态',
  result: '工作台-处理结果',
  qcConclusion: '工作台-质检结论',
  qcReason: '工作台-质检原因',
  suggestion: '工作台-修改建议',
  version: '工作台-版本号',
  updatedAt: '工作台-最后更新时间',
  detailLink: '工作台-详情链接'
};

function uniqueById(items) {
  const seen = new Set();
  const result = [];
  for (const item of items) {
    if (!item || !item.id || seen.has(item.id)) continue;
    seen.add(item.id);
    result.push(item);
  }
  return result;
}

function isQcTemplateComplete(template) {
  if (!template) return false;
  return Boolean(String(template.rules || '').trim());
}

function summarizeBatch(batch, db) {
  const assets = db.assets.filter((asset) => asset.batchId === batch.id);
  const summary = {
    total: assets.length,
    completed: assets.filter((asset) => asset.processStatus === '已完成').length,
    failed: assets.filter((asset) => asset.processStatus === '失败').length,
    rejected: assets.filter((asset) => asset.qcStatus === '打回').length,
    pendingQc: assets.filter((asset) => asset.qcStatus === '未质检' || asset.qcStatus === '质检中').length
  };

  return {
    ...batch,
    summary
  };
}

function pickMainResult(asset, db) {
  const version = db.versions.find((v) => v.id === asset.currentVersionId);
  return version ? version.url : '';
}

function summarizeGenerationProviders(config) {
  const generation = (config && config.generation) || {};
  const providers = generation.providers || {};
  const fallbackLabels = {
    jimeng: '即梦 / Seedream',
    flux: 'Flux'
  };
  const keys = Object.keys(providers).filter((key) => ['jimeng', 'flux'].includes(key));
  if (!keys.length) {
    keys.push('jimeng', 'flux');
  }
  return keys.map((key) => {
    const item = providers[key] || {};
    const model =
      key === 'jimeng'
        ? String(item.model || 'doubao-seedream-4-5-251128')
        : String(item.modelPath || item.model || '/v1/flux-2-pro');
    return {
      key,
      label: item.label || fallbackLabels[key] || key,
      enabled: item.enabled !== false,
      configured: configuredGenerationProvider(config, key),
      model,
      baseUrl: String(item.baseUrl || '')
    };
  });
}

class WorkbenchService {
  constructor(jobManager) {
    this.jobs = jobManager;
  }

  getBootstrap() {
    const db = getDb();
    const generationProviders = summarizeGenerationProviders(db.config);
    const providerKeys = generationProviders.map((item) => item.key);
    const configuredDefaultProvider = String(db.config?.generation?.defaultProvider || '').trim();
    const defaultProvider = providerKeys.includes(configuredDefaultProvider)
      ? configuredDefaultProvider
      : providerKeys[0] || 'jimeng';
    const batches = db.batches.map((batch) => summarizeBatch(batch, db));
    const qcTemplates = db.qcTemplates.map((template) => ({
      ...template,
      complete: isQcTemplateComplete(template)
    }));

    return {
      time: nowISO(),
      statusMeta: {
        process: PROCESS_STATUS,
        qc: QC_STATUS
      },
      configStatus: {
        feishu: {
          configured: configuredFeishu(db.config),
          baseName: db.config.feishu.baseName,
          tableName: db.config.feishu.tableName,
          viewId: db.config.feishu.viewId
        },
        liblib: {
          configured: configuredLiblib(db.config)
        },
        openai: {
          configured: configuredOpenAI(db.config)
        },
        generation: {
          providers: generationProviders
        }
      },
      generation: {
        defaultProvider,
        providers: generationProviders,
        sizeOptions: ['1024x1024', '768x1024', '1024x768', '1536x1024', '1024x1536']
      },
      feishuViews: deepClone(db.feishuViews),
      batches,
      processingTemplates: db.processingTemplates.map((item) => this._normalizeProcessingTemplate(deepClone(item))),
      qcTemplates,
      config: deepClone(db.config),
      uiSettings: deepClone(db.uiSettings)
    };
  }

  _textField(value) {
    if (value === null || value === undefined) return '';
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      return String(value);
    }
    if (Array.isArray(value)) {
      return value
        .map((item) => {
          if (item === null || item === undefined) return '';
          if (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean') return String(item);
          if (typeof item === 'object') {
            if (item.text) return String(item.text);
            if (item.name) return String(item.name);
          }
          return '';
        })
        .filter(Boolean)
        .join(' ');
    }
    if (typeof value === 'object') {
      if (value.text) return String(value.text);
      if (value.name) return String(value.name);
    }
    return '';
  }

  _normalizeFeishuAttachments(value) {
    if (!Array.isArray(value)) return [];
    return value
      .map((item, idx) => {
        if (!item || typeof item !== 'object') return null;
        const token = String(item.file_token || item.token || item.id || '').trim();
        const url = String(item.tmp_url || item.url || item.download_url || item.preview_url || '').trim();
        const thumbUrl = String(item.thumb_url || url || '').trim();
        if (!token && !url) return null;
        return {
          token: token || `att_${idx}`,
          name: String(item.name || `素材_${idx + 1}`),
          type: String(item.type || 'image'),
          url,
          thumbUrl
        };
      })
      .filter(Boolean);
  }

  _normalizeFeishuRecord(rawItem, config, options = {}) {
    const feishu = config.feishu || {};
    const mapping = feishu.fieldMapping || {};
    const fields = (rawItem && rawItem.fields) || {};

    const materialField = mapping.materialField || '素材';
    const titleField = mapping.titleField || '需求/备注';
    const promptField = mapping.promptField || 'Prompt';
    const notesField = mapping.notesField || titleField;
    const statusField = mapping.statusField || '状态';

    const attachments = this._normalizeFeishuAttachments(fields[materialField]);
    const recordId = String(rawItem.record_id || rawItem.id || '').trim();
    if (!recordId) return null;

    const title = this._textField(fields[titleField]).trim();
    const prompt = this._textField(fields[promptField]).trim();
    const notes = this._textField(fields[notesField]).trim();
    const status = this._textField(fields[statusField]).trim() || '已生成';
    const modifiedRaw = rawItem.last_modified_time || rawItem.updated_at || '';
    let updatedAt = nowISO();
    if (modifiedRaw) {
      const asNumber = Number(modifiedRaw);
      if (!Number.isNaN(asNumber) && asNumber > 0) {
        updatedAt = new Date(asNumber).toISOString();
      } else {
        const parsed = new Date(String(modifiedRaw));
        if (!Number.isNaN(parsed.getTime())) {
          updatedAt = parsed.toISOString();
        }
      }
    }
    const appToken = String(feishu.appToken || '').trim();
    const tableId = String(feishu.tableId || '').trim();

    return {
      id: recordId,
      title: title || notes || `飞书记录 ${recordId.slice(0, 6)}`,
      prompt,
      notes,
      status,
      attachments,
      updatedAt,
      feishuRowUrl: `https://open.feishu.cn/open-apis/bitable/v1/apps/${encodeURIComponent(appToken)}/tables/${encodeURIComponent(
        tableId
      )}/records/${encodeURIComponent(recordId)}`,
      viewId: options.viewId || feishu.viewId || 'view_all'
    };
  }

  async syncFeishuRecords(options = {}) {
    const db = getDb();
    if (!configuredFeishu(db.config)) {
      throw new Error('请先在系统配置完成飞书连接');
    }

    const rawItems = await fetchFeishuRecords(db.config, {
      viewId: options.viewId || db.config.feishu.viewId || ''
    });

    const normalized = rawItems
      .map((item) => this._normalizeFeishuRecord(item, db.config, options))
      .filter((item) => item && item.attachments.length > 0);

    withDb((draft) => {
      const previous = new Map((draft.sourceRecords || []).map((record) => [record.id, record]));
      const activeViewId = String(options.viewId || draft.config?.feishu?.viewId || 'view_all').trim() || 'view_all';
      draft.sourceRecords = normalized.map((record) => {
        const old = previous.get(record.id) || {};
        return {
          ...record,
          workbenchImportStatus: old.workbenchImportStatus || '未导入',
          workbenchProcessStatus: old.workbenchProcessStatus || '未处理',
          workbenchResult: old.workbenchResult || '',
          workbenchQcConclusion: old.workbenchQcConclusion || '未质检',
          workbenchQcReason: old.workbenchQcReason || '',
          workbenchSuggestions: old.workbenchSuggestions || '',
          workbenchVersion: old.workbenchVersion || '',
          workbenchUpdatedAt: old.workbenchUpdatedAt || '',
          workbenchDetailLink: old.workbenchDetailLink || ''
        };
      });
      draft.feishuViews = [{ id: 'view_all', name: '全部素材', filters: {} }];
      if (activeViewId !== 'view_all') {
        draft.feishuViews.push({ id: activeViewId, name: `View ${activeViewId}`, filters: {} });
      }
      return draft;
    });

    return {
      count: normalized.length
    };
  }

  _inferWorkflowType(name) {
    const text = String(name || '');
    if (/inpaint|重绘|局部/i.test(text)) return '局部重绘';
    if (/upscale|放大|超分|enhance/i.test(text)) return '放大';
    return '通用';
  }

  async syncLiblibWorkflows() {
    const db = getDb();
    const workflows = await fetchLiblibWorkflows(db.config);
    const executePath = String(db.config?.liblib?.workflowExecutePath || '/workflow/execute');

    const templates = workflows.map((workflow, index) => {
      const safeId = String(workflow.uuid).replace(/[^a-zA-Z0-9_-]/g, '_');
      return {
        id: `wf_${safeId}`,
        name: workflow.name || `工作流 ${index + 1}`,
        type: this._inferWorkflowType(workflow.name),
        templateUuid: workflow.uuid,
        enabled: true,
        enableComfyWorkflow: true,
        apiPath: executePath,
        inputImageParam: workflow.inputImageParam || 'image_url',
        maskParam: workflow.maskParam || 'mask_url',
        promptParam: workflow.promptParam || 'prompt',
        source: 'liblib',
        syncedAt: nowISO()
      };
    });

    withDb((draft) => {
      draft.processingTemplates = templates;
      draft.config.liblib = {
        ...draft.config.liblib,
        workflows: workflows.map((wf) => ({
          uuid: wf.uuid,
          name: wf.name
        }))
      };
      return draft;
    });

    return {
      count: templates.length,
      workflows: templates
    };
  }

  listFeishuRecords(filters = {}) {
    const db = getDb();
    let records = db.sourceRecords.slice();

    if (filters.viewId && filters.viewId !== 'view_all') {
      records = records.filter((record) => String(record.viewId || '') === filters.viewId);
    }

    if (filters.keyword) {
      const kw = String(filters.keyword).toLowerCase();
      records = records.filter((record) => {
        return [record.prompt, record.notes, record.title].join(' ').toLowerCase().includes(kw);
      });
    }

    if (filters.status) {
      records = records.filter((record) => record.status === filters.status);
    }

    if (filters.workbenchImportStatus) {
      records = records.filter((record) => record.workbenchImportStatus === filters.workbenchImportStatus);
    }

    if (filters.workbenchProcessStatus) {
      records = records.filter((record) => record.workbenchProcessStatus === filters.workbenchProcessStatus);
    }

    records.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

    return records;
  }

  listBatches() {
    const db = getDb();
    return db.batches.map((batch) => summarizeBatch(batch, db));
  }

  getBatch(batchId, filters = {}) {
    const db = getDb();
    const batch = db.batches.find((item) => item.id === batchId);
    if (!batch) {
      throw new Error('批次不存在');
    }

    let assets = db.assets.filter((asset) => asset.batchId === batchId);

    if (filters.processStatus) {
      assets = assets.filter((asset) => asset.processStatus === filters.processStatus);
    }
    if (filters.qcStatus) {
      assets = assets.filter((asset) => asset.qcStatus === filters.qcStatus);
    }
    if (filters.onlyRejected === '1') {
      assets = assets.filter((asset) => asset.qcStatus === '打回');
    }
    if (filters.onlyFailed === '1') {
      assets = assets.filter((asset) => asset.processStatus === '失败');
    }

    const withVersion = assets.map((asset) => {
      const version = db.versions.find((item) => item.id === asset.currentVersionId) || null;
      return {
        ...asset,
        currentVersion: version
      };
    });

    return {
      batch: summarizeBatch(batch, db),
      assets: withVersion,
      processingTemplates: db.processingTemplates.map((item) => this._normalizeProcessingTemplate(deepClone(item))),
      qcTemplates: db.qcTemplates.map((template) => ({
        ...template,
        complete: isQcTemplateComplete(template)
      })),
      gate: {
        openaiReady: configuredOpenAI(db.config)
      }
    };
  }

  getAssetDetail(assetId) {
    const db = getDb();
    const asset = db.assets.find((item) => item.id === assetId);
    if (!asset) {
      throw new Error('素材不存在');
    }

    const versions = db.versions
      .filter((version) => version.assetId === assetId)
      .sort((a, b) => a.index - b.index);

    const writebacks = db.writebackLogs
      .filter((item) => item.assetId === assetId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    return {
      asset,
      versions,
      writebacks,
      processingTemplates: db.processingTemplates.map((item) => this._normalizeProcessingTemplate(deepClone(item))),
      qcTemplates: db.qcTemplates.map((template) => ({
        ...template,
        complete: isQcTemplateComplete(template)
      })),
      gate: {
        openaiReady: configuredOpenAI(db.config)
      }
    };
  }

  createImportJob(recordIds, options = {}) {
    const selectedIds = Array.from(new Set((recordIds || []).map((idValue) => String(idValue))));
    if (selectedIds.length === 0) {
      throw new Error('请先选择要导入的飞书记录');
    }

    const db = getDb();
    const records = db.sourceRecords.filter((record) => selectedIds.includes(record.id));
    if (records.length === 0) {
      throw new Error('未找到可导入记录');
    }

    const batchId = id('batch');
    const date = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const batchName = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} 飞书导入批次 #${String(db.batches.length + 1).padStart(3, '0')}`;

    withDb((draft) => {
      draft.batches.unshift({
        id: batchId,
        name: batchName,
        source: 'feishu',
        createdAt: nowISO(),
        updatedAt: nowISO(),
        recordCount: records.length,
        assetIds: [],
        importResult: {
          success: 0,
          failed: 0
        }
      });
      draft.uiSettings.selectedBatchId = batchId;
      return draft;
    });

    const job = this.jobs.create('import', {
      recordIds: selectedIds,
      viewId: options.viewId || 'view_all',
      batchId
    });

    this.jobs.run(job.id, async () => {
      const total = records.length;
      let success = 0;
      let failed = 0;

      for (let i = 0; i < records.length; i += 1) {
        const record = records[i];

        this.jobs.log(job.id, `[${i + 1}/${total}] 读取记录：${record.title}`);
        await sleep(120);

        try {
          this.jobs.log(job.id, `[${i + 1}/${total}] 校验素材链接`);
          const firstAttachment = (record.attachments || [])[0];
          if (!firstAttachment || !firstAttachment.url) {
            throw new Error('素材缺少可用 URL，请在飞书中重新上传后同步');
          }

          success += 1;
          withDb((draft) => {
            const source = draft.sourceRecords.find((item) => item.id === record.id);
            if (!source) return draft;

            const assetId = id('asset');
            const versionId = id('ver');
            const createdAt = nowISO();
            const initialUrl = firstAttachment.url;

            const version = {
              id: versionId,
              assetId,
              index: 1,
              label: 'V1',
              type: '原始',
              mediaType: 'image',
              url: initialUrl,
              maskUrl: '',
              templateId: '',
              templateName: '原始导入',
              params: {},
              paramsSummary: '飞书素材导入',
              status: '已完成',
              durationMs: 0,
              createdAt,
              updatedAt: createdAt,
              processLog: {
                status: '已完成',
                message: '导入成功'
              },
              qcResult: null
            };

            const detailLink = `/index.html#page=batch&batchId=${batchId}&assetId=${assetId}`;
            const asset = {
              id: assetId,
              batchId,
              sourceRecordId: source.id,
              title: source.title,
              prompt: source.prompt,
              notes: source.notes,
              feishuRowUrl: source.feishuRowUrl,
              attachments: deepClone(source.attachments),
              importStatus: '已导入',
              processStatus: '未处理',
              qcStatus: '未质检',
              qcConclusion: '未质检',
              qcReason: '',
              qcSuggestions: [],
              qcRerunSuggestion: '',
              currentVersionId: versionId,
              versionCount: 1,
              versionLabel: 'V1',
              resultUrl: initialUrl,
              detailLink,
              processingLogs: [
                {
                  id: id('plog'),
                  type: '导入',
                  templateName: '飞书导入',
                  paramsSummary: '读取记录 -> 建立素材版本',
                  durationMs: 0,
                  status: '已完成',
                  createdAt
                }
              ],
              qcLogs: [],
              writebackLogs: [],
              lastTemplateId: '',
              lastTemplateType: '',
              lastParams: {},
              updatedAt: createdAt,
              createdAt
            };

            draft.assets.push(asset);
            draft.versions.push(version);

            source.workbenchImportStatus = '已导入';
            source.workbenchProcessStatus = '未处理';
            source.workbenchQcConclusion = '未质检';
            source.workbenchQcReason = '';
            source.workbenchSuggestions = '';
            source.workbenchVersion = 'V1';
            source.workbenchResult = initialUrl;
            source.workbenchDetailLink = detailLink;
            source.workbenchUpdatedAt = createdAt;

            const batch = draft.batches.find((item) => item.id === batchId);
            if (batch) {
              batch.assetIds.push(assetId);
              batch.importResult.success = success;
              batch.updatedAt = createdAt;
            }
            return draft;
          });

          this.jobs.log(job.id, `${record.title} 已导入`, 'success');
        } catch (error) {
          failed += 1;
          const message = String(error.message || '导入失败');
          withDb((draft) => {
            const source = draft.sourceRecords.find((item) => item.id === record.id);
            if (source) {
              source.workbenchImportStatus = '导入失败';
              source.workbenchUpdatedAt = nowISO();
              source.workbenchQcReason = message;
            }
            const batch = draft.batches.find((item) => item.id === batchId);
            if (batch) {
              batch.importResult.failed = failed;
              batch.updatedAt = nowISO();
            }
            return draft;
          });
          this.jobs.log(job.id, `${record.title} 导入失败：${message}`, 'error');
        }

        this.jobs.setProgress(job.id, ((i + 1) / total) * 100);
      }

      withDb((draft) => {
        const batch = draft.batches.find((item) => item.id === batchId);
        if (batch) {
          batch.importResult.success = success;
          batch.importResult.failed = failed;
          batch.updatedAt = nowISO();
        }
        return draft;
      });

      this.jobs.complete(job.id, {
        batchId,
        success,
        failed
      });
      this.jobs.log(job.id, `导入完成：成功 ${success}，失败 ${failed}`, 'success');
    });

    return job;
  }

  createGenerationJob(payload = {}) {
    const prompt = String(payload.prompt || '').trim();
    if (!prompt) {
      throw new Error('请输入生图提示词 Prompt');
    }

    const db = getDb();
    const providerKey = String(payload.provider || db.config?.generation?.defaultProvider || 'jimeng').trim() || 'jimeng';
    const providerMeta = summarizeGenerationProviders(db.config).find((item) => item.key === providerKey);
    if (!providerMeta) {
      throw new Error('未找到可用生图模型');
    }
    if (!providerMeta.configured) {
      throw new Error(`${providerMeta.label} 未完成配置，请先到系统配置连接`);
    }

    const date = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const modelBatchCount = db.batches.filter((batch) => batch.source === 'model').length;
    const batchId = id('batch');
    const batchName = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} AI 生图批次 #${String(
      modelBatchCount + 1
    ).padStart(3, '0')}`;

    withDb((draft) => {
      draft.batches.unshift({
        id: batchId,
        name: batchName,
        source: 'model',
        createdAt: nowISO(),
        updatedAt: nowISO(),
        recordCount: 0,
        assetIds: [],
        importResult: {
          success: 0,
          failed: 0
        }
      });
      draft.uiSettings.selectedBatchId = batchId;
      return draft;
    });

    const job = this.jobs.create('generate', {
      provider: providerKey,
      prompt,
      size: String(payload.size || '1024x1024'),
      count: Number(payload.count || 1),
      batchId
    });

    this.jobs.run(job.id, async () => {
      this.jobs.log(job.id, '初始化生图任务');
      this.jobs.setProgress(job.id, 8);

      const result = await runModelGeneration(getDb().config, {
        provider: providerKey,
        prompt,
        size: payload.size || '1024x1024',
        count: payload.count || 1
      });

      this.jobs.log(job.id, `模型返回 ${result.imageUrls.length} 张图片`);
      this.jobs.setProgress(job.id, 72);

      const titleSeed = String(payload.title || prompt).trim() || 'AI 生图';
      const generatedAt = nowISO();
      withDb((draft) => {
        const batch = draft.batches.find((item) => item.id === batchId);
        if (!batch) return draft;

        result.imageUrls.forEach((url, index) => {
          const assetId = id('asset');
          const versionId = id('ver');
          const safeTitle = result.imageUrls.length > 1 ? `${titleSeed} #${index + 1}` : titleSeed;
          const detailLink = `/index.html#page=batch&batchId=${batchId}&assetId=${assetId}`;

          draft.versions.push({
            id: versionId,
            assetId,
            index: 1,
            label: 'V1',
            type: '生图',
            mediaType: 'image',
            url,
            maskUrl: '',
            templateId: '',
            templateName: `${result.providerLabel} 生图`,
            params: {
              provider: result.provider,
              model: result.model || '',
              size: String(payload.size || '1024x1024')
            },
            paramsSummary: `${result.providerLabel}${result.model ? ` / ${result.model}` : ''}`,
            status: '已完成',
            durationMs: result.durationMs,
            createdAt: generatedAt,
            updatedAt: generatedAt,
            processLog: {
              status: '已完成',
              message: `耗时 ${result.durationMs}ms`
            },
            qcResult: null
          });

          draft.assets.push({
            id: assetId,
            batchId,
            sourceRecordId: '',
            sourceType: 'model',
            title: safeTitle,
            prompt,
            notes: '',
            status: '已处理',
            processStatus: '已完成',
            qcStatus: '未质检',
            qcConclusion: '未质检',
            qcReason: '',
            qcSuggestions: [],
            currentVersionId: versionId,
            resultUrl: url,
            versionCount: 1,
            versionLabel: 'V1',
            detailLink,
            feishuRowUrl: '',
            provider: result.provider,
            providerLabel: result.providerLabel,
            model: result.model || '',
            lastTemplateId: '',
            lastTemplateType: '生图',
            lastParams: {
              provider: result.provider,
              size: String(payload.size || '1024x1024'),
              count: Number(payload.count || 1)
            },
            lastMaskUrl: '',
            processingLogs: [
              {
                id: id('plog'),
                type: '生图',
                templateName: `${result.providerLabel} 生图`,
                paramsSummary: JSON.stringify({
                  model: result.model || '',
                  size: String(payload.size || '1024x1024')
                }),
                durationMs: result.durationMs,
                status: '已完成',
                createdAt: generatedAt
              }
            ],
            qcLogs: [],
            writebackLogs: [],
            createdAt: generatedAt,
            updatedAt: generatedAt
          });

          batch.assetIds.push(assetId);
        });

        batch.recordCount = batch.assetIds.length;
        batch.importResult = {
          success: batch.assetIds.length,
          failed: 0
        };
        batch.updatedAt = generatedAt;
        return draft;
      });

      this.jobs.setProgress(job.id, 100);
      this.jobs.complete(job.id, {
        batchId,
        generated: result.imageUrls.length,
        provider: result.provider,
        providerLabel: result.providerLabel
      });
      this.jobs.log(job.id, `生图完成：${result.imageUrls.length} 张`, 'success');
    });

    return job;
  }

  _getTemplateById(templateId) {
    const db = getDb();
    const template = db.processingTemplates.find((item) => item.id === templateId && item.enabled);
    if (!template) {
      throw new Error('处理模板不存在或未启用');
    }
    return this._normalizeProcessingTemplate(template);
  }

  _normalizeProcessingTemplate(template) {
    const merged = {
      ...template
    };

    merged.enableComfyWorkflow = merged.enableComfyWorkflow !== false;
    merged.apiPath = merged.apiPath || '/workflow/execute';
    merged.inputImageParam = merged.inputImageParam || 'image_url';
    merged.maskParam = merged.maskParam || 'mask_url';
    merged.promptParam = merged.promptParam || 'prompt';

    // Backward compatibility for old schema/mapping/defaults templates.
    if ((!merged.inputImageParam || merged.inputImageParam === 'image_url') && merged.mapping && merged.mapping.image_url) {
      merged.inputImageParam = merged.mapping.image_url;
    }
    if ((!merged.maskParam || merged.maskParam === 'mask_url') && merged.mapping && merged.mapping.mask_url) {
      merged.maskParam = merged.mapping.mask_url;
    }
    if ((!merged.promptParam || merged.promptParam === 'prompt') && merged.mapping && merged.mapping.prompt) {
      merged.promptParam = merged.mapping.prompt;
    }

    delete merged.schema;
    delete merged.mapping;
    delete merged.defaults;

    return merged;
  }

  _buildWorkflowParams(template, runtimeAsset, latestVersion, incoming = {}) {
    const params = {};
    const inputImageUrl = latestVersion ? latestVersion.url : '';
    const inputImageParam = template.inputImageParam || 'image_url';
    if (inputImageUrl) {
      params[inputImageParam] = inputImageUrl;
    }

    const promptParam = template.promptParam || 'prompt';
    const prompt = String(incoming.prompt || runtimeAsset?.prompt || '').trim();
    if (prompt) {
      params[promptParam] = prompt;
    }

    const maskParam = template.maskParam || 'mask_url';
    const maskImageUrl = incoming.maskImageUrl || runtimeAsset?.lastMaskUrl || '';
    if (maskImageUrl) {
      params[maskParam] = maskImageUrl;
    }

    return {
      params,
      inputImageUrl,
      useComfyWorkflow: incoming.useComfyWorkflow !== undefined
        ? Boolean(incoming.useComfyWorkflow)
        : template.enableComfyWorkflow !== false
    };
  }

  createProcessJob(assetIds, templateId, formData = {}) {
    const selected = Array.from(new Set((assetIds || []).map((v) => String(v))));
    if (selected.length === 0) {
      throw new Error('请先选择素材');
    }

    const template = this._getTemplateById(templateId);
    const db = getDb();
    const assets = uniqueById(db.assets.filter((item) => selected.includes(item.id)));
    if (assets.length === 0) {
      throw new Error('未找到可处理素材');
    }

    const job = this.jobs.create('process', {
      assetIds: assets.map((item) => item.id),
      templateId,
      templateType: template.type,
      total: assets.length
    });

    this.jobs.run(job.id, async () => {
      let success = 0;
      let failed = 0;

      for (let i = 0; i < assets.length; i += 1) {
        const asset = assets[i];

        this.jobs.log(job.id, `[${i + 1}/${assets.length}] ${asset.title} 排队中`);

        withDb((draft) => {
          const target = draft.assets.find((item) => item.id === asset.id);
          if (target) {
            target.processStatus = '排队中';
            target.updatedAt = nowISO();
          }
          return draft;
        });

        await sleep(240);

        withDb((draft) => {
          const target = draft.assets.find((item) => item.id === asset.id);
          if (target) {
            target.processStatus = '执行中';
            target.updatedAt = nowISO();
          }
          return draft;
        });

        this.jobs.log(job.id, `[${i + 1}/${assets.length}] ${asset.title} 执行中`);

        try {
          const runtimeDb = getDb();
          const runtimeAsset = runtimeDb.assets.find((item) => item.id === asset.id);
          if (!runtimeAsset) {
            throw new Error('素材不存在或已被删除');
          }
          const latestVersion = runtimeDb.versions.find((item) => item.id === runtimeAsset.currentVersionId);
          if (!latestVersion) {
            throw new Error('素材版本不存在');
          }

          const workflowContext = this._buildWorkflowParams(template, runtimeAsset, latestVersion, formData);

          const workflowResult = await runLiblibWorkflow(runtimeDb.config, {
            template,
            params: workflowContext.params,
            assetId: asset.id,
            useComfyWorkflow: workflowContext.useComfyWorkflow,
            fallbackInputUrl: workflowContext.inputImageUrl
          });

          withDb((draft) => {
            const target = draft.assets.find((item) => item.id === asset.id);
            if (!target) return draft;

            const versions = draft.versions.filter((version) => version.assetId === asset.id);
            const nextIndex = versions.length + 1;
            const versionId = id('ver');
            const createdAt = nowISO();

            const nextVersion = {
              id: versionId,
              assetId: target.id,
              index: nextIndex,
              label: `V${nextIndex}`,
              type: template.type,
              mediaType: 'image',
              url: workflowResult.outputUrl,
              maskUrl: workflowContext.params[template.maskParam || 'mask_url'] || '',
              templateId: template.id,
              templateName: template.name,
              params: workflowContext.params,
              paramsSummary: `${template.type} · ${template.name}`,
              status: '已完成',
              durationMs: workflowResult.durationMs,
              createdAt,
              updatedAt: createdAt,
              processLog: {
                status: '已完成',
                message: `耗时 ${workflowResult.durationMs}ms`
              },
              qcResult: null
            };

            draft.versions.push(nextVersion);

            target.currentVersionId = versionId;
            target.versionCount = nextIndex;
            target.versionLabel = nextVersion.label;
            target.resultUrl = nextVersion.url;
            target.processStatus = '已完成';
            target.qcStatus = '未质检';
            target.qcConclusion = '未质检';
            target.qcReason = '';
            target.qcSuggestions = [];
            target.lastTemplateId = template.id;
            target.lastTemplateType = template.type;
            target.lastParams = {
              useComfyWorkflow: workflowContext.useComfyWorkflow
            };
            target.lastMaskUrl = workflowContext.params[template.maskParam || 'mask_url'] || target.lastMaskUrl || '';
            target.updatedAt = createdAt;

            target.processingLogs.unshift({
              id: id('plog'),
              type: '处理',
              templateName: template.name,
              paramsSummary: JSON.stringify({
                useComfyWorkflow: workflowContext.useComfyWorkflow,
                endpoint: template.apiPath || '/workflow/execute'
              }),
              durationMs: workflowResult.durationMs,
              status: '已完成',
              createdAt
            });

            const source = draft.sourceRecords.find((item) => item.id === target.sourceRecordId);
            if (source) {
              source.workbenchProcessStatus = '已完成';
              source.workbenchResult = nextVersion.url;
              source.workbenchVersion = nextVersion.label;
              source.workbenchQcConclusion = '未质检';
              source.workbenchUpdatedAt = createdAt;
              source.workbenchDetailLink = target.detailLink;
              source.status = '待质检';
            }

            return draft;
          });

          this.jobs.log(job.id, `${asset.title} 已完成`, 'success');
          success += 1;
        } catch (error) {
          failed += 1;
          const message = mapProcessError(error);

          withDb((draft) => {
            const target = draft.assets.find((item) => item.id === asset.id);
            if (target) {
              target.processStatus = '失败';
              target.updatedAt = nowISO();
              target.processingLogs.unshift({
                id: id('plog'),
                type: '处理',
                templateName: template.name,
                paramsSummary: JSON.stringify(formData || {}),
                durationMs: 0,
                status: '失败',
                createdAt: nowISO(),
                error: message
              });
            }

            const source = draft.sourceRecords.find((item) => item.id === (target && target.sourceRecordId));
            if (source) {
              source.workbenchProcessStatus = '失败';
              source.workbenchUpdatedAt = nowISO();
              source.workbenchQcReason = message;
              source.status = '待处理';
            }

            return draft;
          });

          this.jobs.log(job.id, `${asset.title} 失败：${message}`, 'error');
        }

        this.jobs.setProgress(job.id, ((i + 1) / assets.length) * 100);
      }

      this.jobs.complete(job.id, {
        success,
        failed
      });
      this.jobs.log(job.id, `处理完成：成功 ${success}，失败 ${failed}`, 'success');
    });

    return job;
  }

  getQcGateStatus(qcTemplateId) {
    const db = getDb();
    const template = db.qcTemplates.find((item) => item.id === qcTemplateId);
    if (!template) {
      return {
        ok: false,
        reason: '请选择已填写规则的质检模板'
      };
    }
    if (!isQcTemplateComplete(template)) {
      return {
        ok: false,
        reason: '请选择已填写规则的质检模板'
      };
    }
    if (!configuredOpenAI(db.config)) {
      return {
        ok: false,
        reason: 'OpenAI 未配置，请联系管理员'
      };
    }
    return {
      ok: true,
      reason: ''
    };
  }

  createQcJob(assetIds, qcTemplateId) {
    const selected = Array.from(new Set((assetIds || []).map((v) => String(v))));
    if (selected.length === 0) {
      throw new Error('请先选择素材');
    }

    const db = getDb();
    const template = db.qcTemplates.find((item) => item.id === qcTemplateId);
    if (!template) {
      throw new Error('质检模板不存在');
    }

    const gate = this.getQcGateStatus(qcTemplateId);
    if (!gate.ok) {
      const error = new Error(gate.reason);
      error.code = 'QC_GATE_BLOCKED';
      throw error;
    }

    const assets = uniqueById(db.assets.filter((item) => selected.includes(item.id)));
    if (assets.length === 0) {
      throw new Error('未找到可质检素材');
    }

    const job = this.jobs.create('qc', {
      assetIds: assets.map((item) => item.id),
      qcTemplateId,
      total: assets.length
    });

    this.jobs.run(job.id, async () => {
      let passed = 0;
      let rejected = 0;

      for (let i = 0; i < assets.length; i += 1) {
        const asset = assets[i];

        withDb((draft) => {
          const target = draft.assets.find((item) => item.id === asset.id);
          if (target) {
            target.qcStatus = '质检中';
            target.processStatus = '审核中';
            target.updatedAt = nowISO();
          }
          return draft;
        });

        this.jobs.log(job.id, `[${i + 1}/${assets.length}] ${asset.title} 质检中`);

        const runtimeDb = getDb();
        const runtimeAsset = runtimeDb.assets.find((item) => item.id === asset.id);
        const version = runtimeDb.versions.find((item) => item.id === runtimeAsset.currentVersionId);

        let qcResult = null;
        try {
          qcResult = await runQc(runtimeDb.config, {
            asset: runtimeAsset,
            version,
            qcTemplate: template
          });
        } catch (error) {
          qcResult = {
            conclusion: '打回',
            reason: `质检失败：${String(error.message || '未知错误')}`,
            suggestions: ['确认 OpenAI Key 可用', '检查模型名称与配额', '稍后重试'],
            rerunSuggestion: '修复 OpenAI 配置后重新发起质检。'
          };
        }

        withDb((draft) => {
          const target = draft.assets.find((item) => item.id === asset.id);
          if (!target) return draft;

          target.qcStatus = qcResult.conclusion;
          target.qcConclusion = qcResult.conclusion;
          target.qcReason = qcResult.reason;
          target.qcSuggestions = qcResult.suggestions;
          target.qcRerunSuggestion = qcResult.rerunSuggestion;
          target.updatedAt = nowISO();
          target.processStatus = qcResult.conclusion === '通过' ? '已完成' : '审核中';

          target.qcLogs.unshift({
            id: id('qlog'),
            templateId: template.id,
            templateName: template.name,
            conclusion: qcResult.conclusion,
            reason: qcResult.reason,
            suggestions: qcResult.suggestions,
            rerunSuggestion: qcResult.rerunSuggestion,
            createdAt: nowISO()
          });

          const source = draft.sourceRecords.find((item) => item.id === target.sourceRecordId);
          if (source) {
            source.workbenchQcConclusion = qcResult.conclusion;
            source.workbenchQcReason = qcResult.reason;
            source.workbenchSuggestions = qcResult.suggestions.join('\n');
            source.workbenchProcessStatus = target.processStatus;
            source.workbenchUpdatedAt = nowISO();
            source.status = qcResult.conclusion === '通过' ? '已质检' : '打回';
          }

          const currentVersion = draft.versions.find((item) => item.id === target.currentVersionId);
          if (currentVersion) {
            currentVersion.qcResult = {
              conclusion: qcResult.conclusion,
              reason: qcResult.reason,
              suggestions: qcResult.suggestions
            };
          }

          return draft;
        });

        if (qcResult.conclusion === '通过') {
          passed += 1;
          this.jobs.log(job.id, `${asset.title} 通过`, 'success');
        } else {
          rejected += 1;
          this.jobs.log(job.id, `${asset.title} 打回：${qcResult.reason}`, 'warning');
        }

        this.jobs.setProgress(job.id, ((i + 1) / assets.length) * 100);
      }

      this.jobs.complete(job.id, {
        passed,
        rejected
      });
      this.jobs.log(job.id, `质检完成：通过 ${passed}，打回 ${rejected}`, 'success');
    });

    return job;
  }

  rerunAsset(assetId) {
    const db = getDb();
    const asset = db.assets.find((item) => item.id === assetId);
    if (!asset) {
      throw new Error('素材不存在');
    }

    let templateId = asset.lastTemplateId;
    let formData = deepClone(asset.lastParams || {});

    if (!templateId) {
      const fallback = db.processingTemplates.find((item) => item.type === '放大' && item.enabled);
      if (!fallback) {
        throw new Error('无可用复跑模板');
      }
      templateId = fallback.id;
      formData = {
        useComfyWorkflow: fallback.enableComfyWorkflow !== false
      };
    }

    if (typeof formData.useComfyWorkflow !== 'boolean') {
      formData.useComfyWorkflow = true;
    }

    return this.createProcessJob([asset.id], templateId, formData);
  }

  createWritebackJob(assetIds) {
    const selected = Array.from(new Set((assetIds || []).map((v) => String(v))));
    if (selected.length === 0) {
      throw new Error('请先选择素材');
    }

    const db = getDb();
    const assets = uniqueById(db.assets.filter((item) => selected.includes(item.id)));
    if (assets.length === 0) {
      throw new Error('未找到可回写素材');
    }

    const job = this.jobs.create('writeback', {
      assetIds: assets.map((item) => item.id),
      total: assets.length
    });

    this.jobs.run(job.id, async () => {
      let success = 0;
      let failed = 0;
      const dbSnapshot = getDb();
      const writebackFields = {
        ...DEFAULT_WRITEBACK_FIELDS,
        ...((dbSnapshot.config && dbSnapshot.config.feishu && dbSnapshot.config.feishu.writebackFields) || {})
      };

      for (let i = 0; i < assets.length; i += 1) {
        const asset = assets[i];
        this.jobs.log(job.id, `[${i + 1}/${assets.length}] 回写 ${asset.title}`);

        try {
          const runtimeDb = getDb();
          const runtimeAsset = runtimeDb.assets.find((item) => item.id === asset.id);
          if (!runtimeAsset) {
            throw new Error('素材不存在，无法回写');
          }
          if (!runtimeAsset.sourceRecordId) {
            throw new Error('该素材并非飞书导入来源，无法回写');
          }

          await writebackFeishuRecord(runtimeDb.config, {
            recordId: runtimeAsset.sourceRecordId,
            fields: {
              [writebackFields.processStatus]: runtimeAsset.processStatus,
              [writebackFields.result]: runtimeAsset.resultUrl,
              [writebackFields.qcConclusion]: runtimeAsset.qcConclusion,
              [writebackFields.qcReason]: runtimeAsset.qcReason,
              [writebackFields.suggestion]: (runtimeAsset.qcSuggestions || []).join('\n'),
              [writebackFields.version]: runtimeAsset.versionLabel,
              [writebackFields.updatedAt]: nowISO(),
              [writebackFields.detailLink]: runtimeAsset.detailLink
            }
          });

          success += 1;
          withDb((draft) => {
            const target = draft.assets.find((item) => item.id === asset.id);
            if (!target) return draft;
            const source = draft.sourceRecords.find((item) => item.id === target.sourceRecordId);
            if (source) {
              source.workbenchProcessStatus = target.processStatus;
              source.workbenchResult = target.resultUrl;
              source.workbenchQcConclusion = target.qcConclusion;
              source.workbenchQcReason = target.qcReason;
              source.workbenchSuggestions = (target.qcSuggestions || []).join('\n');
              source.workbenchVersion = target.versionLabel;
              source.workbenchUpdatedAt = nowISO();
              source.workbenchDetailLink = target.detailLink;
            }

            const fieldList = Object.values(writebackFields);
            target.writebackLogs.unshift({
              id: id('wlog'),
              success: true,
              message: '回写成功',
              createdAt: nowISO(),
              fields: fieldList
            });

            draft.writebackLogs.unshift({
              id: id('wb'),
              assetId: asset.id,
              success: true,
              message: '回写成功',
              fields: fieldList,
              createdAt: nowISO()
            });
            return draft;
          });

          this.jobs.log(job.id, `${asset.title} 回写成功`, 'success');
        } catch (error) {
          failed += 1;
          const message = `写回失败：${String(error.message || '未知错误')}`;
          withDb((draft) => {
            const target = draft.assets.find((item) => item.id === asset.id);
            if (target) {
              target.writebackLogs.unshift({
                id: id('wlog'),
                success: false,
                message,
                createdAt: nowISO()
              });
            }
            draft.writebackLogs.unshift({
              id: id('wb'),
              assetId: asset.id,
              success: false,
              message,
              fields: [],
              createdAt: nowISO()
            });
            return draft;
          });
          this.jobs.log(job.id, `${asset.title} 回写失败：${message}`, 'error');
        }

        this.jobs.setProgress(job.id, ((i + 1) / assets.length) * 100);
      }

      this.jobs.complete(job.id, {
        success,
        failed
      });
      this.jobs.log(job.id, `回写完成：成功 ${success}，失败 ${failed}`, 'success');
    });

    return job;
  }

  getJob(jobId) {
    const job = this.jobs.get(jobId);
    if (!job) {
      throw new Error('任务不存在');
    }
    return job;
  }

  updateConfig(payload = {}) {
    withDb((draft) => {
      if (payload.feishu) {
        const incomingMapping = (payload.feishu && payload.feishu.fieldMapping) || {};
        const nextFieldMapping = {
          materialField: incomingMapping.materialField || draft.config.feishu.fieldMapping.materialField || '素材',
          titleField: incomingMapping.titleField || draft.config.feishu.fieldMapping.titleField || '需求/备注',
          promptField: incomingMapping.promptField || draft.config.feishu.fieldMapping.promptField || 'Prompt',
          notesField: incomingMapping.notesField || draft.config.feishu.fieldMapping.notesField || '需求/备注',
          statusField: incomingMapping.statusField || draft.config.feishu.fieldMapping.statusField || '状态'
        };

        draft.config.feishu = {
          ...draft.config.feishu,
          ...payload.feishu,
          fieldMapping: nextFieldMapping
        };
        const viewId = String(draft.config.feishu.viewId || 'view_all').trim() || 'view_all';
        draft.feishuViews = [{ id: 'view_all', name: '全部素材', filters: {} }];
        if (viewId !== 'view_all') {
          draft.feishuViews.push({ id: viewId, name: `View ${viewId}`, filters: {} });
        }
      }
      if (payload.liblib) {
        draft.config.liblib = {
          ...draft.config.liblib,
          ...payload.liblib
        };
      }
      if (payload.openai) {
        draft.config.openai = {
          ...draft.config.openai,
          ...payload.openai
        };
      }
      if (payload.generation) {
        const incoming = payload.generation || {};
        const current = draft.config.generation || {};
        const nextProviders = {
          ...(current.providers || {})
        };
        const allowed = new Set(['jimeng', 'flux']);

        if (incoming.providers && typeof incoming.providers === 'object') {
          Object.keys(incoming.providers).forEach((key) => {
            if (!allowed.has(key)) return;
            nextProviders[key] = {
              ...(nextProviders[key] || {}),
              ...(incoming.providers[key] || {})
            };
          });
        }

        const incomingDefaultProvider = String(incoming.defaultProvider || current.defaultProvider || 'jimeng').trim();
        const nextDefaultProvider = allowed.has(incomingDefaultProvider) ? incomingDefaultProvider : (current.defaultProvider || 'jimeng');

        draft.config.generation = {
          ...current,
          ...incoming,
          defaultProvider: nextDefaultProvider,
          providers: nextProviders
        };
      }
      if (payload.uiSettings) {
        draft.uiSettings = {
          ...draft.uiSettings,
          ...payload.uiSettings
        };
      }
      return draft;
    });

    return this.getBootstrap();
  }

  async testIntegration(kind, options = {}) {
    const db = getDb();
    const testConfig = deepClone(db.config || {});

    if (options.feishu && typeof options.feishu === 'object') {
      const incomingMapping = options.feishu.fieldMapping || {};
      testConfig.feishu = {
        ...(testConfig.feishu || {}),
        ...options.feishu,
        fieldMapping: {
          ...((testConfig.feishu && testConfig.feishu.fieldMapping) || {}),
          ...incomingMapping
        }
      };
    }
    if (options.liblib && typeof options.liblib === 'object') {
      testConfig.liblib = {
        ...(testConfig.liblib || {}),
        ...options.liblib
      };
    }
    if (options.openai && typeof options.openai === 'object') {
      testConfig.openai = {
        ...(testConfig.openai || {}),
        ...options.openai
      };
    }
    if (options.generation && typeof options.generation === 'object') {
      const incoming = options.generation || {};
      const current = testConfig.generation || {};
      const nextProviders = {
        ...(current.providers || {})
      };
      if (incoming.providers && typeof incoming.providers === 'object') {
        Object.keys(incoming.providers).forEach((key) => {
          if (!['jimeng', 'flux'].includes(key)) return;
          nextProviders[key] = {
            ...(nextProviders[key] || {}),
            ...(incoming.providers[key] || {})
          };
        });
      }
      testConfig.generation = {
        ...current,
        ...incoming,
        providers: nextProviders
      };
    }

    if (kind === 'feishu') {
      return testFeishuConnection(testConfig);
    }
    if (kind === 'liblib') {
      return testLiblibConnection(testConfig);
    }
    if (kind === 'openai') {
      return testOpenAIConnection(testConfig);
    }
    if (kind === 'generation') {
      return testGenerationProvider(testConfig, options.provider || testConfig?.generation?.defaultProvider || 'jimeng');
    }
    throw new Error('未知测试类型');
  }

  async listOpenAIModels() {
    const db = getDb();
    return listOpenAIModels(db.config);
  }

  async listGenerationModels(options = {}) {
    const db = getDb();
    const testConfig = deepClone(db.config || {});
    const providerKey = String(options.provider || testConfig?.generation?.defaultProvider || 'jimeng').trim() || 'jimeng';

    if (options.generation && typeof options.generation === 'object') {
      const incoming = options.generation || {};
      const current = testConfig.generation || {};
      const nextProviders = {
        ...(current.providers || {})
      };
      if (incoming.providers && typeof incoming.providers === 'object') {
        Object.keys(incoming.providers).forEach((key) => {
          if (!['jimeng', 'flux'].includes(key)) return;
          nextProviders[key] = {
            ...(nextProviders[key] || {}),
            ...(incoming.providers[key] || {})
          };
        });
      }
      testConfig.generation = {
        ...current,
        ...incoming,
        providers: nextProviders
      };
    }

    return listGenerationModels(testConfig, providerKey);
  }

  listProcessingTemplates() {
    const db = getDb();
    return db.processingTemplates.map((item) => this._normalizeProcessingTemplate(deepClone(item)));
  }

  upsertProcessingTemplate(payload = {}) {
    if (!payload.name || !payload.type) {
      throw new Error('模板名和类型必填');
    }

    const normalized = {
      id: payload.id || id('tpl'),
      name: payload.name,
      type: payload.type,
      templateUuid: payload.templateUuid || '',
      enabled: payload.enabled !== false,
      enableComfyWorkflow: payload.enableComfyWorkflow !== false,
      apiPath: payload.apiPath || '/workflow/execute',
      inputImageParam: payload.inputImageParam || 'image_url',
      maskParam: payload.maskParam || 'mask_url',
      promptParam: payload.promptParam || 'prompt'
    };

    withDb((draft) => {
      const idx = draft.processingTemplates.findIndex((item) => item.id === normalized.id);
      if (idx >= 0) {
        draft.processingTemplates[idx] = normalized;
      } else {
        draft.processingTemplates.push(normalized);
      }
      return draft;
    });

    return this.listProcessingTemplates();
  }

  listQcTemplates() {
    const db = getDb();
    return db.qcTemplates.map((template) => ({
      ...deepClone(template),
      complete: isQcTemplateComplete(template)
    }));
  }

  upsertQcTemplate(payload = {}) {
    if (!payload.name) {
      throw new Error('质检模板名称必填');
    }

    const normalized = {
      id: payload.id || id('qc'),
      name: payload.name,
      enabled: payload.enabled !== false,
      rules: String(payload.rules || '').trim()
    };

    withDb((draft) => {
      const idx = draft.qcTemplates.findIndex((item) => item.id === normalized.id);
      if (idx >= 0) {
        draft.qcTemplates[idx] = {
          ...draft.qcTemplates[idx],
          ...normalized
        };
      } else {
        draft.qcTemplates.push(normalized);
      }
      return draft;
    });

    return this.listQcTemplates();
  }

  getRecommendedDefaults() {
    return {
      importStatusChoices: ['未导入', '已导入', '导入失败'],
      processStatusChoices: ['未处理', '处理中', '已完成', '失败', '审核中'],
      qcConclusionChoices: ['通过', '打回', '未质检']
    };
  }

  getUiState() {
    const db = getDb();
    return deepClone(db.uiSettings);
  }

  setUiState(partial) {
    withDb((draft) => {
      draft.uiSettings = {
        ...draft.uiSettings,
        ...partial
      };
      return draft;
    });
    return this.getUiState();
  }
}

module.exports = {
  WorkbenchService,
  isQcTemplateComplete
};
