import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

interface RunHistoryEntry {
  run_at: string;
  action: string;
  reason: string;
  conversation_id?: string;
  title?: string | null;
  archived?: boolean;
  age_days?: number;
  every?: string;
}

interface TaskRunState {
  last_run_at?: string;
  last_action?: string;
  last_reason?: string;
  conversation_id?: string;
  conversation_title?: string | null;
  conversation_archived?: boolean;
  create_date?: string;
  age_days?: number;
  every?: string;
  history?: RunHistoryEntry[];
}

interface CycleProgress {
  percent: number | null;
  archived: boolean;
  label: string;
}

interface AutomationItem {
  index: number;
  id: string;
  display_name: string;
  description: string;
  schedule: string;
  schedule_human: string;
  schedule_short?: string;
  reuse_conversation: boolean;
  model?: string;
  model_short?: string;
  can_edit_model?: boolean;
  has_sidecar: boolean;
  has_cli_grant: boolean;
  sidecar_path: string;
  sidecar_uri: string;
  sidecar_json?: string;
  access_grants: string[];
  prompt_preview: string;
  configured: boolean;
  every: string;
  effective_every: string;
  title_prefix: string;
  run_interval_days: number;
  timezone: string;
  title_preview: string;
  state: TaskRunState | null;
  progress: CycleProgress | null;
}

interface AppState {
  config_path: string;
  state_path: string;
  cli_path: string;
  sidecars_dir: string;
  timezone: string;
  default_every: string;
  today: string;
  summary: {
    total: number;
    reuse_count: number;
    configured_count: number;
    active_rotation_count: number;
  };
  automations: AutomationItem[];
}

type CadenceMode = 'weekly' | 'monthly' | 'days' | 'off';
type InspectorTab = 'policy' | 'history' | 'config';

interface TaskDraft {
  mode: CadenceMode;
  customDays: number;
  titlePrefix: string;
  runIntervalDays: number;
  timezone: string;
  model: string;
}

const MODEL_PRESETS: Array<{ value: string; label: string }> = [
  { value: '', label: '默认 (flash)' },
  { value: 'flash_lite', label: 'flash_lite' },
  { value: 'pro', label: 'pro' },
  { value: 'gemini-4-neon-high', label: 'neon-high' },
  { value: 'gemini-4-neon-medium', label: 'neon-medium' },
  { value: 'gemini-4-carbon-high', label: 'carbon-high' },
  { value: 'gemini-4-hydrogen-high', label: 'hydrogen-high' },
];

const app = new App({ name: 'agy-automation', version: '0.3.0' }, {});
let currentState: AppState | null = null;
let selectedTaskId: string | null = null;
let activeTab: InspectorTab = 'policy';
let busy = false;
let toastTimer: number | null = null;
let advancedExpanded = new Set<string>();
let sidecarPaneOpen = false;
const drafts = new Map<string, TaskDraft>();

// Global settings modal draft
let modalEveryDraft = 'weekly';

const topSummaryEl = document.getElementById('topSummary')!;
const masterCountEl = document.getElementById('masterCount')!;
const masterListEl = document.getElementById('masterList')!;
const detailPaneEl = document.getElementById('detailPane')!;
const sidecarPaneEl = document.getElementById('sidecarPane')!;
const refreshBtn = document.getElementById('refreshBtn') as HTMLButtonElement;
const settingsBtn = document.getElementById('settingsBtn') as HTMLButtonElement;
const settingsModalEl = document.getElementById('settingsModal')!;
const closeSettingsBtn = document.getElementById('closeSettingsBtn') as HTMLButtonElement;
const cancelSettingsBtn = document.getElementById('cancelSettingsBtn') as HTMLButtonElement;
const saveSettingsBtn = document.getElementById('saveSettingsBtn') as HTMLButtonElement;
const globalTzInput = document.getElementById('globalTzInput') as HTMLInputElement;
const globalEverySeg = document.getElementById('globalEverySeg')!;
const modalCfgPathEl = document.getElementById('modalCfgPath')!;
const modalStatePathEl = document.getElementById('modalStatePath')!;
const copyCfgPathBtn = document.getElementById('copyCfgPathBtn') as HTMLButtonElement;
const copyStatePathBtn = document.getElementById('copyStatePathBtn') as HTMLButtonElement;
const toastEl = document.getElementById('toast')!;

function showToast(msg: string, isError = false) {
  toastEl.textContent = msg;
  toastEl.classList.toggle('error', isError);
  toastEl.classList.add('show');
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl.classList.remove('show');
  }, 2400);
}

async function copyText(text: string, label = '内容') {
  if (!text) return;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      showToast(`已复制${label}`);
      return;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    showToast(`已复制${label}`);
  } catch {
    showToast(`复制${label}失败`, true);
  }
}

function parseDays(every: string): number | null {
  const m = /^([1-9][0-9]*)d$/i.exec(every.trim());
  return m ? parseInt(m[1], 10) : null;
}

function modeFromEvery(every: string): CadenceMode {
  const norm = every.trim().toLowerCase();
  if (norm === 'weekly') return 'weekly';
  if (norm === 'monthly') return 'monthly';
  if (norm === 'off' || norm === 'never') return 'off';
  if (parseDays(norm) !== null) return 'days';
  return 'weekly';
}

function everyFromDraft(d: TaskDraft): string {
  return d.mode === 'days' ? `${Math.max(1, d.customDays)}d` : d.mode;
}

function shortCadenceBadge(item: AutomationItem): { text: string; isOff: boolean } {
  if (!item.configured) return { text: '未配置', isOff: true };
  if (item.every === 'weekly') return { text: '每周', isOff: false };
  if (item.every === 'monthly') return { text: '每月', isOff: false };
  if (item.every === 'off') return { text: '暂停', isOff: true };
  return { text: item.every, isOff: false };
}

function isoWeekInfo(dateStr: string): { year: number; week: number; start: string; endMmDd: string } {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay() || 7;
  const monday = new Date(dt.getTime() - (day - 1) * 86400000);
  const sunday = new Date(monday.getTime() + 6 * 86400000);
  const thursday = new Date(monday.getTime() + 3 * 86400000);
  const isoYear = thursday.getUTCFullYear();
  const jan1 = new Date(Date.UTC(isoYear, 0, 1));
  const week = Math.ceil(((thursday.getTime() - jan1.getTime()) / 86400000 + 1) / 7);
  const pad = (n: number) => String(n).padStart(2, '0');
  const start = `${monday.getUTCFullYear()}-${pad(monday.getUTCMonth() + 1)}-${pad(monday.getUTCDate())}`;
  const endMmDd = `${pad(sunday.getUTCMonth() + 1)}-${pad(sunday.getUTCDate())}`;
  return { year: isoYear, week, start, endMmDd };
}

