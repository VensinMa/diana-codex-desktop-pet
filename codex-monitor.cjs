const fs = require('fs');
const path = require('path');

function safeNumber(value) { return Number.isFinite(Number(value)) ? Number(value) : 0; }
function cleanText(value, max = 180) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
}
function cleanTitle(value) {
  return cleanText(value, 180).replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/^\$([\w-]+)\s*/,'$1 · ').slice(0, 100);
}
function dayKey(timestamp) { return new Date(timestamp).toISOString().slice(0, 10); }
function emptyUsage() {
  return { input: 0, cached: 0, output: 0, reasoning: 0, total: 0, responses: 0 };
}
function addUsage(target, usage) {
  const input = safeNumber(usage?.input_tokens);
  const cached = safeNumber(usage?.cached_input_tokens);
  const output = safeNumber(usage?.output_tokens);
  const reasoning = safeNumber(usage?.reasoning_output_tokens);
  target.input += input; target.cached += cached; target.output += output;
  target.reasoning += reasoning; target.total += safeNumber(usage?.total_tokens) || input + output;
  target.responses += 1;
}

class CodexMonitor {
  constructor(codexHome, onUpdate) {
    this.codexHome = codexHome;
    this.onUpdate = onUpdate;
    this.files = new Map();
    this.tasks = new Map();
    this.threadMeta = new Map();
    this.byDay = new Map();
    this.byModel = new Map();
    this.modelDaily = new Map();
    this.toolCalls = new Map();
    this.latestLimits = null;
    this.activeThreadId = '';
    this.timer = null;
    this.refreshing = false;
  }

  start() {
    this.refresh();
    this.timer = setInterval(() => this.refresh(), 1500);
  }

  stop() { if (this.timer) clearInterval(this.timer); }

