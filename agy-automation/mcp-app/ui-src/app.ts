import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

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
  configured: boolean;
  every: string;
  effective_every: string;
  title_prefix: string;
  run_interval_days: number;
  timezone: string;
  title_preview: string;
}

interface AppState {
  config_path: string;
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

const app = new App({ name: 'agy-automation', version: '0.1.0' }, {});
let currentState: AppState | null = null;
let busy = false;
let toastTimer: number | null = null;

const subtitleEl = document.getElementById('subtitle')!;
const kpiRowEl = document.getElementById('kpiRow')!;
const cardsEl = document.getElementById('cards')!;
const cfgPathEl = document.getElementById('cfgPath')!;
const refreshBtn = document.getElementById('refreshBtn') as HTMLButtonElement;
const toastEl = document.getElementById('toast')!;

function showToast(msg: string, isError = false) {
  toastEl.textContent = msg;
  toastEl.classList.toggle('error', isError);
  toastEl.classList.add('show');
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl.classList.remove('show');
  }, 2200);
}

function parseDays(every: string): number | null {
  const m = /^([1-9][0-9]*)d$/i.exec(every.trim());
  return m ? parseInt(m[1], 10) : null;
}

function isoWeekInfo(dateStr: string): { year: number; week: number; start: string; endMmDd: string } {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay() || 7; // 1..7 Mon..Sun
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
  cfgPathEl.textContent = state.config_path;
  subtitleEl.innerHTML = `
    <span>时区 <strong class="mono">${state.timezone}</strong></span>
    <span>·</span>
    <span>基准日期 <strong class="mono">${state.today}</strong></span>
    <span>·</span>
    <span>点击即自动保存</span>
  `;

  kpiRowEl.innerHTML = `
    <div class="kpi">
      <div class="kpi-label">定时任务总数</div>
      <div class="kpi-value">${state.summary.total}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">启用会话复用</div>
      <div class="kpi-value">${state.summary.reuse_count}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">已开启自动轮换</div>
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

    // Controls container
    const controls = document.createElement('div');
    controls.className = 'controls-grid';

    // Row 1: Cadence selector
    const cadenceRow = document.createElement('div');
    cadenceRow.className = 'control-row';

    const cadenceLeft = document.createElement('div');
    cadenceLeft.style.display = 'flex';
    cadenceLeft.style.alignItems = 'center';
    cadenceLeft.style.gap = '10px';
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

    // Custom days controls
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
    dayUnit.style.fontSize = '12.5px';
    dayUnit.style.color = 'var(--fg-2)';
    dayUnit.textContent = '天';

    const applyDaysBtn = document.createElement('button');
    applyDaysBtn.type = 'button';
    applyDaysBtn.className = 'btn btn-primary';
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
      rmBtn.className = 'btn btn-ghost-danger';
      rmBtn.textContent = '移除策略';
      rmBtn.onclick = () => void removeTask(item.id);
      cadenceRow.appendChild(rmBtn);
    }

    controls.appendChild(cadenceRow);

    // Row 2: Title prefix + run interval + save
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
    intervalBtn.className = 'btn';
    intervalBtn.title = '周频任务建议设为每 7 天运行一次，以便月末最后一个周五准确归档';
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
    savePrefixBtn.className = 'btn';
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
    previewLeft.innerHTML = '<span>周期标题预览：</span>';
    previewLeft.appendChild(previewTextEl);
    previewBar.appendChild(previewLeft);

    const statusTag = document.createElement('span');
    statusTag.className = 'mono';
    statusTag.style.color = 'var(--fg-3)';
    statusTag.textContent = item.configured ? `当前: ${item.every}` : `未配置（默认 ${state.default_every}）`;
    previewBar.appendChild(statusTag);

    controls.appendChild(previewBar);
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
  // Fallback fetch if launched without initial structuredContent
  if (!currentState) {
    await reloadState(true);
  }
}

void boot();