function computePreview(prefix: string, every: string, todayStr: string): string {
  const clean = prefix.trim();
  if (!clean) return '（未设置标题前缀，保持默认标题）';
  const norm = every.trim().toLowerCase();
  if (norm === 'weekly') {
    const info = isoWeekInfo(todayStr);
    return `${clean} · ${info.start}~${info.endMmDd} (W${String(info.week).padStart(2, '0')})`;
  }
  if (norm === 'monthly') {
    return `${clean} · ${todayStr.slice(0, 7)}`;
  }
  const n = parseDays(norm);
  if (n !== null) {
    if (n === 1) return `${clean} · ${todayStr} (1d)`;
    const [y, m, d] = todayStr.split('-').map(Number);
    const end = new Date(Date.UTC(y, m - 1, d) + (n - 1) * 86400000);
    const pad = (v: number) => String(v).padStart(2, '0');
    return `${clean} · ${todayStr}~${pad(end.getUTCMonth() + 1)}-${pad(end.getUTCDate())} (${n}d)`;
  }
  return `${clean} · ${todayStr}`;
}

function formatRunTime(iso?: string): string {
  if (!iso) return '-';
  const m = /^\d{4}-(\d{2}-\d{2})T(\d{2}:\d{2})/.exec(iso);
  return m ? `${m[1]} ${m[2]}` : iso;
}

function actionBadgeInfo(action?: string): { label: string; cls: string } {
  switch (action) {
    case 'archived':
      return { label: '已归档', cls: 'pill-ok' };
    case 'archive_pending':
      return { label: '待结束归档', cls: 'pill-warn' };
    case 'archive_timeout':
      return { label: '等待空闲超时', cls: 'pill-danger' };
    case 'titled':
      return { label: '已更新标题', cls: 'pill-ok' };
    case 'kept':
      return { label: '保持复用', cls: 'pill-ok' };
    default:
      return { label: action || '-', cls: '' };
  }
}

function translateReason(reason?: string): string {
  if (!reason) return '无详细说明';
  if (reason.includes('timeout_waiting_idle')) {
    return '等待会话空闲超时，未强行归档（下次运行自动重试）';
  }
  if (reason === 'forced') return '手动强制归档';
  if (reason === 'already_archived') return '会话已处于归档状态';
  if (reason === 'rotation_off') return '已暂停自动归档，继续复用当前会话';
  if (reason === 'every_1d') return '按每日新建策略（1d）执行归档';

  let m = /^same_iso_week:(.+)$/.exec(reason);
  if (m) return `仍处同一自然周（${m[1]}），继续复用`;

  m = /^end_of_iso_week:(.+)$/.exec(reason);
  if (m) return `自然周（${m[1]}）末次运行，结束后自动归档`;

  m = /^crossed_iso_week:(.+)->(.+)$/.exec(reason);
  if (m) return `已跨周（${m[1]} → ${m[2]}），结束后补归档`;

  m = /^same_month:(.+)$/.exec(reason);
  if (m) return `仍处同一自然月（${m[1]}），继续复用`;

  m = /^end_of_month:(.+)$/.exec(reason);
  if (m) return `自然月（${m[1]}）末次运行，结束后自动归档`;

  m = /^crossed_month:(.+)->(.+)$/.exec(reason);
  if (m) return `已跨月（${m[1]} → ${m[2]}），结束后补归档`;

  m = /^within_(\d+)d:age=(\d+)d$/.exec(reason);
  if (m) return `处于 ${m[1]} 天窗口内（已复用 ${Number(m[2]) + 1} 天），继续复用`;

  m = /^reached_(\d+)d:age=(\d+)d,step=(\d+)d$/.exec(reason);
  if (m) return `达到 ${m[1]} 天归档窗口，结束后自动归档`;

  return reason;
}

function taskStatusTone(item: AutomationItem): 'ok' | 'warn' | 'danger' | 'muted' {
  if (!item.configured || item.every === 'off') return 'muted';
  if (!item.reuse_conversation || (item.has_sidecar && !item.has_cli_grant)) return 'warn';
  const act = item.state?.last_action;
  if (act === 'archive_timeout') return 'danger';
  if (act === 'archive_pending') return 'warn';
  if (item.state?.last_run_at) return 'ok';
  return 'muted';
}

function shortProgressText(item: AutomationItem): string {
  if (!item.configured) return '未配置轮换';
  if (item.every === 'off') return '已暂停轮换';
  if (!item.progress) return '待首次运行';
  if (item.state?.last_action === 'archive_pending') return '待结束归档…';
  if (item.state?.last_action === 'archive_timeout') return '等待空闲超时';
  if (item.progress.archived) return '已归档 · 下次新开';
  const firstPart = item.progress.label.split(' · ')[0];
  return firstPart || item.progress.label;
}

function makeDefaultDraft(item: AutomationItem, globalTz: string): TaskDraft {
  return {
    mode: modeFromEvery(item.effective_every),
    customDays: parseDays(item.effective_every) ?? 10,
    titlePrefix: item.title_prefix || '',
    runIntervalDays: item.run_interval_days || 1,
    timezone: item.timezone && item.timezone !== globalTz ? item.timezone : '',
    model: item.model || '',
  };
}

function getDraft(item: AutomationItem): TaskDraft {
  const existing = drafts.get(item.id);
  if (existing) return existing;
  const globalTz = currentState?.timezone || 'Asia/Shanghai';
  const fresh = makeDefaultDraft(item, globalTz);
  drafts.set(item.id, fresh);
  return fresh;
}

function isRotationDirty(item: AutomationItem): boolean {
  const d = drafts.get(item.id);
  if (!d || !currentState) return false;
  const base = makeDefaultDraft(item, currentState.timezone);
  const everyChanged =
    !item.configured
      ? everyFromDraft(d) !== everyFromDraft(base) || d.titlePrefix.trim() !== '' || d.runIntervalDays !== 1 || d.timezone.trim() !== ''
      : everyFromDraft(d) !== item.effective_every;
  return (
    everyChanged ||
    d.titlePrefix.trim() !== base.titlePrefix.trim() ||
    d.runIntervalDays !== base.runIntervalDays ||
    d.timezone.trim() !== base.timezone.trim()
  );
}

function isModelDirty(item: AutomationItem): boolean {
  if (!item.can_edit_model) return false;
  const d = drafts.get(item.id);
  if (!d) return false;
  return d.model.trim() !== (item.model || '').trim();
}

function isTaskDirty(item: AutomationItem): boolean {
  return isRotationDirty(item) || isModelDirty(item);
}

async function saveCurrentTask(item: AutomationItem) {
  if (busy || !currentState) return;
  const d = getDraft(item);
  const rotDirty = isRotationDirty(item);
  const modelDirty = isModelDirty(item);
  if (d.mode === 'days' && (!Number.isFinite(d.customDays) || d.customDays < 1)) {
    showToast('自定义天数必须为正整数', true);
    return;
  }
  const targetEvery = everyFromDraft(d);
  busy = true;
  refreshBtn.disabled = true;
  try {
    let res;
    if (!rotDirty && modelDirty) {
      res = await app.callServerTool({
        name: 'app_set_model',
        arguments: {
          task: item.id,
          model: d.model.trim(),
        },
      });
    } else {
      const payload: Record<string, unknown> = {
        task: item.id,
        every: targetEvery,
        title_prefix: d.titlePrefix.trim(),
        run_interval_days: Math.max(1, Math.round(d.runIntervalDays)),
        timezone: d.timezone.trim(),
      };
      if (modelDirty) {
        payload.model = d.model.trim();
      }
      res = await app.callServerTool({
        name: 'app_set_rotation',
        arguments: payload,
      });
    }
    if (res.isError) {
      const errText = res.content?.[0] && 'text' in res.content[0] ? res.content[0].text : '保存失败';
      showToast(errText, true);
      return;
    }
    drafts.delete(item.id);
    if (res.structuredContent) {
      render(res.structuredContent as unknown as AppState);
    }
    if (!rotDirty && modelDirty) {
      showToast(`已切换 ${item.display_name} 模型 → ${d.model.trim() || '默认 (flash)'}`);
    } else if (modelDirty) {
      showToast(`已保存 ${item.display_name}（${targetEvery} · ${d.model.trim() || 'flash'}）`);
    } else {
      showToast(`已保存 ${item.display_name}（${targetEvery}）`);
    }
  } catch (err) {
    showToast(`保存失败: ${String(err)}`, true);
  } finally {
    busy = false;
    refreshBtn.disabled = false;
  }
}

