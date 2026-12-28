import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import { z } from 'zod';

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
  reuse_conversation: boolean;
  has_sidecar: boolean;
  has_cli_grant: boolean;
  sidecar_path: string;
  sidecar_uri: string;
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

const app = new App({ name: 'agy-automation', version: '0.2.0' }, {});
let currentState: AppState | null = null;
let busy = false;
let toastTimer: number | null = null;
const expandedCards = new Set<string>();

const subtitleEl = document.getElementById('subtitle')!;
const kpiRowEl = document.getElementById('kpiRow')!;
const cardsEl = document.getElementById('cards')!;
const cfgPathEl = document.getElementById('cfgPath')!;
const refreshBtn = document.getElementById('refreshBtn') as HTMLButtonElement;
const toastEl = document.getElementById('toast')!;

const ToggleAuxPaneResultSchema = z.object({ isError: z.boolean().optional() }).passthrough();

function showToast(msg: string, isError = false) {
  toastEl.textContent = msg;
  toastEl.classList.toggle('error', isError);
  toastEl.classList.add('show');
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl.classList.remove('show');
  }, 2400);
}

function parseDays(every: string): number | null {
  const m = /^([1-9][0-9]*)d$/i.exec(every.trim());
  return m ? parseInt(m[1], 10) : null;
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

function modeFromEvery(every: string): 'weekly' | 'monthly' | 'days' | 'off' {
  if (every === 'weekly') return 'weekly';
  if (every === 'monthly') return 'monthly';
  if (every === 'off') return 'off';
  if (parseDays(every) !== null) return 'days';
  return 'weekly';
}

function formatRunTime(iso?: string): string {
  if (!iso) return '-';
  // "2026-12-28T15:05:00+08:00" -> "12-28 15:05"
  const m = /^\d{4}-(\d{2}-\d{2})T(\d{2}:\d{2})/.exec(iso);
  return m ? `${m[1]} ${m[2]}` : iso;
}

function actionLabel(action?: string): string {
  switch (action) {
    case 'archived':
      return '已归档';
    case 'titled':
      return '已更新标题';
    case 'kept':
      return '保持复用';
    default:
      return action || '-';
  }
}

function canSendMessage(): boolean {
  const caps = app.getHostCapabilities() as Record<string, unknown> | undefined;
  return Boolean(caps && caps.message);
}

async function sendActionMessage(text: string, toastMsg: string) {
  if (!canSendMessage()) {
    showToast('当前视图不支持发送对话指令，请在右侧辅助栏中使用', true);
    return;
  }
  try {
    await app.sendMessage({
      role: 'user',
      content: [{ type: 'text', text }],
    });
    showToast(toastMsg);
  } catch (err) {
    showToast(`发送指令失败: ${String(err)}`, true);
  }
}

async function openSidecarFile(uri: string) {
  if (!uri) {
    showToast('未找到对应的 sidecar.json 路径', true);
    return;
  }
  try {
    const res = await app.request(
      {
        method: 'com.google.antigravity/toggle-aux-pane',
        params: { tabType: 'fileView', uri },
      },
      ToggleAuxPaneResultSchema,
    );
    if (res?.isError) {
      showToast('无法在侧边栏打开文件', true);
    }
  } catch {
    showToast('当前宿主不支持侧边栏打开文件', true);
  }
}

async function saveTask(
  task: string,
  every: string,
  titlePrefix: string,
  runIntervalDays: number,
) {
  if (busy) return;
  busy = true;
  refreshBtn.disabled = true;
  try {
    const res = await app.callServerTool({
      name: 'app_set_rotation',
      arguments: {
        task,
        every,
        title_prefix: titlePrefix,
        run_interval_days: runIntervalDays,
      },
    });
    if (res.isError) {
      const errText = res.content?.[0] && 'text' in res.content[0] ? res.content[0].text : '保存失败';
      showToast(errText, true);
      return;
    }
    if (res.structuredContent) {
      render(res.structuredContent as unknown as AppState);
    }
    showToast(`已保存 ${task} → ${every}`);
  } catch (err) {
    showToast(`保存失败: ${String(err)}`, true);
  } finally {
    busy = false;
    refreshBtn.disabled = false;
  }
}

async function removeTask(task: string) {
  if (busy) return;
  busy = true;
  refreshBtn.disabled = true;
  try {
    const res = await app.callServerTool({
      name: 'app_remove_rotation',
      arguments: { task },
    });
    if (res.isError) {
      showToast('移除失败', true);
      return;
    }
    if (res.structuredContent) {
      render(res.structuredContent as unknown as AppState);
    }
    showToast(`已移除 ${task} 轮换策略`);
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

function render(state: AppState) {
  currentState = state;
  const msgCapable = canSendMessage();
  cfgPathEl.textContent = state.config_path;
  subtitleEl.innerHTML = `
    <span>时区 <strong class="mono">${state.timezone}</strong></span>
    <span>·</span>
    <span><strong class="mono">${state.today}</strong></span>
    <span>·</span>
    <span>点击即保存</span>
  `;

  kpiRowEl.innerHTML = `
    <div class="kpi">
      <div class="kpi-label">定时任务</div>
      <div class="kpi-value">${state.summary.total}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">复用会话</div>
      <div class="kpi-value">${state.summary.reuse_count}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">自动轮换</div>
      <div class="kpi-value">${state.summary.active_rotation_count}</div>
    </div>
  `;

  cardsEl.innerHTML = '';
  if (!state.automations.length) {
    cardsEl.innerHTML = `<div class="empty">暂未在 <span class="mono">${state.sidecars_dir}</span> 发现定时自动化任务。</div>`;
    return;
  }

  for (const item of state.automations) {
    const card = document.createElement('div');
    card.className = 'card';

    let selectedMode = modeFromEvery(item.effective_every);
    let customDays = parseDays(item.effective_every) ?? 10;
    let draftPrefix = item.title_prefix || '';
    let draftInterval = item.run_interval_days || 1;

    const currentEvery = () => (selectedMode === 'days' ? `${Math.max(1, customDays)}d` : selectedMode);

    // Top row
    const top = document.createElement('div');
    top.className = 'card-top';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'card-title-wrap';
    titleWrap.innerHTML = `
      <span class="idx-badge">#${item.index}</span>
      <span class="card-name"></span>
      <span class="card-id"></span>
    `;
    (titleWrap.querySelector('.card-name') as HTMLElement).textContent = item.display_name;
    (titleWrap.querySelector('.card-id') as HTMLElement).textContent = item.id;

    const badges = document.createElement('div');
    badges.className = 'badges';

    const schedPill = document.createElement('span');
    schedPill.className = 'pill';
    schedPill.title = item.schedule;
    schedPill.textContent = item.schedule_human;
    badges.appendChild(schedPill);

    const reusePill = document.createElement('span');
    reusePill.className = `pill ${item.reuse_conversation ? 'pill-ok' : 'pill-warn'}`;
    reusePill.textContent = item.reuse_conversation ? '复用会话' : '每次新建';
    badges.appendChild(reusePill);

    if (item.has_sidecar && !item.has_cli_grant) {
      const warnPill = document.createElement('span');
      warnPill.className = 'pill pill-warn';
      warnPill.textContent = '未授权 CLI';
      badges.appendChild(warnPill);
    }

    top.appendChild(titleWrap);
    top.appendChild(badges);
    card.appendChild(top);

    // Run-state & cycle progress strip
    const runStrip = document.createElement('div');
    runStrip.className = 'run-strip';
    const runTop = document.createElement('div');
    runTop.className = 'run-strip-top';

    const runMeta = document.createElement('div');
    runMeta.className = 'run-strip-meta';
    if (item.state && item.state.last_run_at) {
      const actSpan = document.createElement('span');
      actSpan.className = `pill ${item.state.conversation_archived ? 'pill-warn' : 'pill-ok'}`;
      actSpan.textContent = actionLabel(item.state.last_action);
      runMeta.appendChild(actSpan);

      const timeSpan = document.createElement('span');
      timeSpan.textContent = `最近运行 ${formatRunTime(item.state.last_run_at)}`;
      runMeta.appendChild(timeSpan);

      if (item.state.conversation_title) {
        const titleSpan = document.createElement('span');
        titleSpan.style.color = 'var(--fg-1)';
        titleSpan.style.fontWeight = '500';
        titleSpan.textContent = `· ${item.state.conversation_title}`;
        runMeta.appendChild(titleSpan);
      }
    } else {
      runMeta.textContent = '尚未记录 CLI 轮换运行（下次定时触发后自动采集进度与历史）';
    }
    runTop.appendChild(runMeta);

    if (item.progress) {
      const progLabel = document.createElement('span');
      progLabel.style.color = 'var(--fg-2)';
      progLabel.style.fontSize = '11.5px';
      progLabel.textContent = item.progress.label;
      runTop.appendChild(progLabel);
    }
    runStrip.appendChild(runTop);

    if (item.progress && item.progress.percent !== null) {
      const track = document.createElement('div');
      track.className = 'progress-track';
      const fill = document.createElement('div');
      fill.className = `progress-fill ${item.progress.archived ? 'done' : ''}`;
      fill.style.width = `${Math.max(4, Math.min(100, item.progress.percent))}%`;
      track.appendChild(fill);
      runStrip.appendChild(track);
    }
    card.appendChild(runStrip);

    // Controls container
    const controls = document.createElement('div');
    controls.className = 'controls-grid';

    // Row 1: Cadence selector
    const cadenceRow = document.createElement('div');
    cadenceRow.className = 'control-row';

    const cadenceLeft = document.createElement('div');
    cadenceLeft.style.display = 'flex';
    cadenceLeft.style.alignItems = 'center';
    cadenceLeft.style.gap = '8px';
    cadenceLeft.style.flexWrap = 'wrap';

    const cadenceLabel = document.createElement('span');
    cadenceLabel.className = 'control-label';
    cadenceLabel.textContent = '归档周期';
    cadenceLeft.appendChild(cadenceLabel);

    const seg = document.createElement('div');
    seg.className = 'segmented';

    const customWrap = document.createElement('div');
    customWrap.className = 'custom-days';

    const previewTextEl = document.createElement('span');
    previewTextEl.className = 'preview-text';

    const syncPreview = () => {
      previewTextEl.textContent = computePreview(draftPrefix, currentEvery(), state.today);
    };

    const modes: Array<{ key: 'weekly' | 'monthly' | 'days' | 'off'; label: string }> = [
      { key: 'weekly', label: '每周' },
      { key: 'monthly', label: '每月' },
      { key: 'days', label: '每 N 天' },
      { key: 'off', label: '暂停' },
    ];

    const segButtons: Record<string, HTMLButtonElement> = {};

    const syncModeUI = () => {
      for (const m of modes) {
        segButtons[m.key].classList.toggle('active', selectedMode === m.key);
      }
      customWrap.style.display = selectedMode === 'days' ? 'inline-flex' : 'none';
      syncPreview();
    };

    for (const m of modes) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'seg-btn';
      b.textContent = m.label;
      b.onclick = () => {
        selectedMode = m.key;
        syncModeUI();
        if (m.key !== 'days') {
          void saveTask(item.id, m.key, draftPrefix, draftInterval);
        }
      };
      segButtons[m.key] = b;
      seg.appendChild(b);
    }
    cadenceLeft.appendChild(seg);

    const dayInput = document.createElement('input');
    dayInput.type = 'number';
    dayInput.min = '1';
    dayInput.max = '365';
    dayInput.className = 'num-input';
    dayInput.value = String(customDays);
    dayInput.oninput = () => {
      const v = parseInt(dayInput.value, 10);
      if (!Number.isNaN(v) && v >= 1) {
        customDays = v;
        syncPreview();
      }
    };

    const dayUnit = document.createElement('span');
    dayUnit.style.fontSize = '12px';
    dayUnit.style.color = 'var(--fg-2)';
    dayUnit.textContent = '天';

    const applyDaysBtn = document.createElement('button');
    applyDaysBtn.type = 'button';
    applyDaysBtn.className = 'btn btn-primary btn-sm';
    applyDaysBtn.textContent = '应用';
    applyDaysBtn.onclick = () => {
      const v = parseInt(dayInput.value, 10);
      if (Number.isNaN(v) || v < 1) {
        showToast('天数必须为正整数', true);
        return;
      }
      customDays = v;
      void saveTask(item.id, `${v}d`, draftPrefix, draftInterval);
    };

    customWrap.appendChild(dayInput);
    customWrap.appendChild(dayUnit);
    for (const quick of [3, 7, 10, 14, 30]) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `chip ${customDays === quick && selectedMode === 'days' ? 'active' : ''}`;
      chip.textContent = `${quick}d`;
      chip.onclick = () => {
        customDays = quick;
        dayInput.value = String(quick);
        selectedMode = 'days';
        syncModeUI();
        void saveTask(item.id, `${quick}d`, draftPrefix, draftInterval);
      };
      customWrap.appendChild(chip);
    }
    customWrap.appendChild(applyDaysBtn);

    cadenceLeft.appendChild(customWrap);
    cadenceRow.appendChild(cadenceLeft);

    if (item.configured) {
      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'btn btn-ghost-danger btn-sm';
      rmBtn.textContent = '移除策略';
      rmBtn.onclick = () => void removeTask(item.id);
      cadenceRow.appendChild(rmBtn);
    }
    controls.appendChild(cadenceRow);

    // Row 2: Title prefix + interval + save
    const titleRow = document.createElement('div');
    titleRow.className = 'control-row';

    const titleLeft = document.createElement('div');
    titleLeft.className = 'title-row';

    const titleLabel = document.createElement('span');
    titleLabel.className = 'control-label';
    titleLabel.textContent = '标题前缀';
    titleLeft.appendChild(titleLabel);

    const prefixInput = document.createElement('input');
    prefixInput.type = 'text';
    prefixInput.className = 'text-input';
    prefixInput.placeholder = '例如：每日 AI Infra 雷达（留空则不自动改标题）';
    prefixInput.value = draftPrefix;
    prefixInput.oninput = () => {
      draftPrefix = prefixInput.value;
      syncPreview();
    };
    prefixInput.onkeydown = (e) => {
      if (e.key === 'Enter') {
        void saveTask(item.id, currentEvery(), draftPrefix, draftInterval);
      }
    };
    titleLeft.appendChild(prefixInput);

    const intervalBtn = document.createElement('button');
    intervalBtn.type = 'button';
    intervalBtn.className = 'btn btn-sm';
    intervalBtn.title = '周频任务建议设为 7d，以便当月最后一个周五准确归档';
    const syncIntervalBtn = () => {
      intervalBtn.textContent = draftInterval === 7 ? '间隔: 周频 (7d)' : '间隔: 每日 (1d)';
    };
    syncIntervalBtn();
    intervalBtn.onclick = () => {
      draftInterval = draftInterval === 7 ? 1 : 7;
      syncIntervalBtn();
      void saveTask(item.id, currentEvery(), draftPrefix, draftInterval);
    };
    titleLeft.appendChild(intervalBtn);

    const savePrefixBtn = document.createElement('button');
    savePrefixBtn.type = 'button';
    savePrefixBtn.className = 'btn btn-sm';
    savePrefixBtn.textContent = '保存标题';
    savePrefixBtn.onclick = () => {
      void saveTask(item.id, currentEvery(), draftPrefix, draftInterval);
    };
    titleLeft.appendChild(savePrefixBtn);

    titleRow.appendChild(titleLeft);
    controls.appendChild(titleRow);

    // Preview bar
    const previewBar = document.createElement('div');
    previewBar.className = 'preview-bar';
    const previewLeft = document.createElement('div');
    previewLeft.innerHTML = '<span>标题预览：</span>';
    previewLeft.appendChild(previewTextEl);
    previewBar.appendChild(previewLeft);

    const statusTag = document.createElement('span');
    statusTag.className = 'mono';
    statusTag.style.color = 'var(--fg-3)';
    statusTag.textContent = item.configured ? `策略: ${item.every}` : `未配置（默认 ${state.default_every}）`;
    previewBar.appendChild(statusTag);
    controls.appendChild(previewBar);

    // Action bar (Drawer toggle + Open sidecar.json + Logs + Archive Now)
    const actionBar = document.createElement('div');
    actionBar.className = 'action-bar';

    const leftActions = document.createElement('div');
    leftActions.className = 'action-group';

    const drawerEl = document.createElement('div');
    drawerEl.className = 'drawer';
    const isExpanded = expandedCards.has(item.id);
    drawerEl.style.display = isExpanded ? 'flex' : 'none';

    const toggleDrawerBtn = document.createElement('button');
    toggleDrawerBtn.type = 'button';
    toggleDrawerBtn.className = 'btn btn-sm';
    toggleDrawerBtn.textContent = isExpanded ? '收起详情 ▲' : '详情与记录 ▼';
    toggleDrawerBtn.onclick = () => {
      if (expandedCards.has(item.id)) {
        expandedCards.delete(item.id);
        drawerEl.style.display = 'none';
        toggleDrawerBtn.textContent = '详情与记录 ▼';
      } else {
        expandedCards.add(item.id);
        drawerEl.style.display = 'flex';
        toggleDrawerBtn.textContent = '收起详情 ▲';
      }
    };
    leftActions.appendChild(toggleDrawerBtn);

    if (item.sidecar_uri) {
      const openFileBtn = document.createElement('button');
      openFileBtn.type = 'button';
      openFileBtn.className = 'btn btn-sm';
      openFileBtn.textContent = '打开 sidecar.json';
      openFileBtn.onclick = () => void openSidecarFile(item.sidecar_uri);
      leftActions.appendChild(openFileBtn);
    }

    const rightActions = document.createElement('div');
    rightActions.className = 'action-group';

    if (msgCapable) {
      const logsBtn = document.createElement('button');
      logsBtn.type = 'button';
      logsBtn.className = 'btn btn-sm';
      logsBtn.textContent = '查调度日志';
      logsBtn.onclick = () => {
        const prompt = `请使用只读 RPC（GetSidecars、GetSidecarLogs、GetSidecarEvents）帮我查看自动化任务 \`${item.id}\`（${item.display_name}）的最新运行状态、下次计划触发时间（转成 Asia/Shanghai）和最近一次调度日志摘要。`;
        void sendActionMessage(prompt, `已请求查询 ${item.id} 调度日志`);
      };
      rightActions.appendChild(logsBtn);

      let armed = false;
      let armTimer: number | null = null;
      const archiveBtn = document.createElement('button');
      archiveBtn.type = 'button';
      archiveBtn.className = 'btn btn-sm';
      archiveBtn.textContent = '立即归档';
      archiveBtn.title = '归档该任务当前活跃会话，使下一次定时触发自动开启新周期会话';
      archiveBtn.onclick = () => {
        if (!armed) {
          armed = true;
          archiveBtn.textContent = '确认归档？';
          archiveBtn.classList.add('btn-warn-confirm');
          armTimer = window.setTimeout(() => {
            armed = false;
            archiveBtn.textContent = '立即归档';
            archiveBtn.classList.remove('btn-warn-confirm');
          }, 3000);
          return;
        }
        if (armTimer !== null) window.clearTimeout(armTimer);
        armed = false;
        archiveBtn.textContent = '立即归档';
        archiveBtn.classList.remove('btn-warn-confirm');

        const knownCid = item.state?.conversation_id && !item.state.conversation_archived
          ? item.state.conversation_id
          : '';
        const prompt = knownCid
          ? `请立即归档自动化任务 \`${item.id}\` 的活跃会话 \`${knownCid}\`：运行 \`${state.cli_path} run --task ${item.id} --conversation-id ${knownCid} --force\`，执行后汇报结果（下次定时触发将自动开启新周期会话）。`
          : `请帮我查出自动化任务 \`${item.id}\`（${item.display_name}）当前最新的未归档会话 ID（通过 ConversationService/ListConversations），然后运行 \`${state.cli_path} run --task ${item.id} --conversation-id <id> --force\` 立即归档它，并汇报结果。`;
        void sendActionMessage(prompt, `已发送归档指令：${item.id}`);
      };
      rightActions.appendChild(archiveBtn);
    }

    actionBar.appendChild(leftActions);
    actionBar.appendChild(rightActions);
    controls.appendChild(actionBar);

    // Build drawer contents: recent history + permissions + prompt preview
    const histSec = document.createElement('div');
    histSec.innerHTML = '<div class="drawer-section-title">最近运行记录（CLI 轮换账本）</div>';
    const history = (item.state?.history || []).slice(0, 5);
    if (history.length) {
      const list = document.createElement('div');
      list.className = 'history-list';
      for (const h of history) {
        const row = document.createElement('div');
        row.className = 'history-row';
        const left = document.createElement('span');
        left.className = 'mono';
        left.textContent = `${formatRunTime(h.run_at)} · ${actionLabel(h.action)} (${h.every || '-'})`;
        const right = document.createElement('span');
        right.style.color = 'var(--fg-3)';
        right.className = 'mono';
        right.textContent = h.reason || '';
        row.appendChild(left);
        row.appendChild(right);
        list.appendChild(row);
      }
      histSec.appendChild(list);
    } else {
      const emptyH = document.createElement('div');
      emptyH.style.color = 'var(--fg-3)';
      emptyH.textContent = '暂无记录（等待下次定时执行或手动运行 agy-automation run 后自动写入）。';
      histSec.appendChild(emptyH);
    }
    drawerEl.appendChild(histSec);

    const grantsSec = document.createElement('div');
    grantsSec.innerHTML = `<div class="drawer-section-title">权限白名单 (${item.access_grants.length})</div>`;
    if (item.access_grants.length) {
      const gList = document.createElement('div');
      gList.className = 'grants-list';
      for (const g of item.access_grants) {
        const tag = document.createElement('span');
        tag.className = 'grant-tag';
        tag.textContent = g;
        gList.appendChild(tag);
      }
      grantsSec.appendChild(gList);
    } else {
      const emptyG = document.createElement('div');
      emptyG.style.color = 'var(--fg-3)';
      emptyG.textContent = '未配置 access_grants。';
      grantsSec.appendChild(emptyG);
    }
    drawerEl.appendChild(grantsSec);

    if (item.prompt_preview) {
      const promptSec = document.createElement('div');
      promptSec.innerHTML = '<div class="drawer-section-title">任务 Prompt 摘要</div>';
      const box = document.createElement('div');
      box.className = 'prompt-box';
      box.textContent = item.prompt_preview;
      promptSec.appendChild(box);
      drawerEl.appendChild(promptSec);
    }

    controls.appendChild(drawerEl);
    card.appendChild(controls);
    cardsEl.appendChild(card);

    syncModeUI();
  }
}

refreshBtn.onclick = () => void reloadState(false);

// Register handlers BEFORE connect() per MCP Apps lifecycle rules.
app.ontoolinput = () => {
  subtitleEl.textContent = '正在加载定时自动化列表…';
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
