'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const { parseJSONBody, sendJSON, sendText } = require('./src/utils/helpers');
const { JobManager } = require('./src/services/job-manager');
const { WorkbenchService } = require('./src/services/workbench');

const PORT = Number(process.env.PORT || 4377);
const PUBLIC_DIR = path.resolve(__dirname, 'public');

const jobs = new JobManager();
const service = new WorkbenchService(jobs);

function readStatic(filePath) {
  if (!fs.existsSync(filePath)) {
    return null;
  }
  return fs.readFileSync(filePath);
}

function contentTypeFor(filePath) {
  if (filePath.endsWith('.html')) return 'text/html; charset=utf-8';
  if (filePath.endsWith('.css')) return 'text/css; charset=utf-8';
  if (filePath.endsWith('.js')) return 'application/javascript; charset=utf-8';
  if (filePath.endsWith('.json')) return 'application/json; charset=utf-8';
  if (filePath.endsWith('.svg')) return 'image/svg+xml; charset=utf-8';
  return 'application/octet-stream';
}

function routeStatic(req, res, pathname) {
  const cleaned = pathname === '/' ? '/index.html' : pathname;
  const normalized = path.normalize(cleaned).replace(/^\.\.(\/|\\|$)/, '');
  const filePath = path.join(PUBLIC_DIR, normalized);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    sendText(res, 403, 'Forbidden');
    return true;
  }

  const content = readStatic(filePath);
  if (!content) {
    return false;
  }

  res.writeHead(200, {
    'Content-Type': contentTypeFor(filePath),
    'Cache-Control': 'no-store'
  });
  res.end(content);
  return true;
}