async function removeTaskPolicy(item: AutomationItem) {
  if (busy) return;
  busy = true;
  refreshBtn.disabled = true;
  try {
    const res = await app.callServerTool({
      name: 'app_remove_rotation',
      arguments: { task: item.id },
    });
    if (res.isError) {
      showToast('移除失败', true);
      return;
    }
    drafts.delete(item.id);
    if (res.structuredContent) {
      render(res.structuredContent as unknown as AppState);
    }
    showToast(`已移除 ${item.display_name} 的自定义策略`);
  } catch (err) {
    showToast(`移除失败: ${String(err)}`, true);
  } finally {
    busy = false;
    refreshBtn.disabled = false;
  }
}

async function reloadState(quiet = false) {
  if (busy) return;
  busy = true;
  refreshBtn.disabled = true;
  try {
    const res = await app.callServerTool({
      name: 'app_list_automations',
      arguments: {},
    });
    if (res.structuredContent) {
      render(res.structuredContent as unknown as AppState);
      if (!quiet) showToast('已刷新');
    }
  } catch (err) {
    showToast(`刷新失败: ${String(err)}`, true);
  } finally {
    busy = false;
    refreshBtn.disabled = false;
  }
}

/* ---------------- Global Settings Modal ---------------- */

function renderGlobalEverySeg() {
  globalEverySeg.innerHTML = '';
  const options: Array<{ key: string; label: string }> = [
    { key: 'weekly', label: '每周' },
    { key: 'monthly', label: '每月' },
    { key: '7d', label: '7d' },
    { key: '14d', label: '14d' },
    { key: 'off', label: '暂停' },
  ];
  for (const opt of options) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `seg-btn ${modalEveryDraft === opt.key ? 'active' : ''}`;
    b.textContent = opt.label;
    b.onclick = () => {
      modalEveryDraft = opt.key;
      renderGlobalEverySeg();
    };
    globalEverySeg.appendChild(b);
  }
}

function openSettingsModal() {
  if (!currentState) return;
  globalTzInput.value = currentState.timezone || 'Asia/Shanghai';
  modalEveryDraft = currentState.default_every || 'weekly';
  modalCfgPathEl.textContent = currentState.config_path;
  modalStatePathEl.textContent = currentState.state_path;
  renderGlobalEverySeg();
  settingsModalEl.classList.add('open');
}

function closeSettingsModal() {
  settingsModalEl.classList.remove('open');
}

async function saveGlobalSettings() {
  if (busy) return;
  const tz = globalTzInput.value.trim();
  if (!tz) {
    showToast('默认时区不能为空', true);
    return;
  }
  busy = true;
  saveSettingsBtn.disabled = true;
  try {
    const res = await app.callServerTool({
      name: 'app_set_defaults',
      arguments: { timezone: tz, default_every: modalEveryDraft },
    });
    if (res.isError) {
      const errText = res.content?.[0] && 'text' in res.content[0] ? res.content[0].text : '保存失败';
      showToast(errText, true);
      return;
    }
    closeSettingsModal();
    if (res.structuredContent) {
      render(res.structuredContent as unknown as AppState);
    }
    showToast('已更新全局默认设置');
  } catch (err) {
    showToast(`保存失败: ${String(err)}`, true);
  } finally {
    busy = false;
    saveSettingsBtn.disabled = false;
  }
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function highlightJson(raw: string): string {
  const escaped = escapeHtml(raw);
  return escaped.replace(
    /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g,
    (match) => {
      if (match.startsWith('"')) {
        if (match.endsWith(':')) {
          return `<span class="json-key">${match}</span>`;
        }
        return `<span class="json-str">${match}</span>`;
      }
      if (/^(true|false|null)$/.test(match)) {
        return `<span class="json-lit">${match}</span>`;
      }
      return `<span class="json-num">${match}</span>`;
    },
  );
}

function toggleSidecarPane(force?: boolean) {
  sidecarPaneOpen = force !== undefined ? force : !sidecarPaneOpen;
  if (currentState) {
    renderDetailPane(currentState);
    renderSidecarPane(currentState);
  }
}

function renderSidecarPane(state: AppState) {
  const item = state.automations.find((a) => a.id === selectedTaskId);
  if (!sidecarPaneOpen || !item) {
    sidecarPaneEl.classList.remove('open');
    sidecarPaneEl.innerHTML = '';
    return;
  }

  sidecarPaneEl.classList.add('open');
  sidecarPaneEl.innerHTML = '';

  const head = document.createElement('div');
  head.className = 'sidecar-pane-head';

  const title = document.createElement('div');
  title.className = 'sidecar-pane-title';
  title.innerHTML = `<span class="mono" style="color:var(--accent)">{}</span><span>sidecar.json</span><span class="insp-id-chip"></span>`;
  (title.querySelector('.insp-id-chip') as HTMLElement).textContent = item.id;

  const actions = document.createElement('div');
  actions.className = 'sidecar-pane-actions';

  if (item.sidecar_json) {
    const copyJsonBtn = document.createElement('button');
    copyJsonBtn.type = 'button';
    copyJsonBtn.className = 'btn btn-ghost';
    copyJsonBtn.textContent = '复制 JSON';
    copyJsonBtn.onclick = () => void copyText(item.sidecar_json!, 'sidecar.json 内容');
    actions.appendChild(copyJsonBtn);
  }

  if (item.sidecar_path) {
    const copyPathBtn = document.createElement('button');
    copyPathBtn.type = 'button';
    copyPathBtn.className = 'btn btn-ghost';
    copyPathBtn.textContent = '复制路径';
    copyPathBtn.onclick = () => void copyText(item.sidecar_path, '配置路径');
    actions.appendChild(copyPathBtn);
  }

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'btn btn-ghost';
  closeBtn.title = '关闭侧边查看器 (Esc)';
  closeBtn.textContent = '✕';
  closeBtn.onclick = () => toggleSidecarPane(false);
  actions.appendChild(closeBtn);

  head.appendChild(title);
  head.appendChild(actions);
  sidecarPaneEl.appendChild(head);

  if (item.sidecar_path) {
    const pathBar = document.createElement('div');
    pathBar.className = 'sidecar-pane-path';
    pathBar.title = item.sidecar_path;
    pathBar.textContent = item.sidecar_path;
    sidecarPaneEl.appendChild(pathBar);
  }

  const body = document.createElement('div');
  body.className = 'sidecar-pane-body';
  if (item.sidecar_json) {
    const pre = document.createElement('pre');
    pre.className = 'json-pre';
    pre.innerHTML = highlightJson(item.sidecar_json);
    body.appendChild(pre);
  } else {
    body.innerHTML = '<div class="empty-state">未找到对应的 sidecar.json 文件。</div>';
  }
  sidecarPaneEl.appendChild(body);
}

/* ---------------- Master List Render ---------------- */

function renderMasterList(state: AppState) {
  masterCountEl.textContent = String(state.automations.length);
  masterListEl.innerHTML = '';

  if (!state.automations.length) {
    masterListEl.innerHTML = `<div class="empty-state" style="margin:8px;">暂未发现定时任务</div>`;
    return;
  }

  for (const item of state.automations) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = `task-row ${item.id === selectedTaskId ? 'selected' : ''}`;
    row.onclick = () => {
      if (selectedTaskId !== item.id) {
        selectedTaskId = item.id;
        renderMasterList(state);
        renderDetailPane(state);
        renderSidecarPane(state);
      }
    };

    const tone = taskStatusTone(item);
    const badge = shortCadenceBadge(item);
    const dirty = isTaskDirty(item);

    const line1 = document.createElement('div');
    line1.className = 'task-row-line1';

    const titleGroup = document.createElement('div');
    titleGroup.className = 'task-row-title-group';

    const dot = document.createElement('span');
    dot.className = `status-dot ${tone}`;
    titleGroup.appendChild(dot);

    const nameEl = document.createElement('span');
    nameEl.className = 'task-row-name';
    nameEl.textContent = item.display_name;
    titleGroup.appendChild(nameEl);

    if (dirty) {
      const pip = document.createElement('span');
      pip.className = 'dirty-pip';
      pip.title = '有未保存更改';
      titleGroup.appendChild(pip);
    }

    const badgeEl = document.createElement('span');
    badgeEl.className = `cadence-badge ${badge.isOff ? 'off' : ''}`;
    badgeEl.textContent = badge.text;

    line1.appendChild(titleGroup);
    line1.appendChild(badgeEl);
    row.appendChild(line1);

    const line2 = document.createElement('div');
    line2.className = 'task-row-line2';

    const schedGroup = document.createElement('span');
    schedGroup.style.display = 'inline-flex';
    schedGroup.style.alignItems = 'center';
    schedGroup.style.gap = '6px';
    schedGroup.style.minWidth = '0';

    const schedEl = document.createElement('span');
    schedEl.className = 'task-row-sched';
    schedEl.textContent = item.schedule_short || item.schedule_human;
    schedGroup.appendChild(schedEl);

    if (item.has_sidecar) {
      const mEl = document.createElement('span');
      mEl.className = 'task-row-model';
      mEl.title = `当前模型: ${item.model || 'flash (默认)'}`;
      mEl.textContent = item.model_short || 'flash(默认)';
      schedGroup.appendChild(mEl);
    }
    line2.appendChild(schedGroup);

    const progEl = document.createElement('span');
    progEl.className = 'task-row-prog-text';
    progEl.textContent = shortProgressText(item);
    line2.appendChild(progEl);
    row.appendChild(line2);

    if (item.progress && item.progress.percent !== null) {
      const track = document.createElement('div');
      track.className = 'hairline-track';
      const fill = document.createElement('div');
      const fillTone =
        item.state?.last_action === 'archive_timeout'
          ? 'danger'
          : item.state?.last_action === 'archive_pending'
          ? 'warn'
          : item.progress.archived
          ? 'ok'
          : '';
      fill.className = `hairline-fill ${fillTone}`;
      fill.style.width = `${Math.max(4, Math.min(100, item.progress.percent))}%`;
      track.appendChild(fill);
      row.appendChild(track);
    }

    masterListEl.appendChild(row);
  }
}