  listRollouts(dir, output = []) {
    if (!fs.existsSync(dir)) return output;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) this.listRollouts(full, output);
      else if (entry.name.endsWith('.jsonl')) output.push(full);
    }
    return output;
  }

  readThreadMetadata() {
    try {
      const { DatabaseSync } = require('node:sqlite');
      const dbPath = path.join(this.codexHome, 'state_5.sqlite');
      const db = new DatabaseSync(dbPath, { readOnly: true });
      const rows = db.prepare(`SELECT id, title, cwd, source, model_provider, tokens_used,
        created_at, updated_at, updated_at_ms, recency_at, recency_at_ms,
        archived, model, reasoning_effort, rollout_path
        FROM threads ORDER BY recency_at_ms DESC, updated_at_ms DESC`).all();
      db.close();
      const previousActive = this.activeThreadId;
      this.threadMeta = new Map(rows.map(row => [row.id, row]));
      this.activeThreadId = String(rows.find(row => !row.archived)?.id || '');
      return previousActive !== this.activeThreadId;
    } catch { return false; }
  }

  refresh() {
    if (this.refreshing) return;
    this.refreshing = true;
    let changed = false;
    try {
      changed = this.readThreadMetadata() || changed;
      const rollouts = this.listRollouts(path.join(this.codexHome, 'sessions'));
      for (const filePath of rollouts) {
        let stat;
        try { stat = fs.statSync(filePath); } catch { continue; }
        const state = this.files.get(filePath) || { offset: 0, remainder: '', sessionId: '', model: 'unknown', turnId: '' };
        if (stat.size < state.offset) { state.offset = 0; state.remainder = ''; }
        if (stat.size === state.offset) continue;
        const length = stat.size - state.offset;
        const fd = fs.openSync(filePath, 'r');
        const buffer = Buffer.alloc(length);
        fs.readSync(fd, buffer, 0, length, state.offset);
        fs.closeSync(fd);
        state.offset = stat.size;
        const parts = (state.remainder + buffer.toString('utf8')).split(/\r?\n/);
        state.remainder = parts.pop() || '';
        for (const line of parts) {
          if (!line.trim()) continue;
          try { this.consume(JSON.parse(line), state, filePath); changed = true; } catch {}
        }
        this.files.set(filePath, state);
      }
      for (const [id, meta] of this.threadMeta) {
        const task = this.tasks.get(id) || (id === this.activeThreadId ? this.taskFor(id, meta.rollout_path) : null);
        if (task) Object.assign(task, {
          title: cleanTitle(meta.title) || task.title,
          cwd: meta.cwd || task.cwd,
          model: meta.model || task.model,
          reasoningEffort: meta.reasoning_effort || task.reasoningEffort,
          archived: Boolean(meta.archived),
          recencyAt: safeNumber(meta.recency_at_ms) || safeNumber(meta.recency_at) * 1000,
          metadataUpdatedAt: safeNumber(meta.updated_at_ms) || safeNumber(meta.updated_at) * 1000,
        });
      }
    } finally {
      this.refreshing = false;
    }
    if (changed && this.onUpdate) this.onUpdate(this.snapshot());
  }

  taskFor(id, filePath) {
    if (!id) return null;
    if (!this.tasks.has(id)) this.tasks.set(id, {
      sessionId: id, title: 'Codex 任务', cwd: '', state: 'idle', progress: '', taskText: '', currentTool: '', toolProgress: '',
      model: 'unknown', reasoningEffort: '', turnId: '', updatedAt: 0, startedAt: 0,
      completedAt: 0, durationMs: 0, rolloutPath: filePath, archived: false,
    });
    return this.tasks.get(id);
  }

  consume(record, state, filePath) {
    const timestamp = Date.parse(record.timestamp || '') || Date.now();
    const payload = record.payload || {};
    if (record.type === 'session_meta') {
      state.sessionId = String(payload.id || payload.session_id || state.sessionId || '');
      state.model = String(payload.model || state.model || 'unknown');
      const task = this.taskFor(state.sessionId, filePath);
      if (task) Object.assign(task, { cwd: payload.cwd || task.cwd, model: state.model, updatedAt: timestamp });
      return;
    }
    if (record.type === 'turn_context') {
      state.model = String(payload.model || state.model || 'unknown');
      state.turnId = String(payload.turn_id || state.turnId || '');
      const task = this.taskFor(state.sessionId, filePath);
      if (task) Object.assign(task, { model: state.model, reasoningEffort: payload.effort || task.reasoningEffort, turnId: state.turnId });
      return;
    }
    if (!state.sessionId) return;
    const task = this.taskFor(state.sessionId, filePath);
    if (!task) return;
    task.updatedAt = Math.max(task.updatedAt, timestamp);
    const type = payload.type;
    if (type === 'task_started') {
      task.state = 'running'; task.startedAt = timestamp; task.completedAt = 0;
      task.turnId = String(payload.turn_id || state.turnId || '');
      task.taskText = '正在分析任务…'; task.progress = task.taskText; task.currentTool = ''; task.toolProgress = '';
    } else if ((type === 'agent_message' || type === 'message') && payload.phase === 'commentary') {
      const visibleContent = Array.isArray(payload.content)
        ? payload.content.map(item => item?.text || item?.content || '').join(' ')
        : (payload.message || payload.content || '');
      task.taskText = cleanText(visibleContent, 500) || task.taskText;
      task.progress = task.taskText || task.progress;
    } else if (type === 'custom_tool_call' || type === 'function_call') {
      const tool = cleanText(payload.name || payload.namespace || '工具', 80);
      task.currentTool = tool; task.toolProgress = `正在使用 ${tool}`; task.progress = task.taskText || task.toolProgress; task.state = 'running';
      this.toolCalls.set(tool, (this.toolCalls.get(tool) || 0) + 1);
    } else if (type === 'patch_apply_end') {
      task.currentTool = 'apply_patch'; task.toolProgress = payload.success ? '已完成文件修改，继续检查…' : '文件修改遇到问题'; task.progress = task.taskText || task.toolProgress;
      if (!payload.success) task.state = 'blocked';
    } else if (type === 'token_count') {
      const usage = payload.info?.last_token_usage;
      if (usage) {
        const day = dayKey(timestamp);
        if (!this.byDay.has(day)) this.byDay.set(day, emptyUsage());
        if (!this.byModel.has(state.model)) this.byModel.set(state.model, emptyUsage());
        if (!this.modelDaily.has(state.model)) this.modelDaily.set(state.model, new Map());
        if (!this.modelDaily.get(state.model).has(day)) this.modelDaily.get(state.model).set(day, emptyUsage());
        addUsage(this.byDay.get(day), usage);
        addUsage(this.byModel.get(state.model), usage);
        addUsage(this.modelDaily.get(state.model).get(day), usage);
      }
      if (payload.rate_limits && (!this.latestLimits || timestamp >= this.latestLimits.updatedAt)) {
        this.latestLimits = { ...payload.rate_limits, updatedAt: timestamp };
      }
    } else if (type === 'task_complete') {
      task.state = 'ready'; task.taskText = '任务已完成'; task.progress = task.taskText; task.currentTool = ''; task.toolProgress = '';
      task.completedAt = safeNumber(payload.completed_at) * 1000 || timestamp;
      task.durationMs = safeNumber(payload.duration_ms);
    }
  }

  snapshot() {
    const usage = emptyUsage();
    for (const value of this.byDay.values()) {
      usage.input += value.input; usage.cached += value.cached; usage.output += value.output;
      usage.reasoning += value.reasoning; usage.total += value.total; usage.responses += value.responses;
    }
    usage.uncached = Math.max(0, usage.input - usage.cached);
    usage.cacheHitRate = usage.input ? usage.cached / usage.input * 100 : 0;
    const tasks = [...this.tasks.values()].filter(task => !task.archived).sort((a, b) => b.updatedAt - a.updatedAt);
    return {
      tasks,
      activeThreadId: this.activeThreadId,
      usage,
      daily: Object.fromEntries([...this.byDay.entries()].sort(([a], [b]) => a.localeCompare(b))),
      models: Object.fromEntries([...this.byModel.entries()].sort((a, b) => b[1].total - a[1].total)),
      modelDaily: Object.fromEntries([...this.modelDaily.entries()].map(([model, days]) => [model, Object.fromEntries(days)])),
      tools: [...this.toolCalls.entries()].sort((a, b) => b[1] - a[1]).map(([name, calls]) => ({ name, calls })),
      rateLimits: this.latestLimits,
      updatedAt: Date.now(),
    };
  }
}

module.exports = { CodexMonitor };