async function handleApi(req, res, pathname, urlObj) {
  try {
    if (req.method === 'GET' && pathname === '/api/bootstrap') {
      sendJSON(res, 200, { ok: true, data: service.getBootstrap() });
      return true;
    }

    if (req.method === 'GET' && pathname === '/api/feishu/records') {
      const filters = {
        viewId: urlObj.searchParams.get('viewId') || '',
        keyword: urlObj.searchParams.get('keyword') || '',
        status: urlObj.searchParams.get('status') || '',
        workbenchImportStatus: urlObj.searchParams.get('workbenchImportStatus') || '',
        workbenchProcessStatus: urlObj.searchParams.get('workbenchProcessStatus') || ''
      };
      const rows = service.listFeishuRecords(filters);
      sendJSON(res, 200, { ok: true, data: rows });
      return true;
    }

    if (req.method === 'POST' && pathname === '/api/feishu/sync') {
      const body = await parseJSONBody(req);
      const result = await service.syncFeishuRecords({
        viewId: (body && body.viewId) || ''
      });
      sendJSON(res, 200, { ok: true, data: result });
      return true;
    }

    if (req.method === 'POST' && pathname === '/api/import/start') {
      const body = await parseJSONBody(req);
      const job = service.createImportJob(body.recordIds || [], {
        viewId: body.viewId || ''
      });
      sendJSON(res, 200, {
        ok: true,
        data: {
          jobId: job.id
        }
      });
      return true;
    }

    if (req.method === 'POST' && pathname === '/api/generate/start') {
      const body = await parseJSONBody(req);
      const job = service.createGenerationJob(body || {});
      sendJSON(res, 200, {
        ok: true,
        data: {
          jobId: job.id
        }
      });
      return true;
    }

    if (req.method === 'GET' && pathname === '/api/batches') {
      sendJSON(res, 200, { ok: true, data: service.listBatches() });
      return true;
    }

    if (req.method === 'GET' && pathname.startsWith('/api/batches/')) {
      const batchId = pathname.replace('/api/batches/', '');
      const filters = {
        processStatus: urlObj.searchParams.get('processStatus') || '',
        qcStatus: urlObj.searchParams.get('qcStatus') || '',
        onlyRejected: urlObj.searchParams.get('onlyRejected') || '',
        onlyFailed: urlObj.searchParams.get('onlyFailed') || ''
      };
      sendJSON(res, 200, { ok: true, data: service.getBatch(batchId, filters) });
      return true;
    }

    if (req.method === 'GET' && pathname.startsWith('/api/assets/')) {
      const subPath = pathname.replace('/api/assets/', '');
      if (subPath.endsWith('/rerun')) {
        return false;
      }
      const assetId = subPath;
      sendJSON(res, 200, { ok: true, data: service.getAssetDetail(assetId) });
      return true;
    }

    if (req.method === 'POST' && pathname === '/api/process/start') {
      const body = await parseJSONBody(req);
      const job = service.createProcessJob(body.assetIds || [], body.templateId, body.formData || {});
      sendJSON(res, 200, { ok: true, data: { jobId: job.id } });
      return true;
    }

    if (req.method === 'POST' && pathname === '/api/qc/start') {
      const body = await parseJSONBody(req);
      const job = service.createQcJob(body.assetIds || [], body.qcTemplateId);
      sendJSON(res, 200, { ok: true, data: { jobId: job.id } });
      return true;
    }

    if (req.method === 'POST' && pathname.startsWith('/api/assets/') && pathname.endsWith('/rerun')) {
      const assetId = pathname.replace('/api/assets/', '').replace('/rerun', '');
      const job = service.rerunAsset(assetId);
      sendJSON(res, 200, { ok: true, data: { jobId: job.id } });
      return true;
    }

    if (req.method === 'POST' && pathname === '/api/writeback/start') {
      const body = await parseJSONBody(req);
      const job = service.createWritebackJob(body.assetIds || []);
      sendJSON(res, 200, { ok: true, data: { jobId: job.id } });
      return true;
    }

    if (req.method === 'GET' && pathname.startsWith('/api/jobs/')) {
      const jobId = pathname.replace('/api/jobs/', '');
      sendJSON(res, 200, { ok: true, data: service.getJob(jobId) });
      return true;
    }

    if (req.method === 'GET' && pathname === '/api/ui-state') {
      sendJSON(res, 200, { ok: true, data: service.getUiState() });
      return true;
    }

    if (req.method === 'POST' && pathname === '/api/ui-state') {
      const body = await parseJSONBody(req);
      sendJSON(res, 200, { ok: true, data: service.setUiState(body || {}) });
      return true;
    }

    if (req.method === 'POST' && pathname === '/api/admin/config') {
      const body = await parseJSONBody(req);
      sendJSON(res, 200, { ok: true, data: service.updateConfig(body || {}) });
      return true;
    }

    if (req.method === 'POST' && pathname === '/api/admin/liblib/workflows/sync') {
      sendJSON(res, 200, { ok: true, data: await service.syncLiblibWorkflows() });
      return true;
    }

    if (req.method === 'GET' && pathname === '/api/admin/openai/models') {
      sendJSON(res, 200, { ok: true, data: await service.listOpenAIModels() });
      return true;
    }

    if (req.method === 'POST' && pathname === '/api/admin/generation/models') {
      const body = await parseJSONBody(req);
      sendJSON(res, 200, { ok: true, data: await service.listGenerationModels(body || {}) });
      return true;
    }

    if (req.method === 'POST' && pathname.startsWith('/api/admin/test/')) {
      const kind = pathname.replace('/api/admin/test/', '');
      const body = await parseJSONBody(req);
      const result = await service.testIntegration(kind, body || {});
      sendJSON(res, 200, { ok: true, data: result });
      return true;
    }

    if (req.method === 'GET' && pathname === '/api/admin/templates/processing') {
      sendJSON(res, 200, { ok: true, data: service.listProcessingTemplates() });
      return true;
    }

    if (req.method === 'POST' && pathname === '/api/admin/templates/processing') {
      const body = await parseJSONBody(req);
      sendJSON(res, 200, { ok: true, data: service.upsertProcessingTemplate(body || {}) });
      return true;
    }

    if (req.method === 'GET' && pathname === '/api/admin/templates/qc') {
      sendJSON(res, 200, { ok: true, data: service.listQcTemplates() });
      return true;
    }

    if (req.method === 'POST' && pathname === '/api/admin/templates/qc') {
      const body = await parseJSONBody(req);
      sendJSON(res, 200, { ok: true, data: service.upsertQcTemplate(body || {}) });
      return true;
    }

    if (req.method === 'GET' && pathname === '/api/admin/defaults') {
      sendJSON(res, 200, { ok: true, data: service.getRecommendedDefaults() });
      return true;
    }

    return false;
  } catch (error) {
    sendJSON(res, 400, {
      ok: false,
      error: {
        message: error.message || '请求失败'
      }
    });
    return true;
  }
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = urlObj.pathname;

  if (pathname.startsWith('/api/')) {
    const handled = await handleApi(req, res, pathname, urlObj);
    if (!handled) {
      sendJSON(res, 404, { ok: false, error: { message: 'API not found' } });
    }
    return;
  }

  const handledStatic = routeStatic(req, res, pathname);
  if (handledStatic) {
    return;
  }

  sendText(res, 404, 'Not Found');
});

server.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`[framepilot] running at http://localhost:${PORT}`);
});