/* ---------------- Detail Inspector Render ---------------- */

function renderDetailPane(state: AppState) {
  const item = state.automations.find((a) => a.id === selectedTaskId);
  detailPaneEl.innerHTML = '';

  if (!item) {
    detailPaneEl.innerHTML = `<div class="empty-pane">请从左侧选择一条定时自动化任务查看或编辑。</div>`;
    return;
  }

  // 1. Fixed Inspector Header
  const header = document.createElement('div');
  header.className = 'inspector-header';

  const titleRow = document.createElement('div');
  titleRow.className = 'insp-title-row';

  const titleBlock = document.createElement('div');
  titleBlock.className = 'insp-title-block';

  const titleMain = document.createElement('div');
  titleMain.className = 'insp-title-main';

  const idxSpan = document.createElement('span');
  idxSpan.className = 'insp-idx';
  idxSpan.textContent = `#${item.index}`;
  titleMain.appendChild(idxSpan);

  const h2 = document.createElement('h2');
  h2.textContent = item.display_name;
  titleMain.appendChild(h2);

  const idChip = document.createElement('span');
  idChip.className = 'insp-id-chip';
  idChip.textContent = item.id;
  titleMain.appendChild(idChip);

  titleBlock.appendChild(titleMain);

  const metaRow = document.createElement('div');
  metaRow.className = 'insp-meta-row';

  const schedPill = document.createElement('span');
  schedPill.className = 'pill';
  schedPill.title = item.schedule;
  schedPill.textContent = item.schedule_human;
  metaRow.appendChild(schedPill);

  const reusePill = document.createElement('span');
  reusePill.className = `pill ${item.reuse_conversation ? 'pill-ok' : 'pill-warn'}`;
  reusePill.textContent = item.reuse_conversation ? '复用会话' : '每次新建';
  metaRow.appendChild(reusePill);

  if (item.has_sidecar) {
    const modelPill = document.createElement('button');
    modelPill.type = 'button';
    modelPill.className = 'pill pill-model';
    modelPill.title = '点击切换到「轮换策略」修改执行模型';
    modelPill.textContent = `✦ ${item.model || 'flash (默认)'}`;
    modelPill.onclick = () => {
      activeTab = 'policy';
      renderDetailPane(state);
      const input = detailPaneEl.querySelector<HTMLInputElement>('#modelIdInput');
      if (input) input.focus();
    };
    metaRow.appendChild(modelPill);
  }

  if (item.has_sidecar && !item.has_cli_grant) {
    const grantPill = document.createElement('span');
    grantPill.className = 'pill pill-warn';
    grantPill.textContent = '未授权 CLI';
    metaRow.appendChild(grantPill);
  }

  titleBlock.appendChild(metaRow);
  titleRow.appendChild(titleBlock);

  if (item.sidecar_json) {
    const sideBtn = document.createElement('button');
    sideBtn.type = 'button';
    sideBtn.className = `btn ${sidecarPaneOpen ? 'btn-active' : ''}`;
    sideBtn.textContent = sidecarPaneOpen ? '{} 收起 sidecar.json' : '{} sidecar.json';
    sideBtn.title = '在右侧边栏打开/收起 sidecar.json';
    sideBtn.onclick = () => toggleSidecarPane();
    titleRow.appendChild(sideBtn);
  }

  header.appendChild(titleRow);

  // Live Cycle Overview strip
  const cycleBox = document.createElement('div');
  cycleBox.className = 'cycle-overview';

  const cycleTop = document.createElement('div');
  cycleTop.className = 'cycle-overview-top';

  const cycleLeft = document.createElement('div');
  cycleLeft.className = 'cycle-left';

  if (item.state?.last_run_at) {
    const act = actionBadgeInfo(item.state.last_action);
    const actPill = document.createElement('span');
    actPill.className = `pill ${act.cls}`;
    actPill.textContent = act.label;
    cycleLeft.appendChild(actPill);

    const timeSpan = document.createElement('span');
    timeSpan.style.color = 'var(--fg-2)';
    timeSpan.textContent = `最近运行 ${formatRunTime(item.state.last_run_at)}`;
    cycleLeft.appendChild(timeSpan);

    if (item.state.conversation_title) {
      const convTitle = document.createElement('span');
      convTitle.style.color = 'var(--fg-1)';
      convTitle.style.fontWeight = '540';
      convTitle.textContent = `· ${item.state.conversation_title}`;
      cycleLeft.appendChild(convTitle);
    }

    if (item.state.conversation_id) {
      const cidBtn = document.createElement('button');
      cidBtn.type = 'button';
      cidBtn.className = 'conv-link-chip';
      cidBtn.title = `点击复制完整会话 ID: ${item.state.conversation_id}`;
      cidBtn.textContent = `${item.state.conversation_id.slice(0, 8)} ⧉`;
      cidBtn.onclick = () => void copyText(item.state!.conversation_id!, '会话 ID');
      cycleLeft.appendChild(cidBtn);
    }
  } else {
    const noneSpan = document.createElement('span');
    noneSpan.style.color = 'var(--fg-3)';
    noneSpan.textContent = '尚未记录 CLI 轮换运行（下次定时触发后自动采集周期进度与历史）';
    cycleLeft.appendChild(noneSpan);
  }

  cycleTop.appendChild(cycleLeft);

  if (item.progress) {
    const progText = document.createElement('span');
    progText.style.color = 'var(--fg-2)';
    progText.style.fontSize = '11.5px';
    progText.textContent = item.progress.label;
    cycleTop.appendChild(progText);
  }

  cycleBox.appendChild(cycleTop);

  if (item.progress && item.progress.percent !== null) {
    const track = document.createElement('div');
    track.className = 'cycle-bar-track';
    const fill = document.createElement('div');
    const tone =
      item.state?.last_action === 'archive_timeout'
        ? 'danger'
        : item.state?.last_action === 'archive_pending'
        ? 'warn'
        : item.progress.archived
        ? 'ok'
        : '';
    fill.className = `cycle-bar-fill ${tone}`;
    fill.style.width = `${Math.max(4, Math.min(100, item.progress.percent))}%`;
    track.appendChild(fill);
    cycleBox.appendChild(track);
  }

  header.appendChild(cycleBox);

  // Segmented Tab Bar
  const tabBar = document.createElement('div');
  tabBar.className = 'tab-bar';
  const histCount = item.state?.history?.length || 0;
  const issueCount =
    (item.has_sidecar && !item.reuse_conversation ? 1 : 0) +
    (item.has_sidecar && !item.has_cli_grant ? 1 : 0);

  const tabs: Array<{ id: InspectorTab; label: string; count?: number }> = [
    { id: 'policy', label: '轮换策略' },
    { id: 'history', label: '运行账本', count: histCount },
    { id: 'config', label: '配置与权限', count: issueCount > 0 ? issueCount : undefined },
  ];

  for (const t of tabs) {
    const tb = document.createElement('button');
    tb.type = 'button';
    tb.className = `tab-btn ${activeTab === t.id ? 'active' : ''}`;
    tb.textContent = t.label;
    if (t.count !== undefined) {
      const cnt = document.createElement('span');
      cnt.className = 'tab-count';
      cnt.textContent = String(t.count);
      tb.appendChild(cnt);
    }
    tb.onclick = () => {
      activeTab = t.id;
      renderDetailPane(state);
    };
    tabBar.appendChild(tb);
  }
  header.appendChild(tabBar);
  detailPaneEl.appendChild(header);

  // 2. Scrollable Body
  const body = document.createElement('div');
  body.className = 'inspector-body';
  const inner = document.createElement('div');
  inner.className = 'inspector-inner';

  if (activeTab === 'policy') {
    renderPolicyTab(inner, item, state);
    body.appendChild(inner);
    detailPaneEl.appendChild(body);
    renderSaveBar(detailPaneEl, item, state);
  } else if (activeTab === 'history') {
    renderHistoryTab(inner, item);
    body.appendChild(inner);
    detailPaneEl.appendChild(body);
  } else {
    renderConfigTab(inner, item, state);
    body.appendChild(inner);
    detailPaneEl.appendChild(body);
  }
}

