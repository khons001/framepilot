'use strict';

const { id, nowISO } = require('../utils/helpers');

class JobManager {
  constructor() {
    this.jobs = new Map();
  }

  create(type, payload = {}) {
    const jobId = id('job');
    const job = {
      id: jobId,
      type,
      status: 'pending',
      progress: 0,
      payload,
      logs: [],
      createdAt: nowISO(),
      updatedAt: nowISO(),
      result: null,
      error: null
    };
    this.jobs.set(jobId, job);
    return job;
  }

  get(jobId) {
    return this.jobs.get(jobId) || null;
  }

  touch(jobId) {
    const job = this.jobs.get(jobId);
    if (!job) return null;
    job.updatedAt = nowISO();
    return job;
  }

  log(jobId, message, level = 'info', extra = {}) {
    const job = this.jobs.get(jobId);
    if (!job) return;
    job.logs.push({
      id: id('log'),
      at: nowISO(),
      level,
      message,
      extra
    });
    if (job.logs.length > 500) {
      job.logs = job.logs.slice(job.logs.length - 500);
    }
    this.touch(jobId);
  }

  setProgress(jobId, progress) {
    const job = this.jobs.get(jobId);
    if (!job) return;
    job.progress = Math.max(0, Math.min(100, Math.round(progress)));
    this.touch(jobId);
  }

  start(jobId) {
    const job = this.jobs.get(jobId);
    if (!job) return;
    job.status = 'running';
    this.touch(jobId);
  }

  complete(jobId, result = {}) {
    const job = this.jobs.get(jobId);
    if (!job) return;
    job.status = 'completed';
    job.progress = 100;
    job.result = result;
    this.touch(jobId);
  }

  fail(jobId, error) {
    const job = this.jobs.get(jobId);
    if (!job) return;
    job.status = 'failed';
    job.error = typeof error === 'string' ? error : (error && error.message) || 'Unknown error';
    this.touch(jobId);
  }

  run(jobId, handler) {
    const job = this.jobs.get(jobId);
    if (!job) return;
    this.start(jobId);
    Promise.resolve()
      .then(() => handler())
      .catch((error) => {
        this.log(jobId, `任务失败：${error.message || error}`, 'error');
        this.fail(jobId, error);
      });
  }
}

module.exports = {
  JobManager
};