/* ---------------- Tab 1: Policy Editor ---------------- */

function renderPolicyTab(container: HTMLElement, item: AutomationItem, state: AppState) {
  const draft = getDraft(item);

  // Live preview element updated dynamically
  const previewValEl = document.createElement('span');
  previewValEl.className = 'preview-value';

  const syncDirtyIndicators = () => {
    previewValEl.textContent = computePreview(draft.titlePrefix, everyFromDraft(draft), state.today);
    renderMasterList(state);
    const bar = detailPaneEl.querySelector('.save-bar');
    if (bar) {
      bar.remove();
      renderSaveBar(detailPaneEl, item, state);
    }
  };

  // Unified full-width Linear settings panel
  const panel = document.createElement('div');
  panel.className = 'settings-panel';

  // Row 0: Execution Model (sidecar.json --model)
  const rowModel = document.createElement('div');
  rowModel.className = 'setting-row';

  const infoModel = document.createElement('div');
  infoModel.className = 'setting-info';
  infoModel.innerHTML = `
    <div class="section-title">执行模型</div>
    <div class="section-desc">直接读写 sidecar.json 中的 <span class="mono">--model</span> 参数，保存后约 10 秒内由 Antigravity 自动热重载生效。</div>
  `;

  const ctrlModel = document.createElement('div');
  ctrlModel.className = 'setting-control';

  if (item.can_edit_model) {
    const presetBar = document.createElement('div');
    presetBar.className = 'model-presets';

    const modelInput = document.createElement('input');
    modelInput.id = 'modelIdInput';
    modelInput.type = 'text';
    modelInput.className = 'text-input mono';
    modelInput.placeholder = '留空使用默认 flash，或输入模型 ID（如 gemini-4-neon-xhigh）';
    modelInput.value = draft.model;

    const presetBtns: Array<{ value: string; el: HTMLButtonElement }> = [];
    const syncModelChips = () => {
      const cur = draft.model.trim();
      for (const pb of presetBtns) {
        pb.el.classList.toggle('active', pb.value === cur);
      }
    };

    for (const p of MODEL_PRESETS) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip';
      chip.textContent = p.label;
      chip.title = p.value || '省略 --model，使用 Antigravity 默认 flash 档位';
      chip.onclick = () => {
        draft.model = p.value;
        modelInput.value = p.value;
        syncModelChips();
        syncDirtyIndicators();
      };
      presetBtns.push({ value: p.value, el: chip });
      presetBar.appendChild(chip);
    }

    modelInput.oninput = () => {
      draft.model = modelInput.value;
      syncModelChips();
      syncDirtyIndicators();
    };

    const modelInner = document.createElement('div');
    modelInner.className = 'setting-control-wide';
    modelInner.appendChild(presetBar);
    modelInner.appendChild(modelInput);
    ctrlModel.appendChild(modelInner);
    syncModelChips();
  } else {
    const noEdit = document.createElement('div');
    noEdit.style.fontSize = '12px';
    noEdit.style.color = 'var(--fg-3)';
    noEdit.textContent = item.has_sidecar
      ? '当前任务不是标准 agentapi new-conversation 调度，不支持直接注入 --model。'
      : '未发现对应的 sidecar.json。';
    ctrlModel.appendChild(noEdit);
  }

  rowModel.appendChild(infoModel);
  rowModel.appendChild(ctrlModel);
  panel.appendChild(rowModel);

  // Row 1: Cadence
  const rowCadence = document.createElement('div');
  rowCadence.className = 'setting-row';

  const infoCadence = document.createElement('div');
  infoCadence.className = 'setting-info';
  infoCadence.innerHTML = `
    <div class="section-title">归档周期</div>
    <div class="section-desc">达到周期末尾的运行完成后，会在会话自然空闲时自动归档，下次定时触发自动开启新会话。</div>
  `;

  const ctrlCadence = document.createElement('div');
  ctrlCadence.className = 'setting-control';

  const seg = document.createElement('div');
  seg.className = 'segmented';

  const customRow = document.createElement('div');
  customRow.className = 'custom-days-row';

  const modes: Array<{ key: CadenceMode; label: string }> = [
    { key: 'weekly', label: '每周' },
    { key: 'monthly', label: '每月' },
    { key: 'days', label: '每 N 天' },
    { key: 'off', label: '暂停归档' },
  ];

  const segBtns: Record<string, HTMLButtonElement> = {};
  const dayChips: Array<{ days: number; el: HTMLButtonElement }> = [];

  const syncModeControls = () => {
    for (const m of modes) {
      segBtns[m.key].classList.toggle('active', draft.mode === m.key);
    }
    customRow.style.display = draft.mode === 'days' ? 'flex' : 'none';
    for (const c of dayChips) {
      c.el.classList.toggle('active', draft.mode === 'days' && draft.customDays === c.days);
    }
  };

  for (const m of modes) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'seg-btn';
    b.textContent = m.label;
    b.onclick = () => {
      draft.mode = m.key;
      syncModeControls();
      syncDirtyIndicators();
    };
    segBtns[m.key] = b;
    seg.appendChild(b);
  }
  ctrlCadence.appendChild(seg);

  const dayInput = document.createElement('input');
  dayInput.type = 'number';
  dayInput.min = '1';
  dayInput.max = '365';
  dayInput.className = 'num-input';
  dayInput.value = String(draft.customDays);
  dayInput.oninput = () => {
    const v = parseInt(dayInput.value, 10);
    if (!Number.isNaN(v) && v >= 1) {
      draft.customDays = v;
      syncModeControls();
      syncDirtyIndicators();
    }
  };

  const dayUnit = document.createElement('span');
  dayUnit.style.fontSize = '12px';
  dayUnit.style.color = 'var(--fg-2)';
  dayUnit.textContent = '天 / 轮换';

  customRow.appendChild(dayInput);
  customRow.appendChild(dayUnit);

  for (const preset of [3, 7, 10, 14, 30]) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip';
    chip.textContent = `${preset}d`;
    chip.onclick = () => {
      draft.mode = 'days';
      draft.customDays = preset;
      dayInput.value = String(preset);
      syncModeControls();
      syncDirtyIndicators();
    };
    dayChips.push({ days: preset, el: chip });
    customRow.appendChild(chip);
  }
  ctrlCadence.appendChild(customRow);

  rowCadence.appendChild(infoCadence);
  rowCadence.appendChild(ctrlCadence);
  panel.appendChild(rowCadence);

  // Row 2: Title Prefix + Live Preview
  const rowTitle = document.createElement('div');
  rowTitle.className = 'setting-row';

  const infoTitle = document.createElement('div');
  infoTitle.className = 'setting-info';
  infoTitle.innerHTML = `
    <div class="section-title">周期标题前缀</div>
    <div class="section-desc">留空则不自动修改会话标题；填写后按归档周期自动拼接日期窗口。</div>
  `;

  const ctrlTitle = document.createElement('div');
  ctrlTitle.className = 'setting-control';

  const titleInner = document.createElement('div');
  titleInner.className = 'setting-control-wide';

  const prefixInput = document.createElement('input');
  prefixInput.type = 'text';
  prefixInput.className = 'text-input';
  prefixInput.placeholder = '例如：每日 AI Infra 雷达';
  prefixInput.value = draft.titlePrefix;
  prefixInput.oninput = () => {
    draft.titlePrefix = prefixInput.value;
    syncDirtyIndicators();
  };
  titleInner.appendChild(prefixInput);

  const previewBox = document.createElement('div');
  previewBox.className = 'preview-box';
  const prevLeft = document.createElement('div');
  prevLeft.innerHTML = '<span class="preview-label">标题预览：</span>';
  prevLeft.appendChild(previewValEl);
  previewBox.appendChild(prevLeft);

  const prevRight = document.createElement('span');
  prevRight.className = 'mono';
  prevRight.style.color = 'var(--fg-3)';
  prevRight.textContent = state.today;
  previewBox.appendChild(prevRight);

  titleInner.appendChild(previewBox);
  ctrlTitle.appendChild(titleInner);

  rowTitle.appendChild(infoTitle);
  rowTitle.appendChild(ctrlTitle);
  panel.appendChild(rowTitle);

  container.appendChild(panel);

  // Section 3: Collapsible Advanced Settings
  const hasCustomAdvanced = draft.runIntervalDays !== 1 || Boolean(draft.timezone.trim());
  if (hasCustomAdvanced) advancedExpanded.add(item.id);
  const isAdvOpen = advancedExpanded.has(item.id);

  const fold = document.createElement('div');
  fold.className = 'foldout';

  const foldBtn = document.createElement('button');
  foldBtn.type = 'button';
  foldBtn.className = 'foldout-toggle';

  const foldBody = document.createElement('div');
  foldBody.className = 'foldout-body';
  foldBody.style.display = isAdvOpen ? 'grid' : 'none';

  const updateFoldLabel = (open: boolean) => {
    const summaryParts: string[] = [];
    if (draft.runIntervalDays !== 1) summaryParts.push(`间隔 ${draft.runIntervalDays}d`);
    if (draft.timezone.trim()) summaryParts.push(`时区 ${draft.timezone.trim()}`);
    const extra = summaryParts.length ? `（${summaryParts.join(' · ')}）` : '（运行间隔 / 时区覆盖）';
    foldBtn.innerHTML = `<span>高级选项 ${extra}</span><span>${open ? '▲' : '▼'}</span>`;
  };
  updateFoldLabel(isAdvOpen);

  foldBtn.onclick = () => {
    if (advancedExpanded.has(item.id)) {
      advancedExpanded.delete(item.id);
      foldBody.style.display = 'none';
      updateFoldLabel(false);
    } else {
      advancedExpanded.add(item.id);
      foldBody.style.display = 'grid';
      updateFoldLabel(true);
    }
  };
  fold.appendChild(foldBtn);

  // Advanced field 1: run_interval_days
  const intervalField = document.createElement('div');
  intervalField.className = 'field-stack';
  intervalField.innerHTML = '<label class="field-label">运行间隔天数（周频任务建议设 7）</label>';
  const intervalWrap = document.createElement('div');
  intervalWrap.style.display = 'flex';
  intervalWrap.style.alignItems = 'center';
  intervalWrap.style.gap = '6px';

  const intInput = document.createElement('input');
  intInput.type = 'number';
  intInput.min = '1';
  intInput.max = '90';
  intInput.className = 'num-input';
  intInput.value = String(draft.runIntervalDays);
  intInput.oninput = () => {
    const v = parseInt(intInput.value, 10);
    if (!Number.isNaN(v) && v >= 1) {
      draft.runIntervalDays = v;
      updateFoldLabel(true);
      syncDirtyIndicators();
    }
  };
  intervalWrap.appendChild(intInput);

  for (const iv of [
    { d: 1, label: '每日 (1d)' },
    { d: 7, label: '每周 (7d)' },
  ]) {
    const c = document.createElement('button');
    c.type = 'button';
    c.className = `chip ${draft.runIntervalDays === iv.d ? 'active' : ''}`;
    c.textContent = iv.label;
    c.onclick = () => {
      draft.runIntervalDays = iv.d;
      intInput.value = String(iv.d);
      updateFoldLabel(true);
      syncDirtyIndicators();
      // update active classes
      intervalWrap.querySelectorAll('.chip').forEach((el) => el.classList.remove('active'));
      c.classList.add('active');
    };
    intervalWrap.appendChild(c);
  }
  intervalField.appendChild(intervalWrap);
  foldBody.appendChild(intervalField);

  // Advanced field 2: timezone override
  const tzField = document.createElement('div');
  tzField.className = 'field-stack';
  tzField.innerHTML = `<label class="field-label">单任务时区覆盖（留空则沿用 ${state.timezone}）</label>`;
  const tzInput = document.createElement('input');
  tzInput.type = 'text';
  tzInput.className = 'text-input mono';
  tzInput.placeholder = state.timezone;
  tzInput.value = draft.timezone;
  tzInput.oninput = () => {
    draft.timezone = tzInput.value;
    updateFoldLabel(true);
    syncDirtyIndicators();
  };
  tzField.appendChild(tzInput);
  foldBody.appendChild(tzField);

  fold.appendChild(foldBody);
  container.appendChild(fold);

  syncModeControls();
  previewValEl.textContent = computePreview(draft.titlePrefix, everyFromDraft(draft), state.today);
}

function renderSaveBar(parent: HTMLElement, item: AutomationItem, state: AppState) {
  const dirty = isTaskDirty(item);
  const bar = document.createElement('div');
  bar.className = 'save-bar';

  const left = document.createElement('div');
  left.className = `save-bar-left ${dirty ? 'dirty' : ''}`;
  if (dirty) {
    left.textContent = '● 有未保存的策略修改（快捷键 ⌘S 保存）';
  } else if (!item.configured) {
    left.textContent = `当前未配置自定义策略（默认沿用全局 ${state.default_every}）`;
  } else {
    left.textContent = `已同步至 ${state.config_path}`;
  }
  bar.appendChild(left);

  const right = document.createElement('div');
  right.className = 'save-bar-right';

  if (item.configured) {
    const rmBtn = document.createElement('button');
    rmBtn.type = 'button';
    rmBtn.className = 'btn btn-danger-ghost';
    rmBtn.textContent = '移除策略';
    rmBtn.onclick = () => void removeTaskPolicy(item);
    right.appendChild(rmBtn);
  }

  const discardBtn = document.createElement('button');
  discardBtn.type = 'button';
  discardBtn.className = 'btn';
  discardBtn.textContent = '放弃';
  discardBtn.disabled = !dirty;
  discardBtn.onclick = () => {
    drafts.delete(item.id);
    renderMasterList(state);
    renderDetailPane(state);
  };
  right.appendChild(discardBtn);

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'btn btn-primary';
  saveBtn.textContent = item.configured ? '保存更改' : '启用策略并保存';
  saveBtn.disabled = !dirty && item.configured;
  saveBtn.onclick = () => void saveCurrentTask(item);
  right.appendChild(saveBtn);

  bar.appendChild(right);
  parent.appendChild(bar);
}

/* ---------------- Tab 2: Run History ---------------- */

function renderHistoryTab(container: HTMLElement, item: AutomationItem) {
  const history = item.state?.history || [];
  if (!history.length) {
    container.innerHTML = `
      <div class="empty-state">
        暂无 CLI 轮换运行记录。<br/>
        等待下次定时触发，或在终端试跑 <span class="mono">agy-automation run --task ${item.id}</span> 后自动写入账本。
      </div>
    `;
    return;
  }

  const sec = document.createElement('div');
  sec.className = 'form-section';
  sec.innerHTML = `<div class="section-title">最近 ${history.length} 次轮换记录</div>`;

  const list = document.createElement('div');
  list.className = 'history-table';

  for (const h of history) {
    const row = document.createElement('div');
    row.className = 'history-item';

    const top = document.createElement('div');
    top.className = 'history-item-top';

    const left = document.createElement('div');
    left.className = 'history-item-left';

    const act = actionBadgeInfo(h.action);
    const pill = document.createElement('span');
    pill.className = `pill ${act.cls}`;
    pill.textContent = act.label;
    left.appendChild(pill);

    const reasonEl = document.createElement('span');
    reasonEl.className = 'history-reason';
    reasonEl.textContent = translateReason(h.reason);
    left.appendChild(reasonEl);

    const timeEl = document.createElement('span');
    timeEl.className = 'mono';
    timeEl.style.color = 'var(--fg-3)';
    timeEl.textContent = formatRunTime(h.run_at);

    top.appendChild(left);
    top.appendChild(timeEl);
    row.appendChild(top);

    const sub = document.createElement('div');
    sub.className = 'history-sub';

    const subLeft = document.createElement('div');
    subLeft.style.display = 'flex';
    subLeft.style.alignItems = 'center';
    subLeft.style.gap = '8px';
    subLeft.style.flexWrap = 'wrap';

    if (h.title) {
      const tSpan = document.createElement('span');
      tSpan.textContent = h.title;
      tSpan.style.color = 'var(--fg-2)';
      subLeft.appendChild(tSpan);
    }

    if (h.conversation_id) {
      const cidBtn = document.createElement('button');
      cidBtn.type = 'button';
      cidBtn.className = 'conv-link-chip';
      cidBtn.title = `点击复制会话 ID: ${h.conversation_id}`;
      cidBtn.textContent = `${h.conversation_id.slice(0, 8)} ⧉`;
      cidBtn.onclick = () => void copyText(h.conversation_id!, '会话 ID');
      subLeft.appendChild(cidBtn);
    }

    const subRight = document.createElement('span');
    subRight.className = 'mono';
    subRight.textContent = `${h.every || '-'} · ${h.reason || ''}`;

    sub.appendChild(subLeft);
    sub.appendChild(subRight);
    row.appendChild(sub);

    list.appendChild(row);
  }

  sec.appendChild(list);
  container.appendChild(sec);
}

/* ---------------- Tab 3: Config & Permissions ---------------- */

function renderConfigTab(container: HTMLElement, item: AutomationItem, state: AppState) {
  // 1. Health diagnostics banner
  const warnings: string[] = [];
  if (!item.has_sidecar) {
    warnings.push('未在 sidecars 目录下发现对应的 sidecar.json（可能是历史残留配置）。');
  } else {
    if (!item.reuse_conversation) {
      warnings.push('sidecar.json 未开启 --reuse-conversation：每次定时都会新建会话，周期轮换归档不会生效。');
    }
    if (!item.has_cli_grant) {
      warnings.push(`agent_permissions.access_grants 中尚未放行 agy-automation CLI，后台定时执行时会被自动拒绝。`);
    }
  }

  const banner = document.createElement('div');
  banner.className = `alert-banner ${warnings.length === 0 ? 'ok' : ''}`;
  if (warnings.length === 0) {
    banner.textContent = '✓ 配置健康：已启用 --reuse-conversation，且已放行 agy-automation CLI 权限。';
  } else {
    banner.innerHTML = warnings.map((w) => `<div>⚠ ${w}</div>`).join('');
  }
  container.appendChild(banner);

  // 2. Quick CLI Utilities
  const cliSec = document.createElement('div');
  cliSec.className = 'form-section';
  cliSec.innerHTML = '<div class="section-title">快捷排障命令</div>';

  const toolbar = document.createElement('div');
  toolbar.className = 'cli-toolbar';

  const cliBin = state.cli_path || 'agy-automation';
  const dryRunCmd = `${cliBin} run --task ${item.id} --dry-run --json`;
  const forceCmd = `${cliBin} run --task ${item.id} --force`;

  const btnDry = document.createElement('button');
  btnDry.type = 'button';
  btnDry.className = 'btn';
  btnDry.textContent = '复制 dry-run 试跑命令';
  btnDry.onclick = () => void copyText(dryRunCmd, 'dry-run 试跑命令');
  toolbar.appendChild(btnDry);

  const btnForce = document.createElement('button');
  btnForce.type = 'button';
  btnForce.className = 'btn';
  btnForce.textContent = '复制 --force 强制归档命令';
  btnForce.onclick = () => void copyText(forceCmd, '强制归档命令');
  toolbar.appendChild(btnForce);

  if (item.sidecar_json) {
    const btnOpenSide = document.createElement('button');
    btnOpenSide.type = 'button';
    btnOpenSide.className = `btn ${sidecarPaneOpen ? 'btn-active' : ''}`;
    btnOpenSide.textContent = sidecarPaneOpen ? '收起 sidecar.json 侧边栏' : '侧边打开 sidecar.json';
    btnOpenSide.onclick = () => toggleSidecarPane();
    toolbar.appendChild(btnOpenSide);
  }

  if (item.sidecar_path) {
    const btnPath = document.createElement('button');
    btnPath.type = 'button';
    btnPath.className = 'btn';
    btnPath.textContent = '复制 sidecar.json 路径';
    btnPath.onclick = () => void copyText(item.sidecar_path, '配置路径');
    toolbar.appendChild(btnPath);
  }

  cliSec.appendChild(toolbar);
  container.appendChild(cliSec);

  // 3. Permissions whitelist
  const grantsSec = document.createElement('div');
  grantsSec.className = 'form-section';
  grantsSec.innerHTML = `<div class="section-title">权限白名单（${item.access_grants.length}）</div>`;
  if (item.access_grants.length) {
    const wrap = document.createElement('div');
    wrap.className = 'grants-wrap';
    for (const g of item.access_grants) {
      const tag = document.createElement('span');
      tag.className = 'grant-tag';
      tag.textContent = g;
      wrap.appendChild(tag);
    }
    grantsSec.appendChild(wrap);
  } else {
    const emptyG = document.createElement('div');
    emptyG.style.color = 'var(--fg-3)';
    emptyG.style.fontSize = '12px';
    emptyG.textContent = '未配置 access_grants。';
    grantsSec.appendChild(emptyG);
  }
  container.appendChild(grantsSec);

  // 4. Prompt preview
  if (item.prompt_preview) {
    const pSec = document.createElement('div');
    pSec.className = 'form-section';
    pSec.innerHTML = '<div class="section-title">任务 Prompt 摘要</div>';
    const box = document.createElement('div');
    box.className = 'code-box';
    box.textContent = item.prompt_preview;
    pSec.appendChild(box);
    container.appendChild(pSec);
  }
}

/* ---------------- Root Render ---------------- */

function render(state: AppState) {
  currentState = state;
  if (!selectedTaskId || !state.automations.some((a) => a.id === selectedTaskId)) {
    selectedTaskId = state.automations[0]?.id ?? null;
  }

  topSummaryEl.innerHTML = `
    <span><strong>${state.summary.total}</strong> 任务</span>
    <span>·</span>
    <span><strong>${state.summary.active_rotation_count}</strong> 自动轮换</span>
    <span>·</span>
    <span class="mono">${state.timezone}</span>
    <span>·</span>
    <span class="mono">${state.today}</span>
  `;

  renderMasterList(state);
  renderDetailPane(state);
  renderSidecarPane(state);
}

/* ---------------- Global Listeners & Boot ---------------- */

refreshBtn.onclick = () => void reloadState(false);
settingsBtn.onclick = () => openSettingsModal();
closeSettingsBtn.onclick = () => closeSettingsModal();
cancelSettingsBtn.onclick = () => closeSettingsModal();
saveSettingsBtn.onclick = () => void saveGlobalSettings();
settingsModalEl.onclick = (e) => {
  if (e.target === settingsModalEl) closeSettingsModal();
};
copyCfgPathBtn.onclick = () => {
  if (currentState) void copyText(currentState.config_path, '配置文件路径');
};
copyStatePathBtn.onclick = () => {
  if (currentState) void copyText(currentState.state_path, '运行账本路径');
};

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (settingsModalEl.classList.contains('open')) {
      closeSettingsModal();
      return;
    }
    if (sidecarPaneOpen) {
      toggleSidecarPane(false);
      return;
    }
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
    if (currentState && selectedTaskId && activeTab === 'policy') {
      const item = currentState.automations.find((a) => a.id === selectedTaskId);
      if (item && isTaskDirty(item)) {
        e.preventDefault();
        void saveCurrentTask(item);
      }
    }
    return;
  }
  const tag = (e.target as HTMLElement | null)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || settingsModalEl.classList.contains('open')) {
    return;
  }
  if (!currentState || !currentState.automations.length) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const list = currentState.automations;
    const idx = list.findIndex((a) => a.id === selectedTaskId);
    const nextIdx =
      e.key === 'ArrowDown'
        ? (idx + 1) % list.length
        : (idx - 1 + list.length) % list.length;
    selectedTaskId = list[nextIdx].id;
    renderMasterList(currentState);
    renderDetailPane(currentState);
    renderSidecarPane(currentState);
  }
});

// Register handlers BEFORE connect() per MCP Apps lifecycle rules.
app.ontoolinput = () => {
  topSummaryEl.textContent = '正在加载定时自动化列表…';
};

app.ontoolresult = (result) => {
  if (result.structuredContent) {
    render(result.structuredContent as unknown as AppState);
  }
};

app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function boot() {
  await app.connect();
  const ctx = app.getHostContext();
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  if (!currentState) {
    await reloadState(true);
  }
}

void boot();
