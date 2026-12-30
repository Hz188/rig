import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";

type TabId = "radar" | "pulse" | "audit" | "recall" | "views";
type RadarStatus = "unread" | "learning" | "done" | "skipped";

interface SelectedCard {
  id: string;
  title: string;
  objectType: string;
  tags: string[];
}

interface State {
  dashboard: any | null;
  activeTab: TabId;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  toast: string | null;
  // Capabilities
  canAttachContext: boolean;
  canSendMessage: boolean;
  canOpenLinks: boolean;
  // Radar state
  radarStatusFilter: "all" | RadarStatus;
  radarTierFilter: "all" | "deep" | "skim";
  radarSearch: string;
  radarDrawerId: string | null;
  radarPreviewLoading: boolean;
  radarPreviews: Record<string, any>;
  radarDeepRelatedLoading: boolean;
  radarDeepRelated: Record<string, any[]>;
  radarSelectedRelated: Record<string, Record<string, SelectedCard>>;
  // Recall state
  recallQuery: string;
  recallMode: "hybrid" | "keyword" | "semantic";
  recallLoading: boolean;
  recallResult: any | null;
  // Audit state
  expandedClusters: Record<string, boolean>;
  orphanTagFilter: string;
  orphanScanning: boolean;
  lastOrphanScan: any | null;
  // Saved views state
  activeViewId: string;
  viewLoading: boolean;
  viewResult: any | null;
  // Selection tray
  selected: Record<string, SelectedCard>;
  // Card detail drawer
  drawerOpen: boolean;
  drawerLoading: boolean;
  drawerCard: any | null;
  drawerRawMode: boolean;
  // NotebookLM per-drawer selected formats
  radarNlmFormats: Record<string, Record<string, boolean>>;
  // Config modal
  configOpen: boolean;
  configDraft: string;
  configSaving: boolean;
  configError: string | null;
}

const state: State = {
  dashboard: null,
  activeTab: "radar",
  loading: true,
  refreshing: false,
  error: null,
  toast: null,
  canAttachContext: false,
  canSendMessage: false,
  canOpenLinks: false,
  radarStatusFilter: "all",
  radarTierFilter: "all",
  radarSearch: "",
  radarDrawerId: null,
  radarPreviewLoading: false,
  radarPreviews: {},
  radarDeepRelatedLoading: false,
  radarDeepRelated: {},
  radarSelectedRelated: {},
  recallQuery: "",
  recallMode: "hybrid",
  recallLoading: false,
  recallResult: null,
  expandedClusters: {},
  orphanTagFilter: "",
  orphanScanning: false,
  lastOrphanScan: null,
  activeViewId: "",
  viewLoading: false,
  viewResult: null,
  selected: {},
  drawerOpen: false,
  drawerLoading: false,
  drawerCard: null,
  drawerRawMode: false,
  radarNlmFormats: {},
  configOpen: false,
  configDraft: "",
  configSaving: false,
  configError: null,
};

let toastTimer: number | null = null;

function showToast(msg: string) {
  state.toast = msg;
  render();
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    state.toast = null;
    render();
  }, 2600);
}

function esc(val: any): string {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fmtRelative(iso?: string | null): string {
  if (!iso) return "未知";
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso;
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (diffMin < 1) return "刚刚";
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小时前`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay} 天前`;
}

function fmtDateShort(iso?: string | null): string {
  if (!iso) return "";
  return String(iso).slice(0, 10);
}

function typeLabel(t?: string): string {
  const map: Record<string, string> = {
    note: "笔记",
    pdf: "PDF",
    journal: "Journal",
    web: "网页",
    image: "图片",
    video: "视频",
    audio: "音频",
    highlightElement: "高亮",
  };
  return map[t || "note"] || t || "卡片";
}

function statusMeta(st: string): { label: string; cls: string } {
  switch (st) {
    case "learning":
      return { label: "带学中", cls: "accent" };
    case "done":
      return { label: "已沉淀", cls: "ok" };
    case "skipped":
      return { label: "已跳过", cls: "" };
    default:
      return { label: "未读", cls: "warn" };
  }
}

function copyText(text: string, label: string) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard
      .writeText(text)
      .then(() => showToast(`已复制${label}`))
      .catch(() => fallbackCopy(text, label));
  } else {
    fallbackCopy(text, label);
  }
}

function fallbackCopy(text: string, label: string) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand("copy");
    showToast(`已复制${label}`);
  } catch {
    showToast("复制失败，请手动复制");
  }
  document.body.removeChild(ta);
}

const ALL_NLM_FORMATS = [
  "音频概览",
  "视频概览",
  "演示文稿",
  "思维导图",
  "报告",
  "信息图",
  "闪卡",
  "测验",
  "网站",
  "漫画",
];

function renderInlineMd(raw: string): string {
  // Replace Heptabase <hepta-mention> and markdown inline tokens safely after escaping
  const placeholders: string[] = [];
  const stash = (html: string) => {
    const idx = placeholders.length;
    placeholders.push(html);
    return `\u0000P${idx}\u0000`;
  };

  let s = raw;
  // 1. Heptabase mentions: <hepta-mention type="card" id="...">Label</hepta-mention>
  s = s.replace(
    /<hepta-mention\s+type="([^"]+)"\s+id="([^"]+)">([\s\S]*?)<\/hepta-mention>/g,
    (_m, mtype, mid, label) => {
      if (mtype === "card" || mtype === "journal") {
        const otype = mtype === "journal" ? "journal" : "note";
        return stash(
          `<span class="md-mention" data-open-card="${esc(mid)}" data-open-type="${esc(otype)}" title="点击打开卡片">↗ ${esc(label)}</span>`
        );
      }
      return stash(`<span class="md-mention tag"># ${esc(label)}</span>`);
    }
  );
  // 2. Inline code spans
  s = s.replace(/`([^`\n]+)`/g, (_m, code) => stash(`<code>${esc(code)}</code>`));
  // 3. Markdown links [text](url)
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_m, label, url) =>
    stash(`<a href="javascript:void(0)" data-open-url="${esc(url)}">${esc(label)} ↗</a>`)
  );
  // 4. Heptabase file embeds ![...](heptabase://...)
  s = s.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_m, alt, src) =>
    stash(`<span class="pill">🖼 ${esc(alt || "内嵌图片/SVG")} (${esc(src.slice(0, 36))})</span>`)
  );

  // Escape remaining raw HTML
  s = esc(s);
  // Bold & italic
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/\*([^*\n]+)\*/g, "<em>$1</em>");

  // Restore placeholders
  return s.replace(/\u0000P(\d+)\u0000/g, (_m, i) => placeholders[Number(i)] || "");
}

function renderMarkdown(raw: string): string {
  if (!raw || !raw.trim()) return "";
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith("```")) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      out.push(`<pre><code>${esc(codeLines.join("\n"))}</code></pre>`);
      continue;
    }

    // Horizontal rule
    if (/^([-*_]){3,}$/.test(trimmed)) {
      out.push("<hr />");
      i++;
      continue;
    }

    // Headings
    const hm = trimmed.match(/^(#{1,4})\s+(.*)$/);
    if (hm) {
      const lvl = hm[1].length;
      out.push(`<h${lvl}>${renderInlineMd(hm[2])}</h${lvl}>`);
      i++;
      continue;
    }

    // Table (header | ... followed by | --- |)
    if (
      trimmed.includes("|") &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
    ) {
      const splitRow = (row: string) =>
        row
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => c.trim());
      const headers = splitRow(line);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes("|") && lines[i].trim() !== "") {
        bodyRows.push(splitRow(lines[i]));
        i++;
      }
      const thead = `<thead><tr>${headers.map((h) => `<th>${renderInlineMd(h)}</th>`).join("")}</tr></thead>`;
      const tbody = `<tbody>${bodyRows
        .map((r) => `<tr>${r.map((c) => `<td>${renderInlineMd(c)}</td>`).join("")}</tr>`)
        .join("")}</tbody>`;
      out.push(`<div class="md-table-wrap"><table>${thead}${tbody}</table></div>`);
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const qLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      out.push(`<blockquote>${qLines.map((q) => renderInlineMd(q)).join("<br />")}</blockquote>`);
      continue;
    }

    // Unordered list / Task list
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        let txt = lines[i].replace(/^\s*[-*+]\s+/, "");
        if (txt.startsWith("[ ] ")) txt = "☐ " + txt.slice(4);
        else if (txt.startsWith("[x] ") || txt.startsWith("[X] ")) txt = "☑ " + txt.slice(4);
        items.push(`<li>${renderInlineMd(txt)}</li>`);
        i++;
      }
      out.push(`<ul>${items.join("")}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const txt = lines[i].replace(/^\s*\d+\.\s+/, "");
        items.push(`<li>${renderInlineMd(txt)}</li>`);
        i++;
      }
      out.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    // Paragraph
    const pLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !lines[i].trim().startsWith("#") &&
      !lines[i].trim().startsWith("```") &&
      !lines[i].trim().startsWith(">") &&
      !/^\s*[-*+]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i]) &&
      !/^([-*_]){3,}$/.test(lines[i].trim())
    ) {
      pLines.push(lines[i].trim());
      i++;
    }
    out.push(`<p>${pLines.map((pl) => renderInlineMd(pl)).join("<br />")}</p>`);
  }

  return out.join("\n");
}

const app = new App({ name: "Heptabase 研学台", version: "0.3.0" }, {});

async function callAppTool(name: string, args: Record<string, any> = {}): Promise<any> {
  const res: any = await app.callServerTool({ name, arguments: args });
  if (res?.isError) {
    const errText = res?.content?.[0]?.text || "调用失败";
    throw new Error(errText);
  }
  return res?.structuredContent ?? null;
}

function getRadarItemById(itemId: string | null): any | null {
  if (!itemId) return null;
  const items = state.dashboard?.radar?.items || [];
  return items.find((x: any) => x.id === itemId) || null;
}

function applyDashboard(payload: any) {
  if (!payload) return;
  state.dashboard = payload;
  state.loading = false;
  state.error = null;
  if (payload.initialTab && ["radar", "pulse", "audit", "recall", "views"].includes(payload.initialTab)) {
    state.activeTab = payload.initialTab;
  }
  const views = payload.savedViews || [];
  if (!state.activeViewId && views.length > 0) {
    state.activeViewId = views[0].id;
  }
  if (payload.initialQuery && !state.recallQuery) {
    state.recallQuery = payload.initialQuery;
    state.activeTab = "recall";
    void runRecall(payload.initialQuery);
  }
  if (payload.initialCardDetail) {
    state.drawerCard = payload.initialCardDetail;
    state.drawerOpen = true;
    state.drawerLoading = false;
  }
  render();
}

async function loadDashboard(refresh = false) {
  if (refresh) state.refreshing = true;
  else state.loading = true;
  state.error = null;
  render();
  try {
    const data = await callAppTool("app_get_dashboard", { refresh });
    applyDashboard(data);
    if (refresh) {
      showToast(
        `快照已更新（雷达 ${data?.radar?.counts?.total ?? 0} 条 · 卡片 ${data?.audit?.totalCards ?? 0} 张）`
      );
      if (state.activeTab === "views" && state.activeViewId) {
        void loadSavedView(state.activeViewId);
      }
    }
  } catch (err: any) {
    state.error = err?.message || String(err);
  } finally {
    state.loading = false;
    state.refreshing = false;
    render();
  }
}

async function updateRadarStatus(itemId: string, status: RadarStatus) {
  try {
    const res = await callAppTool("app_set_radar_status", { item_id: itemId, status });
    if (res?.dashboard) {
      state.dashboard = res.dashboard;
    }
    showToast(`已标记为「${statusMeta(status).label}」`);
    render();
  } catch (err: any) {
    showToast(`状态更新失败: ${err?.message || err}`);
  }
}

async function fetchRadarPreview(item: any, refresh = false) {
  if (!item?.url) return;
  state.radarPreviewLoading = true;
  render();
  try {
    const res = await callAppTool("app_fetch_radar_preview", {
      url: item.url,
      arxiv_id: item.arxivId || undefined,
      refresh,
    });
    state.radarPreviews[item.id] = res;
  } catch (err: any) {
    state.radarPreviews[item.id] = {
      sourceMethod: "error",
      error: err?.message || String(err),
      excerpt: "",
    };
  } finally {
    state.radarPreviewLoading = false;
    render();
  }
}

function buildRadarSearchKeyword(item: any): string {
  const title = String(item?.title || "");
  if (title.includes(":")) {
    const head = title.split(":", 1)[0].trim();
    if (head.length >= 3 && head.length <= 32) return head;
  }
  const tokens = title.match(/[A-Za-z][A-Za-z0-9+-]{2,20}/g) || [];
  return tokens.slice(0, 3).join(" ") || title.slice(0, 24);
}

async function runRadarDeepRelated(item: any) {
  const q = buildRadarSearchKeyword(item);
  state.radarDeepRelatedLoading = true;
  render();
  try {
    const res = await callAppTool("app_radar_related", { query: q });
    const flat = (res?.buckets || []).flatMap((b: any) =>
      (b.items || []).map((it: any) => ({
        ...it,
        bucketLabel: b.label,
      }))
    );
    state.radarDeepRelated[item.id] = flat;
    showToast(`深搜「${q}」命中 ${flat.length} 张关联旧卡`);
  } catch (err: any) {
    showToast(`关联旧卡深搜失败: ${err?.message || err}`);
  } finally {
    state.radarDeepRelatedLoading = false;
    render();
  }
}

function getDefaultNlmFormats(): string[] {
  const cfgList = state.dashboard?.config?.notebooklm_formats;
  if (Array.isArray(cfgList) && cfgList.length > 0) return cfgList;
  return [...ALL_NLM_FORMATS];
}

function getSelectedNlmFormats(itemId: string): string[] {
  const map = state.radarNlmFormats[itemId];
  if (!map) return getDefaultNlmFormats();
  return ALL_NLM_FORMATS.filter((f) => map[f]);
}

function openRadarDrawer(itemId: string) {
  state.radarDrawerId = itemId;
  const item = getRadarItemById(itemId);
  if (item && !state.radarSelectedRelated[itemId]) {
    const initSel: Record<string, SelectedCard> = {};
    for (const rc of (item.relatedCards || []).slice(0, 2)) {
      initSel[rc.id] = {
        id: rc.id,
        title: rc.title,
        objectType: rc.objectType || "note",
        tags: rc.tags || [],
      };
    }
    state.radarSelectedRelated[itemId] = initSel;
  }
  if (item && !state.radarNlmFormats[itemId]) {
    const defaults = new Set(getDefaultNlmFormats());
    const fmap: Record<string, boolean> = {};
    for (const f of ALL_NLM_FORMATS) fmap[f] = defaults.has(f);
    state.radarNlmFormats[itemId] = fmap;
  }
  render();
  if (item && !state.radarPreviews[itemId]) {
    void fetchRadarPreview(item, false);
  }
}

function buildNotebookLmUrl(item: any): string {
  if (item?.arxivId) {
    return `https://arxiv.org/pdf/${item.arxivId}`;
  }
  return String(item?.url || "");
}

function buildNotebookLmPrompt(item: any): string {
  const formats = getSelectedNlmFormats(item.id);
  const chosenFormats = formats.length > 0 ? formats : getDefaultNlmFormats();
  const focusBase =
    state.dashboard?.config?.notebooklm_focus_template ||
    "面向底层系统工程师，聚焦核心死结、系统架构机制与关键实测数据，少客套废话。";
  const srcUrl = buildNotebookLmUrl(item);
  const shortTitle = String(item.title || "").split(":")[0].trim().slice(0, 36) || "Radar";
  const nbTitle = item.arxivId ? `${shortTitle} (arXiv:${item.arxivId})` : `${shortTitle} (${item.date})`;

  const lines: string[] = [
    `请用浏览器帮我把每日雷达里的这篇公开资料送到我的 NotebookLM（https://notebook.google.com/）做多模态粗学预热：`,
    ``,
    `- 笔记本名称：${nbTitle}`,
    `- 公开原文链接（走「添加来源 → 网站」直接粘贴导入，无需本地文件上传）：${srcUrl}`,
    `- 原始雷达标题：${item.title}`,
  ];
  if (item.highlight) {
    lines.push(`- 雷达亮点参考：${item.highlight}`);
  }
  lines.push(``);
  lines.push(`请在 Studio 面板并行触发以下 ${chosenFormats.length} 项（均选简体中文「中文（简体）」）：`);
  lines.push(`- ${chosenFormats.join("、")}`);
  lines.push(``);
  lines.push(`自定义引导词（有提示词框的形态均填入）：`);
  lines.push(`「${focusBase}${item.highlight ? ` 重点讲清：${item.highlight}` : ""}」`);
  lines.push(``);
  lines.push(`注意：仅导入上述公开链接，不要上传我的私密/内部 Heptabase 笔记；全部触发开始生成后即刻把笔记本链接和各形态状态回报给我，无需长时间等待全部渲染结束。`);
  return lines.join("\n");
}

async function launchNotebookLm(item: any) {
  const prompt = buildNotebookLmPrompt(item);
  if (item.status === "unread") {
    void updateRadarStatus(item.id, "learning");
  }
  if (state.canSendMessage) {
    try {
      await app.sendMessage({
        role: "user",
        content: [{ type: "text", text: prompt }],
      });
      showToast("已将 NotebookLM 粗学指令发给当前对话");
      return;
    } catch (err: any) {
      showToast(`直发失败，已改为复制指令: ${err?.message || err}`);
    }
  }
  copyText(prompt, "NotebookLM 粗学指令（粘贴到对话即可自动建本生成）");
}

function buildDeepLearnPrompt(item: any): string {
  const relMap = state.radarSelectedRelated[item.id] || {};
  const chosenRelated = Object.values(relMap);
  const preview = state.radarPreviews[item.id];
  const lines: string[] = [
    `请对我每日雷达中的这篇资料启动「深度带学」（严格遵循 deep-learn-workflow）：`,
    ``,
    `- 标题：${item.title}`,
    `- 链接：${item.url}`,
    `- 来源：${item.source}（雷达日期：${item.date}｜${item.tierLabel}）`,
  ];
  if (item.highlight) {
    lines.push(`- 雷达亮点：${item.highlight}`);
  }
  if (preview?.excerpt && preview.sourceMethod !== "error") {
    lines.push(`- 已拉取摘要片段（${preview.sourceMethod}）：${String(preview.excerpt).slice(0, 700)}`);
  }
  if (chosenRelated.length > 0) {
    lines.push(``);
    lines.push(`我卡片库里可能相关的旧卡（请做以新带旧的类比与 SSOT 对照）：`);
    chosenRelated.forEach((c, idx) => {
      lines.push(`  ${idx + 1}. ${c.title} (id: ${c.id})`);
    });
  }
  lines.push(``);
  lines.push(`执行要求：`);
  lines.push(`1. 先用 firecrawl-local 或原文拉取核心机制与关键实验数据（避免只靠摘要空谈）。`);
  lines.push(`2. 先给出 3–5 个核心模块的带学路线图，然后只讲【模块 1】：按「核心死结 Why → 物理心智模型 → 关键公式/机制变量拆解 → 具体数字算例 + 一句话 Punchline」讲透，讲完停下来等我提问或确认。`);
  lines.push(`3. 在我明确确认听懂之前，不要提前写入或创建任何 Heptabase 卡片。`);
  return lines.join("\n");
}

async function launchDeepLearn(item: any) {
  const prompt = buildDeepLearnPrompt(item);
  // Automatically mark as learning locally
  if (item.status === "unread") {
    void updateRadarStatus(item.id, "learning");
  }
  if (state.canSendMessage) {
    try {
      await app.sendMessage({
        role: "user",
        content: [{ type: "text", text: prompt }],
      });
      showToast("已将深度带学指令发给当前对话");
      return;
    } catch (err: any) {
      showToast(`直发失败，已改为复制指令: ${err?.message || err}`);
    }
  }
  copyText(prompt, "深度带学指令（粘贴到对话即可开讲）");
}

async function attachRadarToContext(item: any) {
  if (!state.canAttachContext) return;
  const preview = state.radarPreviews[item.id];
  const relCards = Object.values(state.radarSelectedRelated[item.id] || {});
  const textParts = [
    `每日雷达条目：${item.title}`,
    `URL: ${item.url}`,
    `日期: ${item.date} | 来源: ${item.source} | ${item.tierLabel}`,
    item.highlight ? `亮点: ${item.highlight}` : "",
    preview?.excerpt ? `原文速览:\n${String(preview.excerpt).slice(0, 1800)}` : "",
    relCards.length
      ? `关联旧卡:\n` + relCards.map((c) => `- ${c.title} (${c.id})`).join("\n")
      : "",
  ].filter(Boolean);
  try {
    await app.updateModelContext({
      content: [
        {
          type: "text" as const,
          text: textParts.join("\n\n"),
          _meta: {
            "com.google.antigravity/ui": {
              label: `雷达: ${item.title.slice(0, 26)}`,
              description: `${item.date} · ${item.source}`,
            },
          },
        } as any,
      ],
    });
    showToast("已将该雷达条目附为下条消息上下文");
  } catch (err: any) {
    showToast(`附加失败: ${err?.message || err}`);
  }
}

async function openExternalUrl(url: string) {
  if (!url) return;
  if (state.canOpenLinks) {
    try {
      await app.openLink({ url });
      return;
    } catch {
      // fallback below
    }
  }
  copyText(url, "原文链接");
}

async function runRecall(queryInput?: string) {
  const q = (queryInput ?? state.recallQuery).trim();
  state.recallQuery = q;
  if (!q) {
    state.recallResult = null;
    render();
    return;
  }
  state.recallLoading = true;
  render();
  try {
    const res = await callAppTool("app_recall", {
      query: q,
      mode: state.recallMode,
      limit: 24,
    });
    state.recallResult = res;
  } catch (err: any) {
    showToast(`检索失败: ${err?.message || err}`);
  } finally {
    state.recallLoading = false;
    render();
  }
}

async function loadSavedView(viewId: string) {
  state.activeViewId = viewId;
  state.viewLoading = true;
  render();
  try {
    const res = await callAppTool("app_run_saved_view", { view: viewId });
    state.viewResult = res;
  } catch (err: any) {
    showToast(`视图加载失败: ${err?.message || err}`);
  } finally {
    state.viewLoading = false;
    render();
  }
}

async function openCardDetail(cardId: string, objectType?: string) {
  state.drawerOpen = true;
  state.drawerLoading = true;
  state.drawerCard = null;
  render();
  try {
    const res = await callAppTool("app_get_card_detail", {
      card_id: cardId,
      object_type: objectType || "note",
    });
    state.drawerCard = res;
  } catch (err: any) {
    state.drawerCard = {
      id: cardId,
      title: cardId,
      objectType: objectType || "note",
      tags: [],
      body: "",
      highlights: "",
      backlinks: [],
      cliError: err?.message || String(err),
    };
  } finally {
    state.drawerLoading = false;
    render();
  }
}

async function runOrphanScan() {
  state.orphanScanning = true;
  render();
  try {
    const res = await callAppTool("app_scan_orphans", {
      tag_filter: state.orphanTagFilter.trim() || undefined,
      limit: 12,
      only_unscanned: true,
    });
    state.lastOrphanScan = res?.scan || null;
    if (res?.dashboard) {
      state.dashboard = res.dashboard;
    }
    showToast(
      `已抽检 ${res?.scan?.scannedCount ?? 0} 张，发现 ${res?.scan?.orphanFoundCount ?? 0} 张 0 反链孤岛`
    );
  } catch (err: any) {
    showToast(`反链抽检失败: ${err?.message || err}`);
  } finally {
    state.orphanScanning = false;
    render();
  }
}

async function saveConfigDraft() {
  state.configError = null;
  let parsed: any;
  try {
    parsed = JSON.parse(state.configDraft);
  } catch (err: any) {
    state.configError = `JSON 语法错误: ${err?.message || err}`;
    render();
    return;
  }
  state.configSaving = true;
  render();
  try {
    const updated = await callAppTool("app_save_config", { config: parsed });
    applyDashboard(updated);
    state.configOpen = false;
    showToast("配置已保存到 ~/.config/heptabase-lens/config.json");
    if (state.activeTab === "views" && state.activeViewId) {
      void loadSavedView(state.activeViewId);
    }
  } catch (err: any) {
    state.configError = err?.message || String(err);
  } finally {
    state.configSaving = false;
    render();
  }
}

function toggleSelect(card: SelectedCard) {
  if (state.selected[card.id]) {
    delete state.selected[card.id];
  } else {
    state.selected[card.id] = card;
  }
  render();
}

function selectMany(cards: SelectedCard[], label: string) {
  let added = 0;
  for (const c of cards) {
    if (c.id && !state.selected[c.id]) {
      state.selected[c.id] = c;
      added++;
    }
  }
  showToast(added > 0 ? `已加入 ${added} 张${label}` : `${label}已在托盘中`);
  render();
}

function clearSelection() {
  state.selected = {};
  render();
}

function formatSelectionText(cards: SelectedCard[]): string {
  const lines = cards.map((c, idx) => {
    const tags = c.tags.length ? ` [${c.tags.join(", ")}]` : "";
    return `${idx + 1}. ${c.title} (id: ${c.id}, type: ${c.objectType})${tags}`;
  });
  return `以下是我从「卡片库透视」选中的 ${cards.length} 张 Heptabase 卡片：\n` + lines.join("\n");
}

async function attachCardsToContext(cards: SelectedCard[]) {
  if (!state.canAttachContext || cards.length === 0) return;
  try {
    const blocks = cards.map((c) => ({
      type: "text" as const,
      text: `Heptabase Card: ${c.title}\nID: ${c.id}\nType: ${c.objectType}\nTags: ${c.tags.join(", ") || "无"}\nMention: <hepta-mention type="card" id="${c.id}">${c.title}</hepta-mention>`,
      _meta: {
        "com.google.antigravity/ui": {
          label: c.title.slice(0, 28),
          description: `${typeLabel(c.objectType)} · ${c.id}`,
          group: { label: `Heptabase 卡片 (${cards.length})` },
        },
      },
    }));
    await app.updateModelContext({ content: blocks as any });
    showToast(`已将 ${cards.length} 张卡片附到下条消息上下文`);
  } catch (err: any) {
    showToast(`附加失败: ${err?.message || err}`);
  }
}

async function sendCardsToChat(cards: SelectedCard[], customInstruction?: string) {
  if (!state.canSendMessage || cards.length === 0) return;
  const text =
    formatSelectionText(cards) +
    "\n\n" +
    (customInstruction || "请结合我的 Space Instructions，先阅读这些卡片并给出建议方案（任何改动前先列出清单等我确认）。");
  try {
    await app.sendMessage({
      role: "user",
      content: [{ type: "text", text }],
    });
    showToast(`已发送 ${cards.length} 张卡片到当前对话`);
  } catch (err: any) {
    showToast(`发送失败: ${err?.message || err}`);
  }
}

function renderCardRow(item: {
  id: string;
  title: string;
  objectType?: string;
  tags?: string[];
  metaPills?: string[];
  snippets?: string[];
}): string {
  const isSel = Boolean(state.selected[item.id]);
  const otype = item.objectType || "note";
  const tags = item.tags || [];
  const encoded = esc(JSON.stringify({ id: item.id, title: item.title, objectType: otype, tags }));
  const tagPills = tags.slice(0, 4).map((t) => `<span class="pill">${esc(t)}</span>`).join("");
  const extraPills = (item.metaPills || []).join("");
  const snips = (item.snippets || [])
    .slice(0, 2)
    .map((s) => `<div class="card-snippet">${esc(s)}</div>`)
    .join("");

  return `
    <div class="card-row ${isSel ? "selected" : ""}">
      <input type="checkbox" class="card-check" data-select="${encoded}" ${isSel ? "checked" : ""} />
      <div class="card-body" data-open-card="${esc(item.id)}" data-open-type="${esc(otype)}">
        <div class="card-title">${esc(item.title)}</div>
        <div class="card-meta">
          <span class="pill accent">${esc(typeLabel(otype))}</span>
          ${extraPills}
          ${tagPills}
        </div>
        ${snips}
      </div>
    </div>
  `;
}

function renderRadarTab(d: any): string {
  const r = d.radar || { counts: {}, items: [], lookbackDays: 30 };
  const c = r.counts || {};
  const allItems: any[] = r.items || [];
  const q = state.radarSearch.trim().toLowerCase();

  const filtered = allItems.filter((it) => {
    if (state.radarStatusFilter !== "all" && it.status !== state.radarStatusFilter) return false;
    if (state.radarTierFilter !== "all" && it.tier !== state.radarTierFilter) return false;
    if (q) {
      const hay = `${it.title} ${it.highlight} ${it.source} ${it.date}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  // Group by date
  const byDate: Record<string, any[]> = {};
  const dates: string[] = [];
  for (const it of filtered) {
    if (!byDate[it.date]) {
      byDate[it.date] = [];
      dates.push(it.date);
    }
    byDate[it.date].push(it);
  }

  const listHtml =
    dates.length > 0
      ? dates
          .map((dt) => {
            const cardsHtml = byDate[dt]
              .map((it) => {
                const sm = statusMeta(it.status);
                const relCount = (it.relatedCards || []).length;
                const cardCls =
                  it.status === "done" ? "is-done" : it.status === "skipped" ? "is-skipped" : "";
                return `
                  <div class="radar-card ${cardCls}">
                    <div class="radar-top">
                      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                        <span class="pill ${it.tier === "deep" ? "danger" : ""}">${esc(it.tierLabel)}</span>
                        <span class="pill accent">${esc(it.source)}</span>
                        <span class="pill ${sm.cls}">${esc(sm.label)}</span>
                        ${
                          relCount > 0
                            ? `<span class="pill ok">库内关联 ${relCount} 张旧卡</span>`
                            : ""
                        }
                      </div>
                      <span class="panel-sub">${esc(it.arxivId ? `arXiv:${it.arxivId}` : it.date)}</span>
                    </div>
                    <div class="radar-title" data-open-radar="${esc(it.id)}">${esc(it.title)}</div>
                    ${it.highlight ? `<div class="radar-hl">${esc(it.highlight)}</div>` : ""}
                    <div class="radar-actions">
                      <div class="radar-btns">
                        <button class="nlm-btn" data-nlm-learn="${esc(it.id)}">
                          ${state.canSendMessage ? "🎧 NotebookLM 粗学" : "🎧 复制粗学指令"}
                        </button>
                        <button class="primary" data-deep-learn="${esc(it.id)}">
                          ${state.canSendMessage ? "🚀 深度带学" : "📋 复制带学指令"}
                        </button>
                        <button data-open-radar="${esc(it.id)}">速览与旧卡</button>
                        <button class="ghost" data-open-url="${esc(it.url)}">原文 ↗</button>
                      </div>
                      <div class="status-seg">
                        <button class="${it.status === "unread" ? "active" : ""}" data-radar-status="${esc(it.id)}" data-status-val="unread">未读</button>
                        <button class="${it.status === "learning" ? "active" : ""}" data-radar-status="${esc(it.id)}" data-status-val="learning">带学中</button>
                        <button class="${it.status === "done" ? "active" : ""}" data-radar-status="${esc(it.id)}" data-status-val="done">已沉淀</button>
                        <button class="${it.status === "skipped" ? "active" : ""}" data-radar-status="${esc(it.id)}" data-status-val="skipped">跳过</button>
                      </div>
                    </div>
                  </div>
                `;
              })
              .join("");
            return `<div class="date-divider">${esc(dt)} · ${byDate[dt].length} 条</div>${cardsHtml}`;
          })
          .join("")
      : `<div class="empty">
          ${
            allItems.length === 0
              ? `近 ${r.lookbackDays} 天 Journal 中未解析到雷达小节（匹配标题：${esc((r.headings || []).join(" / "))}），可点击右上角「刷新快照」重新扫描。`
              : `当前筛选条件下无匹配雷达条目`
          }
        </div>`;

  return `
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">近 ${r.lookbackDays} 天雷达情报</div>
        <div class="kpi-val accent">${c.total ?? 0}</div>
        <div class="kpi-sub">🔥深度带学 ${c.deep ?? 0} · 👀顺手了解 ${c.skim ?? 0}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">待学（未读）</div>
        <div class="kpi-val ${(c.unread ?? 0) > 0 ? "warn" : ""}">${c.unread ?? 0}</div>
        <div class="kpi-sub">等待挑选进入深度带学</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">带学中</div>
        <div class="kpi-val accent">${c.learning ?? 0}</div>
        <div class="kpi-sub">已发起深度带学尚未闭环</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">已沉淀</div>
        <div class="kpi-val">${c.done ?? 0}</div>
        <div class="kpi-sub">仅本机状态记录，不改写 Journal</div>
      </div>
    </div>

    <div class="panel" style="padding:10px 12px;">
      <div class="radar-filters" style="margin-bottom:0;">
        <div class="filter-pills">
          <button class="fpill ${state.radarStatusFilter === "all" ? "active" : ""}" data-rfilter-status="all">全部 (${c.total ?? 0})</button>
          <button class="fpill ${state.radarStatusFilter === "unread" ? "active" : ""}" data-rfilter-status="unread">未读 (${c.unread ?? 0})</button>
          <button class="fpill ${state.radarStatusFilter === "learning" ? "active" : ""}" data-rfilter-status="learning">带学中 (${c.learning ?? 0})</button>
          <button class="fpill ${state.radarStatusFilter === "done" ? "active" : ""}" data-rfilter-status="done">已沉淀 (${c.done ?? 0})</button>
          <button class="fpill ${state.radarStatusFilter === "skipped" ? "active" : ""}" data-rfilter-status="skipped">跳过 (${c.skipped ?? 0})</button>
        </div>
        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
          <div class="mode-group">
            <button class="mode-btn ${state.radarTierFilter === "all" ? "active" : ""}" data-rfilter-tier="all">全部档位</button>
            <button class="mode-btn ${state.radarTierFilter === "deep" ? "active" : ""}" data-rfilter-tier="deep">🔥 深度</button>
            <button class="mode-btn ${state.radarTierFilter === "skim" ? "active" : ""}" data-rfilter-tier="skim">👀 顺手</button>
          </div>
          <input type="text" id="radar-search-input" placeholder="过滤标题/亮点..." value="${esc(state.radarSearch)}" style="width:165px;padding:4px 8px;" />
        </div>
      </div>
    </div>

    ${listHtml}
  `;
}

function renderRadarDrawer(): string {
  const item = getRadarItemById(state.radarDrawerId);
  if (!item) return "";
  const preview = state.radarPreviews[item.id];
  const deepRel = state.radarDeepRelated[item.id];
  const relMap = state.radarSelectedRelated[item.id] || {};
  const combinedRel: any[] = [];
  const seenRel = new Set<string>();
  for (const rc of [...(item.relatedCards || []), ...(deepRel || [])]) {
    if (!seenRel.has(rc.id)) {
      seenRel.add(rc.id);
      combinedRel.push(rc);
    }
  }
  const selectedRelCount = Object.keys(relMap).length;

  let previewBody = `<div class="empty">点击「拉取速览」获取 arXiv 摘要或 firecrawl-local 原文 Markdown</div>`;
  if (state.radarPreviewLoading && !preview) {
    previewBody = `<div class="empty">正在本地拉取原文/摘要速览...</div>`;
  } else if (preview) {
    if (preview.error) {
      previewBody = `<div class="banner" style="border-radius:6px;">${esc(preview.error)}</div>`;
    } else {
      const metaBits = [
        preview.sourceMethod ? `<span class="pill accent">${esc(preview.sourceMethod)}</span>` : "",
        preview.published ? `<span class="pill">发布 ${esc(preview.published)}</span>` : "",
        preview.fromCache ? `<span class="pill">已缓存</span>` : "",
        preview.truncated ? `<span class="pill">已截断前 4500 字</span>` : "",
      ].join(" ");
      const authorsLine =
        preview.authors && preview.authors.length > 0
          ? `<div class="panel-sub" style="margin-bottom:6px;">作者：${esc(preview.authors.join(", "))}</div>`
          : "";
      const commentLine = preview.comment
        ? `<div class="panel-sub" style="margin-bottom:6px;">备注：${esc(preview.comment)}</div>`
        : "";
      previewBody = `
        <div style="margin-bottom:8px;display:flex;gap:6px;flex-wrap:wrap;">${metaBits}</div>
        ${authorsLine}
        ${commentLine}
        <div class="prose" style="max-height:280px;">${esc(preview.excerpt || "(暂无正文片段)")}</div>
      `;
    }
  }

  const relListHtml =
    combinedRel.length > 0
      ? combinedRel
          .map((rc) => {
            const isChecked = Boolean(relMap[rc.id]);
            const encoded = esc(
              JSON.stringify({
                itemId: item.id,
                card: { id: rc.id, title: rc.title, objectType: rc.objectType || "note", tags: rc.tags || [] },
              })
            );
            return `
              <div class="card-row ${isChecked ? "selected" : ""}">
                <input type="checkbox" class="card-check" data-radar-rel-toggle="${encoded}" ${isChecked ? "checked" : ""} />
                <div class="card-body" data-open-card="${esc(rc.id)}" data-open-type="${esc(rc.objectType || "note")}">
                  <div class="card-title">${esc(rc.title)}</div>
                  <div class="card-meta">
                    ${rc.bucketLabel ? `<span class="pill accent">${esc(rc.bucketLabel)}</span>` : ""}
                    ${rc.matchReason ? `<span class="pill ok">命中: ${esc(rc.matchReason)}</span>` : ""}
                    ${(rc.tags || []).slice(0, 3).map((t: string) => `<span class="pill">${esc(t)}</span>`).join("")}
                  </div>
                </div>
              </div>
            `;
          })
          .join("")
      : `<div class="panel-sub">暂未自动命中标题相似旧卡，可点右上角「深搜卡片库」用语义+关键词挖掘关联旧卡。</div>`;

  return `
    <div class="overlay" data-action="close-radar-drawer">
      <div class="drawer" data-stop-prop="1">
        <div class="drawer-head">
          <div style="min-width:0;">
            <div class="brand-title" style="word-break:break-word;">${esc(item.title)}</div>
            <div class="card-meta" style="margin-top:6px;">
              <span class="pill ${item.tier === "deep" ? "danger" : ""}">${esc(item.tierLabel)}</span>
              <span class="pill accent">${esc(item.source)}</span>
              <span class="pill">${esc(item.date)}</span>
              <button class="ghost sm" data-open-url="${esc(item.url)}">打开原文 ↗</button>
            </div>
          </div>
          <button class="ghost sm" data-action="close-radar-drawer">✕</button>
        </div>

        <div class="drawer-body">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:12px;flex-wrap:wrap;">
            <span class="panel-sub">本机学习状态（不改动 Heptabase Journal）</span>
            <div class="status-seg">
              <button class="${item.status === "unread" ? "active" : ""}" data-radar-status="${esc(item.id)}" data-status-val="unread">未读</button>
              <button class="${item.status === "learning" ? "active" : ""}" data-radar-status="${esc(item.id)}" data-status-val="learning">带学中</button>
              <button class="${item.status === "done" ? "active" : ""}" data-radar-status="${esc(item.id)}" data-status-val="done">已沉淀</button>
              <button class="${item.status === "skipped" ? "active" : ""}" data-radar-status="${esc(item.id)}" data-status-val="skipped">跳过</button>
            </div>
          </div>

          ${
            item.highlight
              ? `<div class="panel">
                  <div class="panel-head"><div class="panel-title">雷达亮点</div></div>
                  <div class="radar-hl" style="margin-bottom:0;">${esc(item.highlight)}</div>
                </div>`
              : ""
          }

          <div class="panel">
            <div class="panel-head">
              <div class="panel-title">原文 / arXiv 速览</div>
              <button class="sm" data-action="refresh-radar-preview" ${state.radarPreviewLoading ? "disabled" : ""}>
                ${state.radarPreviewLoading ? "拉取中..." : "↻ 重新拉取"}
              </button>
            </div>
            ${previewBody}
          </div>

          <div class="panel">
            <div class="panel-head">
              <div class="panel-title">🎧 NotebookLM 粗学形态 <span class="pill ok">已选 ${getSelectedNlmFormats(item.id).length}/${ALL_NLM_FORMATS.length}</span></div>
              <button class="sm" data-action="nlm-toggle-all">全选 / 精简</button>
            </div>
            <div class="nlm-chip-grid">
              ${ALL_NLM_FORMATS.map((f) => {
                const on = Boolean((state.radarNlmFormats[item.id] || {})[f]);
                return `<span class="nlm-chip ${on ? "active" : ""}" data-nlm-format="${esc(f)}">${on ? "✓ " : ""}${esc(f)}</span>`;
              }).join("")}
            </div>
            <div class="panel-sub">默认读取本地 config.json 的 <code>notebooklm_formats</code>；仅导入公开原文链接（arXiv 自动转 PDF 链接）。</div>
          </div>

          <div class="panel">
            <div class="panel-head">
              <div class="panel-title">卡片库关联旧卡 · 以新带旧 <span class="pill accent">已勾选 ${selectedRelCount}</span></div>
              <button class="sm" data-action="radar-deep-related" ${state.radarDeepRelatedLoading ? "disabled" : ""}>
                ${state.radarDeepRelatedLoading ? "深搜中..." : "🔍 深搜卡片库"}
              </button>
            </div>
            <div class="panel-sub" style="margin-bottom:8px;">勾选的旧卡会自动带入深度带学提示词，让 Agent 做类比与 SSOT 查重；点标题可先预览旧卡。</div>
            <div class="item-list">${relListHtml}</div>
          </div>
        </div>

        <div class="drawer-foot">
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
            <button class="nlm-btn" data-nlm-learn="${esc(item.id)}">
              ${state.canSendMessage ? "🎧 送 NotebookLM 粗学" : "🎧 复制粗学指令"}
            </button>
            ${
              state.canAttachContext
                ? `<button data-action="attach-radar">附为对话上下文</button>`
                : `<button data-action="copy-deep-learn">复制带学指令</button>`
            }
          </div>
          <button class="primary" data-deep-learn="${esc(item.id)}">
            ${state.canSendMessage ? "🚀 发起深度带学（精学）" : "📋 复制深度带学指令"}
          </button>
        </div>
      </div>
    </div>
  `;
}

function renderPulseTab(d: any): string {
  const p = d.pulse;
  const a = d.audit;
  const series = p.activitySeries || [];
  const maxVal = Math.max(1, ...series.map((s: any) => Math.max(s.edited || 0, s.created || 0)));

  const chartHtml = series
    .map((s: any) => {
      const hEdit = Math.max(2, Math.round(((s.edited || 0) / maxVal) * 56));
      const hCreate = Math.max(2, Math.round(((s.created || 0) / maxVal) * 56));
      return `
        <div class="chart-col" title="${esc(s.date)} · 新建 ${s.created} / 编辑 ${s.edited}">
          <div class="chart-bars">
            <div class="bar-create" style="height:${s.created ? hCreate : 2}px;opacity:${s.created ? 0.9 : 0.18}"></div>
            <div class="bar-edit" style="height:${s.edited ? hEdit : 2}px;opacity:${s.edited ? 0.85 : 0.18}"></div>
          </div>
          <div class="chart-lbl">${esc(s.label.slice(3))}</div>
        </div>
      `;
    })
    .join("");

  const inboxHtml =
    (p.inboxItems || []).length > 0
      ? p.inboxItems
          .map((it: any) =>
            renderCardRow({
              id: it.cardId || it.inboxItemId,
              title: it.title || "(无标题)",
              objectType: it.objectType || "note",
              tags: it.tags || [],
              metaPills: [
                `<span class="pill ${it.isStale ? "danger" : "warn"}">${it.ageDays}d${it.isStale ? " · 超期GC" : ""}</span>`,
                it.source ? `<span class="pill">${esc(it.source)}</span>` : "",
              ],
            })
          )
          .join("")
      : `<div class="empty">Inbox 已清空，零积压</div>`;

  const todoHtml =
    (p.todoCards || []).length > 0
      ? p.todoCards
          .map((c: any) =>
            renderCardRow({
              id: c.id,
              title: c.title,
              objectType: c.objectType,
              tags: c.tags,
              metaPills: [
                c.editedDaysAgo != null ? `<span class="pill">更新于 ${c.editedDaysAgo}d 前</span>` : "",
              ],
            })
          )
          .join("")
      : `<div class="empty">当前没有匹配待办标签的卡片</div>`;

  const recentNotesHtml =
    (p.recentNotes || []).length > 0
      ? p.recentNotes
          .slice(0, 12)
          .map((c: any) =>
            renderCardRow({
              id: c.id,
              title: c.title,
              objectType: c.objectType,
              tags: c.tags,
              metaPills: [`<span class="pill">${esc(fmtDateShort(c.lastEditedTime))}</span>`],
            })
          )
          .join("")
      : `<div class="empty">近 ${p.recentDays} 天无更新卡片</div>`;

  const journalsHtml =
    (p.recentJournals || []).length > 0
      ? p.recentJournals
          .map((j: any) =>
            renderCardRow({
              id: j.id,
              title: `${j.id} · ${j.title}`,
              objectType: "journal",
              tags: j.tags || [],
              metaPills: [],
            })
          )
          .join("")
      : `<div class="empty">暂无近期 Journal</div>`;

  return `
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">卡片库总量</div>
        <div class="kpi-val accent">${a.totalCards}</div>
        <div class="kpi-sub">白板 ${a.whiteboardCount} · 未打标笔记 ${a.untaggedCount}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Inbox 活跃条目</div>
        <div class="kpi-val ${p.inboxStaleCount > 0 ? "danger" : p.inboxTotal > 0 ? "warn" : ""}">${p.inboxTotal}</div>
        <div class="kpi-sub">超 ${p.inboxGcDays} 天待 GC：${p.inboxStaleCount} 条</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">待办卡片</div>
        <div class="kpi-val">${p.todoCount}</div>
        <div class="kpi-sub">按待办关键词自动聚合</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">近 ${p.recentDays} 天活跃</div>
        <div class="kpi-val">${p.recentActiveCount}</div>
        <div class="kpi-sub">非 Journal 卡片更新数</div>
      </div>
    </div>

    <div class="panel">
      <div class="panel-head">
        <div class="panel-title">近 ${p.recentDays} 天卡片活跃趋势</div>
        <div class="legend">
          <span><i class="swatch" style="background:var(--ok)"></i>新建</span>
          <span><i class="swatch" style="background:var(--accent)"></i>编辑</span>
        </div>
      </div>
      <div class="chart-wrap">${chartHtml}</div>
    </div>

    <div class="grid-2">
      <div class="panel">
        <div class="panel-head">
          <div class="panel-title">Inbox 雷达 <span class="pill ${p.inboxStaleCount > 0 ? "danger" : ""}">${p.inboxTotal}</span></div>
          ${p.inboxItems.length > 0 ? `<button class="sm" data-action="select-inbox">全选 Inbox</button>` : ""}
        </div>
        <div class="item-list">${inboxHtml}</div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <div class="panel-title">✅ 待办卡片 <span class="pill">${p.todoCount}</span></div>
          ${p.todoCount > 0 ? `<button class="sm" data-action="select-todo">全选待办</button>` : ""}
        </div>
        <div class="item-list">${todoHtml}</div>
      </div>
    </div>

    <div class="grid-2">
      <div class="panel">
        <div class="panel-head">
          <div class="panel-title">近期活跃笔记</div>
          <span class="panel-sub">点击任意卡片下钻正文 / 高亮 / 反链</span>
        </div>
        <div class="item-list">${recentNotesHtml}</div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <div class="panel-title">近期 Journal</div>
        </div>
        <div class="item-list">${journalsHtml}</div>
      </div>
    </div>
  `;
}

function renderAuditTab(d: any): string {
  const a = d.audit;
  const maxTagCount = Math.max(
    1,
    ...(a.tagGroups || []).flatMap((g: any) => (g.tags || []).map((t: any) => t.cardCount || 0))
  );

  const groupsHtml = (a.tagGroups || [])
    .map((g: any) => {
      const rows = (g.tags || [])
        .map((t: any) => {
          const pct = Math.max(2, Math.round(((t.cardCount || 0) / maxTagCount) * 100));
          const fillCls = g.isArchive ? "muted" : t.isPublic ? "public" : "";
          const pubBadge = t.isPublic ? `<span class="pill ok">公开区</span>` : "";
          return `
            <div class="tag-bar-row" data-jump-tag="${esc(t.name)}" title="点击在检索页搜索相关卡片">
              <div class="tag-name" style="padding-left:${t.isSubtag ? 12 : 0}px">${esc(t.name)} ${pubBadge}</div>
              <div class="bar-track"><div class="bar-fill ${fillCls}" style="width:${pct}%"></div></div>
              <div class="tag-count">${t.cardCount}</div>
            </div>
          `;
        })
        .join("");
      return `
        <div class="group-block">
          <div class="group-head">
            <span>${esc(g.name)} ${g.isArchive ? '<span class="pill">归档</span>' : ""}</span>
            <span>${g.totalCards} 次打标</span>
          </div>
          ${rows}
        </div>
      `;
    })
    .join("");

  const clustersHtml =
    (a.topicClusters || []).length > 0
      ? a.topicClusters
          .map((cl: any) => {
            const open = Boolean(state.expandedClusters[cl.topic]);
            const cardsHtml = open
              ? `<div class="cluster-body">
                  ${(cl.cards || [])
                    .map((c: any) =>
                      renderCardRow({
                        id: c.id,
                        title: c.title,
                        objectType: c.objectType,
                        tags: c.tags,
                      })
                    )
                    .join("")}
                </div>`
              : "";
            return `
              <div class="cluster-card">
                <div class="cluster-head" data-toggle-cluster="${esc(cl.topic)}">
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                    <strong>${esc(cl.topic)}</strong>
                    <span class="pill accent">${cl.count} 张</span>
                    ${
                      cl.hasWhiteboard
                        ? `<span class="pill ok">已有白板</span>`
                        : `<span class="pill warn">可评估升格白板</span>`
                    }
                  </div>
                  <div style="display:flex;align-items:center;gap:6px;">
                    <button class="sm" data-select-cluster="${esc(cl.topic)}">选中此簇</button>
                    <span class="panel-sub">${open ? "收起 ▲" : "展开 ▼"}</span>
                  </div>
                </div>
                ${cardsHtml}
              </div>
            `;
          })
          .join("")
      : `<div class="empty">暂无达到 ≥ ${a.clusterThreshold} 张阈值的专题聚集</div>`;

  const untaggedHtml =
    (a.untaggedNotes || []).length > 0
      ? a.untaggedNotes
          .slice(0, 20)
          .map((c: any) =>
            renderCardRow({
              id: c.id,
              title: c.title,
              objectType: "note",
              tags: [],
              metaPills: [
                c.editedDaysAgo != null ? `<span class="pill">编辑于 ${c.editedDaysAgo}d 前</span>` : "",
              ],
            })
          )
          .join("")
      : `<div class="empty">所有普通笔记都已打标</div>`;

  const orphansList = state.lastOrphanScan?.orphans || a.knownOrphans || [];
  const orphansHtml =
    orphansList.length > 0
      ? orphansList
          .slice(0, 20)
          .map((c: any) =>
            renderCardRow({
              id: c.id,
              title: c.title,
              objectType: c.objectType,
              tags: c.tags || [],
              metaPills: [`<span class="pill warn">0 反链</span>`],
            })
          )
          .join("")
      : `<div class="empty">点击上方「抽检反链」按需扫描 0 反链孤岛（零大模型 Token 消耗）</div>`;

  return `
    <div class="grid-2">
      <div class="panel">
        <div class="panel-head">
          <div class="panel-title">Tag-First 资产分布</div>
          <span class="panel-sub">共 ${a.totalCards} 张 · 白板 ${a.whiteboardCount} 个</span>
        </div>
        ${groupsHtml || '<div class="empty">暂无标签数据</div>'}
      </div>

      <div class="panel">
        <div class="panel-head">
          <div class="panel-title">专题聚集与白板升格信号 <span class="pill">≥ ${a.clusterThreshold} 张</span></div>
        </div>
        ${clustersHtml}
      </div>
    </div>

    <div class="grid-2">
      <div class="panel">
        <div class="panel-head">
          <div class="panel-title">未打标普通笔记 <span class="pill ${a.untaggedCount > 0 ? "warn" : "ok"}">${a.untaggedCount}</span></div>
          ${a.untaggedCount > 0 ? `<button class="sm" data-action="select-untagged">全选前 20 张</button>` : ""}
        </div>
        <div class="item-list">${untaggedHtml}</div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <div class="panel-title">反链孤岛巡检 <span class="pill">已扫 ${a.scannedBacklinkCount} / 孤岛 ${a.knownOrphanCount}</span></div>
        </div>
        <div class="search-bar">
          <input type="text" id="orphan-tag-input" placeholder="可选：按 Tag 关键词限定抽检（如 Ref / Ask）" value="${esc(state.orphanTagFilter)}" />
          <button class="primary" data-action="scan-orphans" ${state.orphanScanning ? "disabled" : ""}>
            ${state.orphanScanning ? "扫描中..." : "抽检 12 张反链"}
          </button>
        </div>
        <div class="item-list">${orphansHtml}</div>
      </div>
    </div>
  `;
}

function renderRecallTab(d: any): string {
  const clusters = (d.audit?.topicClusters || []).slice(0, 8);
  const chipsHtml = clusters
    .map((cl: any) => `<span class="chip" data-quick-query="${esc(cl.topic)}">${esc(cl.topic)} (${cl.count})</span>`)
    .join("");

  let bodyHtml = `<div class="empty">输入技术主题或关键词，按你的 Ask / Ref / Exp / Paper 体系分桶召回历史沉淀</div>`;
  if (state.recallLoading) {
    bodyHtml = `<div class="empty">正在并行检索 Heptabase...</div>`;
  } else if (state.recallResult) {
    const r = state.recallResult;
    if (r.totalMatches === 0) {
      bodyHtml = `<div class="empty">未找到「${esc(r.query)}」相关卡片${r.cliError ? `（${esc(r.cliError)}）` : ""}</div>`;
    } else {
      const fallbackNote = r.usedCacheFallback
        ? `<div class="banner" style="margin-bottom:10px;border-radius:6px;">Heptabase CLI 暂不可用，当前仅按本地缓存标题匹配</div>`
        : "";
      bodyHtml =
        fallbackNote +
        `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
          <span class="panel-sub">命中 ${r.totalMatches} 张 · 模式: ${esc(r.mode)}</span>
          <button class="sm" data-action="select-recall-all">全部加入托盘</button>
        </div>` +
        (r.buckets || [])
          .map(
            (b: any) => `
          <div class="panel">
            <div class="panel-head">
              <div class="panel-title">${esc(b.label)} <span class="pill accent">${b.count}</span></div>
            </div>
            <div class="item-list">
              ${(b.items || [])
                .map((it: any) =>
                  renderCardRow({
                    id: it.id,
                    title: it.title,
                    objectType: it.objectType,
                    tags: it.tags,
                    metaPills: [
                      ...(it.matchSources || []).map(
                        (s: string) => `<span class="pill">${s === "semantic" ? "语义" : s === "keyword" ? "关键词" : "缓存"}</span>`
                      ),
                      it.lastEditedTime ? `<span class="pill">${esc(fmtDateShort(it.lastEditedTime))}</span>` : "",
                    ],
                    snippets: it.snippets,
                  })
                )
                .join("")}
            </div>
          </div>
        `
          )
          .join("");
    }
  }

  return `
    <div class="panel">
      <div class="panel-head">
        <div class="panel-title">以新带旧 · 分层检索</div>
        <span class="panel-sub">面板内检索消耗 0 大模型 Token，挑好卡片后可一键附到对话</span>
      </div>
      <div class="search-bar">
        <input type="text" id="recall-input" placeholder="输入关键词或自然语言问题（如 FSDP、显存管理、RDMA）..." value="${esc(state.recallQuery)}" />
        <div class="mode-group">
          <button class="mode-btn ${state.recallMode === "hybrid" ? "active" : ""}" data-recall-mode="hybrid">混合</button>
          <button class="mode-btn ${state.recallMode === "keyword" ? "active" : ""}" data-recall-mode="keyword">关键词</button>
          <button class="mode-btn ${state.recallMode === "semantic" ? "active" : ""}" data-recall-mode="semantic">语义</button>
        </div>
        <button class="primary" data-action="do-recall" ${state.recallLoading ? "disabled" : ""}>检索</button>
      </div>
      ${chipsHtml ? `<div class="quick-chips">${chipsHtml}</div>` : ""}
    </div>
    ${bodyHtml}
  `;
}

function renderViewsTab(d: any): string {
  const views = d.savedViews || [];
  const pillsHtml = views
    .map(
      (v: any) => `
      <button class="view-pill ${state.activeViewId === v.id ? "active" : ""}" data-select-view="${esc(v.id)}">
        <span>${esc(v.name)}</span>
        <span class="tab-badge">${v.count ?? 0}</span>
      </button>
    `
    )
    .join("");

  let contentHtml = `<div class="empty">选择一个定制视图查看结果</div>`;
  if (state.viewLoading) {
    contentHtml = `<div class="empty">正在执行视图筛选...</div>`;
  } else if (state.viewResult) {
    const vr = state.viewResult;
    const items = vr.items || [];
    contentHtml = `
      <div class="panel">
        <div class="panel-head">
          <div>
            <div class="panel-title">${esc(vr.view?.name || "")} <span class="pill accent">${vr.totalCount} 条</span></div>
            ${vr.view?.description ? `<div class="panel-sub">${esc(vr.view.description)}</div>` : ""}
          </div>
          ${items.length > 0 ? `<button class="sm" data-action="select-view-items">选中当前列表</button>` : ""}
        </div>
        <div class="item-list">
          ${
            items.length > 0
              ? items
                  .map((it: any) =>
                    renderCardRow({
                      id: it.id,
                      title: it.title,
                      objectType: it.objectType,
                      tags: it.tags || [],
                      metaPills: [
                        it.ageDays != null ? `<span class="pill warn">停留 ${it.ageDays}d</span>` : "",
                        it.editedDaysAgo != null ? `<span class="pill">编辑于 ${it.editedDaysAgo}d 前</span>` : "",
                      ],
                    })
                  )
                  .join("")
              : `<div class="empty">该视图当前命中 0 条记录</div>`
          }
        </div>
      </div>
    `;
  }

  return `
    <div class="panel">
      <div class="panel-head">
        <div class="panel-title">定制 Saved Views</div>
        <button class="sm" data-action="open-config">⚙ 编辑规则与视图</button>
      </div>
      <div class="view-tabs">${pillsHtml || '<span class="panel-sub">尚未配置 Saved View</span>'}</div>
    </div>
    ${contentHtml}
  `;
}

function renderDrawer(): string {
  if (!state.drawerOpen) return "";
  if (state.drawerLoading) {
    return `
      <div class="overlay" style="z-index:45;" data-action="close-drawer">
        <div class="drawer" data-stop-prop="1">
          <div class="drawer-head">
            <div class="brand-title">正在读取卡片正文、高亮与反链...</div>
            <button class="ghost sm" data-action="close-drawer">✕</button>
          </div>
          <div class="drawer-body"><div class="empty">按需拉取中...</div></div>
        </div>
      </div>
    `;
  }
  const c = state.drawerCard;
  if (!c) return "";
  const isSel = Boolean(state.selected[c.id]);
  const blHtml =
    (c.backlinks || []).length > 0
      ? c.backlinks
          .map(
            (b: any) => `
          <div class="card-row">
            <div class="card-body" data-open-card="${esc(b.id)}" data-open-type="${esc(b.objectType)}">
              <div class="card-title">${esc(b.title)}</div>
              <div class="card-meta"><span class="pill accent">${esc(typeLabel(b.objectType))}</span></div>
              ${(b.context || []).map((ctx: string) => `<div class="card-snippet">${esc(ctx)}</div>`).join("")}
            </div>
          </div>
        `
          )
          .join("")
      : `<div class="panel-sub">当前卡片暂无反链（0 backlinks）</div>`;

  return `
    <div class="overlay" style="z-index:45;" data-action="close-drawer">
      <div class="drawer" data-stop-prop="1">
        <div class="drawer-head">
          <div style="min-width:0;">
            <div class="brand-title" style="word-break:break-word;">${esc(c.title)}</div>
            <div class="card-meta" style="margin-top:6px;">
              <span class="pill accent">${esc(typeLabel(c.objectType))}</span>
              ${(c.tags || []).map((t: string) => `<span class="pill">${esc(t)}</span>`).join("")}
              ${c.lastEditedTime ? `<span class="pill">编辑 ${esc(fmtDateShort(c.lastEditedTime))}</span>` : ""}
              <span class="pill ${c.backlinkCount === 0 ? "warn" : "ok"}">${c.backlinkCount ?? 0} 反链</span>
            </div>
          </div>
          <button class="ghost sm" data-action="close-drawer">✕</button>
        </div>

        <div class="drawer-body">
          ${c.cliError ? `<div class="banner" style="margin-bottom:10px;border-radius:6px;">读取提示：${esc(c.cliError)}</div>` : ""}

          ${
            c.highlights
              ? `<div class="panel">
                  <div class="panel-head"><div class="panel-title">高亮与批注 (Highlights)</div></div>
                  <div class="prose">${esc(c.highlights)}</div>
                </div>`
              : ""
          }

          <div class="panel">
            <div class="panel-head">
              <div class="panel-title">卡片内容阅读 <span class="panel-sub" style="font-weight:400;">(${c.lineCount || 0} 行)</span></div>
              <div class="mode-group">
                <button class="mode-btn ${!state.drawerRawMode ? "active" : ""}" data-drawer-mode="rich">精排</button>
                <button class="mode-btn ${state.drawerRawMode ? "active" : ""}" data-drawer-mode="raw">原文</button>
              </div>
            </div>
            ${
              c.body
                ? state.drawerRawMode
                  ? `<div class="prose">${esc(c.body)}</div>`
                  : `<div class="md-view">${renderMarkdown(c.body)}</div>`
                : `<div class="prose">(无文本内容，可能为 PDF/媒体卡，可点击下方带入对话让 Agent 读取)</div>`
            }
          </div>

          <div class="panel">
            <div class="panel-head">
              <div class="panel-title">反向链接 Backlinks (${c.backlinkCount ?? 0})</div>
            </div>
            <div class="item-list">${blHtml}</div>
          </div>
        </div>

        <div class="drawer-foot">
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button data-action="drawer-toggle-select">${isSel ? "✓ 已在托盘" : "+ 加入托盘"}</button>
            <button data-action="drawer-copy-mention">复制 @mention</button>
            <button data-action="drawer-copy-id">复制 ID</button>
          </div>
          <div style="display:flex;gap:6px;">
            ${state.canAttachContext ? `<button class="primary" data-action="drawer-attach">附到当前对话</button>` : ""}
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderConfigModal(): string {
  if (!state.configOpen) return "";
  const cfgPath = state.dashboard?.configPath || "~/.config/heptabase-lens/config.json";
  return `
    <div class="overlay" style="z-index:50;" data-action="close-config">
      <div class="drawer" data-stop-prop="1">
        <div class="drawer-head">
          <div>
            <div class="brand-title">定制规则与 Saved Views 配置</div>
            <div class="panel-sub">仅保存在本机 ${esc(cfgPath)}（不会修改 Heptabase 空间）</div>
          </div>
          <button class="ghost sm" data-action="close-config">✕</button>
        </div>
        <div class="drawer-body">
          ${state.configError ? `<div class="banner" style="margin-bottom:10px;border-radius:6px;">${esc(state.configError)}</div>` : ""}
          <textarea class="code-editor" id="config-json-editor">${esc(state.configDraft)}</textarea>
          <div class="panel-sub" style="margin-top:8px;">
            可自定义字段：<code>radar_lookback_days</code>、<code>radar_section_headings</code>、<code>notebooklm_formats</code>、<code>notebooklm_focus_template</code>、<code>inbox_gc_days</code>、<code>whiteboard_cluster_threshold</code>、<code>recall_buckets</code>、<code>saved_views</code>。
          </div>
        </div>
        <div class="drawer-foot">
          <button data-action="close-config">取消</button>
          <button class="primary" data-action="save-config" ${state.configSaving ? "disabled" : ""}>
            ${state.configSaving ? "保存中..." : "保存配置"}
          </button>
        </div>
      </div>
    </div>
  `;
}

function renderTray(): string {
  const cards = Object.values(state.selected);
  if (cards.length === 0) return "";
  return `
    <div class="tray">
      <div class="tray-info">
        <span>已选 ${cards.length} 张卡片</span>
        <button class="ghost sm" data-action="clear-selection">清空</button>
      </div>
      <div class="tray-actions">
        ${state.canAttachContext ? `<button class="primary" data-action="tray-attach">附为对话上下文</button>` : ""}
        ${state.canSendMessage ? `<button data-action="tray-send">发给 Agent 处理</button>` : ""}
        <button data-action="tray-copy-list">复制卡片清单</button>
      </div>
    </div>
  `;
}

function render() {
  const root = document.getElementById("app");
  if (!root) return;

  if (state.loading && !state.dashboard) {
    root.innerHTML = `<div class="empty">正在读取 Heptabase 卡片库快照...</div>`;
    return;
  }
  if (state.error && !state.dashboard) {
    root.innerHTML = `
      <div class="empty">
        <div style="margin-bottom:10px;color:var(--danger);">${esc(state.error)}</div>
        <button class="primary" data-action="refresh">重试刷新</button>
      </div>
    `;
    bindEvents();
    return;
  }

  const d = state.dashboard;
  const staleCount = d?.pulse?.inboxStaleCount || 0;
  const unreadRadar = d?.radar?.counts?.unread || 0;
  const dotCls = !d?.cliAvailable ? "err" : staleCount > 0 ? "warn" : "";
  const surfaceHint = state.canSendMessage ? "会话侧栏 · 一键直发深度带学" : "全屏视图 · 一键复制带学指令";

  let tabContent = "";
  if (state.activeTab === "radar") tabContent = renderRadarTab(d);
  else if (state.activeTab === "pulse") tabContent = renderPulseTab(d);
  else if (state.activeTab === "audit") tabContent = renderAuditTab(d);
  else if (state.activeTab === "recall") tabContent = renderRecallTab(d);
  else tabContent = renderViewsTab(d);

  root.innerHTML = `
    <div class="topbar">
      <div class="brand">
        <span class="brand-icon">◎</span>
        <div>
          <div class="brand-title">Heptabase 研学台</div>
          <div class="sync-meta">
            <span class="dot ${dotCls}"></span>
            <span>同步于 ${esc(fmtRelative(d?.syncedAt))}</span>
            <span>·</span>
            <span>${esc(surfaceHint)}</span>
          </div>
        </div>
      </div>
      <div class="topbar-actions">
        <button data-action="open-config">⚙ 规则</button>
        <button class="primary" data-action="refresh" ${state.refreshing ? "disabled" : ""}>
          ${state.refreshing ? "刷新中..." : "↻ 刷新快照"}
        </button>
      </div>
    </div>

    ${
      d?.staleWarning
        ? `<div class="banner"><span>⚠ ${esc(d.staleWarning)}</span><button class="sm" data-action="refresh">重试连接</button></div>`
        : ""
    }

    <div class="tabs">
      <button class="tab-btn ${state.activeTab === "radar" ? "active" : ""}" data-tab="radar">
        📡 每日雷达
        ${unreadRadar > 0 ? `<span class="tab-badge alert">${unreadRadar} 未读</span>` : `<span class="tab-badge">${d?.radar?.counts?.total ?? 0}</span>`}
      </button>
      <button class="tab-btn ${state.activeTab === "pulse" ? "active" : ""}" data-tab="pulse">
        脉搏与待办
        ${staleCount > 0 ? `<span class="tab-badge alert">${staleCount} 超期</span>` : `<span class="tab-badge">${d?.pulse?.inboxTotal ?? 0}</span>`}
      </button>
      <button class="tab-btn ${state.activeTab === "audit" ? "active" : ""}" data-tab="audit">
        资产巡检
        <span class="tab-badge">${d?.audit?.untaggedCount ?? 0} 无标</span>
      </button>
      <button class="tab-btn ${state.activeTab === "recall" ? "active" : ""}" data-tab="recall">
        以新带旧检索
      </button>
      <button class="tab-btn ${state.activeTab === "views" ? "active" : ""}" data-tab="views">
        定制视图
        <span class="tab-badge">${(d?.savedViews || []).length}</span>
      </button>
    </div>

    <div class="main">${tabContent}</div>
    ${renderTray()}
    ${renderRadarDrawer()}
    ${renderDrawer()}
    ${renderConfigModal()}
    ${state.toast ? `<div class="toast">${esc(state.toast)}</div>` : ""}
  `;

  bindEvents();
}

function bindEvents() {
  document.querySelectorAll("[data-tab]").forEach((el) => {
    el.addEventListener("click", () => {
      const tab = (el as HTMLElement).dataset.tab as TabId;
      state.activeTab = tab;
      render();
      if (tab === "views" && state.activeViewId && !state.viewResult) {
        void loadSavedView(state.activeViewId);
      }
    });
  });

  document.querySelectorAll("[data-stop-prop]").forEach((el) => {
    el.addEventListener("click", (ev) => ev.stopPropagation());
  });

  // Radar events
  document.querySelectorAll("[data-rfilter-status]").forEach((el) => {
    el.addEventListener("click", () => {
      state.radarStatusFilter = ((el as HTMLElement).dataset.rfilterStatus as any) || "all";
      render();
    });
  });

  document.querySelectorAll("[data-rfilter-tier]").forEach((el) => {
    el.addEventListener("click", () => {
      state.radarTierFilter = ((el as HTMLElement).dataset.rfilterTier as any) || "all";
      render();
    });
  });

  const radarSearch = document.getElementById("radar-search-input") as HTMLInputElement | null;
  if (radarSearch) {
    radarSearch.addEventListener("input", () => {
      state.radarSearch = radarSearch.value;
      render();
      const again = document.getElementById("radar-search-input") as HTMLInputElement | null;
      if (again) {
        again.focus();
        again.setSelectionRange(again.value.length, again.value.length);
      }
    });
  }

  document.querySelectorAll("[data-open-radar]").forEach((el) => {
    el.addEventListener("click", () => {
      const id = (el as HTMLElement).dataset.openRadar || "";
      if (id) openRadarDrawer(id);
    });
  });

  document.querySelectorAll("[data-deep-learn]").forEach((el) => {
    el.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const id = (el as HTMLElement).dataset.deepLearn || "";
      const item = getRadarItemById(id);
      if (item) void launchDeepLearn(item);
    });
  });

  document.querySelectorAll("[data-nlm-learn]").forEach((el) => {
    el.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const id = (el as HTMLElement).dataset.nlmLearn || "";
      const item = getRadarItemById(id);
      if (item) void launchNotebookLm(item);
    });
  });

  document.querySelectorAll("[data-nlm-format]").forEach((el) => {
    el.addEventListener("click", () => {
      const fmt = (el as HTMLElement).dataset.nlmFormat || "";
      const rid = state.radarDrawerId;
      if (!rid || !fmt) return;
      if (!state.radarNlmFormats[rid]) {
        const fmap: Record<string, boolean> = {};
        for (const f of ALL_NLM_FORMATS) fmap[f] = true;
        state.radarNlmFormats[rid] = fmap;
      }
      state.radarNlmFormats[rid][fmt] = !state.radarNlmFormats[rid][fmt];
      render();
    });
  });

  document.querySelectorAll("[data-drawer-mode]").forEach((el) => {
    el.addEventListener("click", () => {
      state.drawerRawMode = (el as HTMLElement).dataset.drawerMode === "raw";
      render();
    });
  });

  document.querySelectorAll("[data-open-url]").forEach((el) => {
    el.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const url = (el as HTMLElement).dataset.openUrl || "";
      if (url) void openExternalUrl(url);
    });
  });

  document.querySelectorAll("[data-radar-status]").forEach((el) => {
    el.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const id = (el as HTMLElement).dataset.radarStatus || "";
      const val = ((el as HTMLElement).dataset.statusVal || "unread") as RadarStatus;
      if (id) void updateRadarStatus(id, val);
    });
  });

  document.querySelectorAll("[data-radar-rel-toggle]").forEach((el) => {
    el.addEventListener("change", (ev) => {
      ev.stopPropagation();
      const raw = (el as HTMLElement).dataset.radarRelToggle;
      if (!raw) return;
      const { itemId, card } = JSON.parse(raw);
      if (!state.radarSelectedRelated[itemId]) state.radarSelectedRelated[itemId] = {};
      if (state.radarSelectedRelated[itemId][card.id]) {
        delete state.radarSelectedRelated[itemId][card.id];
      } else {
        state.radarSelectedRelated[itemId][card.id] = card;
      }
      render();
    });
  });

  // General card selection & navigation
  document.querySelectorAll("[data-select]").forEach((el) => {
    el.addEventListener("change", (ev) => {
      ev.stopPropagation();
      const raw = (el as HTMLElement).dataset.select;
      if (raw) toggleSelect(JSON.parse(raw));
    });
  });

  document.querySelectorAll("[data-open-card]").forEach((el) => {
    el.addEventListener("click", () => {
      const id = (el as HTMLElement).dataset.openCard || "";
      const otype = (el as HTMLElement).dataset.openType || "note";
      if (id) void openCardDetail(id, otype);
    });
  });

  document.querySelectorAll("[data-toggle-cluster]").forEach((el) => {
    el.addEventListener("click", () => {
      const topic = (el as HTMLElement).dataset.toggleCluster || "";
      state.expandedClusters[topic] = !state.expandedClusters[topic];
      render();
    });
  });

  document.querySelectorAll("[data-select-cluster]").forEach((el) => {
    el.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const topic = (el as HTMLElement).dataset.selectCluster || "";
      const cl = (state.dashboard?.audit?.topicClusters || []).find((x: any) => x.topic === topic);
      if (cl?.cards) selectMany(cl.cards, `「${topic}」卡片`);
    });
  });

  document.querySelectorAll("[data-jump-tag]").forEach((el) => {
    el.addEventListener("click", () => {
      const tagName = (el as HTMLElement).dataset.jumpTag || "";
      state.activeTab = "recall";
      state.recallQuery = tagName.replace(/^[^\w\u4e00-\u9fa5]+/, "").split(/[·|]/)[0].trim() || tagName;
      state.recallMode = "keyword";
      void runRecall(state.recallQuery);
    });
  });

  document.querySelectorAll("[data-quick-query]").forEach((el) => {
    el.addEventListener("click", () => {
      const q = (el as HTMLElement).dataset.quickQuery || "";
      void runRecall(q);
    });
  });

  document.querySelectorAll("[data-recall-mode]").forEach((el) => {
    el.addEventListener("click", () => {
      state.recallMode = ((el as HTMLElement).dataset.recallMode as any) || "hybrid";
      render();
    });
  });

  document.querySelectorAll("[data-select-view]").forEach((el) => {
    el.addEventListener("click", () => {
      const vid = (el as HTMLElement).dataset.selectView || "";
      if (vid) void loadSavedView(vid);
    });
  });

  const recallInput = document.getElementById("recall-input") as HTMLInputElement | null;
  if (recallInput) {
    recallInput.addEventListener("input", () => {
      state.recallQuery = recallInput.value;
    });
    recallInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") void runRecall(recallInput.value);
    });
  }

  const orphanInput = document.getElementById("orphan-tag-input") as HTMLInputElement | null;
  if (orphanInput) {
    orphanInput.addEventListener("input", () => {
      state.orphanTagFilter = orphanInput.value;
    });
  }

  const cfgEditor = document.getElementById("config-json-editor") as HTMLTextAreaElement | null;
  if (cfgEditor) {
    cfgEditor.addEventListener("input", () => {
      state.configDraft = cfgEditor.value;
    });
  }

  document.querySelectorAll("[data-action]").forEach((el) => {
    el.addEventListener("click", () => {
      const act = (el as HTMLElement).dataset.action;
      const radarItem = getRadarItemById(state.radarDrawerId);

      if (act === "refresh") void loadDashboard(true);
      else if (act === "do-recall") void runRecall();
      else if (act === "scan-orphans") void runOrphanScan();
      else if (act === "close-radar-drawer") {
        state.radarDrawerId = null;
        render();
      } else if (act === "nlm-toggle-all" && radarItem) {
        const cur = getSelectedNlmFormats(radarItem.id);
        const fmap: Record<string, boolean> = {};
        if (cur.length === ALL_NLM_FORMATS.length) {
          const core = new Set(["音频概览", "演示文稿", "信息图", "思维导图"]);
          for (const f of ALL_NLM_FORMATS) fmap[f] = core.has(f);
        } else {
          for (const f of ALL_NLM_FORMATS) fmap[f] = true;
        }
        state.radarNlmFormats[radarItem.id] = fmap;
        render();
      } else if (act === "refresh-radar-preview" && radarItem) {
        void fetchRadarPreview(radarItem, true);
      } else if (act === "radar-deep-related" && radarItem) {
        void runRadarDeepRelated(radarItem);
      } else if (act === "copy-deep-learn" && radarItem) {
        copyText(buildDeepLearnPrompt(radarItem), "深度带学指令");
      } else if (act === "attach-radar" && radarItem) {
        void attachRadarToContext(radarItem);
      } else if (act === "close-drawer") {
        state.drawerOpen = false;
        render();
      } else if (act === "open-config") {
        state.configDraft = JSON.stringify(state.dashboard?.config || {}, null, 2);
        state.configError = null;
        state.configOpen = true;
        render();
      } else if (act === "close-config") {
        state.configOpen = false;
        render();
      } else if (act === "save-config") {
        void saveConfigDraft();
      } else if (act === "clear-selection") {
        clearSelection();
      } else if (act === "tray-attach") {
        void attachCardsToContext(Object.values(state.selected));
      } else if (act === "tray-send") {
        void sendCardsToChat(Object.values(state.selected));
      } else if (act === "tray-copy-list") {
        copyText(formatSelectionText(Object.values(state.selected)), "卡片清单");
      } else if (act === "select-inbox") {
        const items = (state.dashboard?.pulse?.inboxItems || []).map((it: any) => ({
          id: it.cardId || it.inboxItemId,
          title: it.title || "(无标题)",
          objectType: it.objectType || "note",
          tags: it.tags || [],
        }));
        selectMany(items, "Inbox 条目");
      } else if (act === "select-todo") {
        selectMany(state.dashboard?.pulse?.todoCards || [], "待办卡片");
      } else if (act === "select-untagged") {
        selectMany((state.dashboard?.audit?.untaggedNotes || []).slice(0, 20), "未打标笔记");
      } else if (act === "select-recall-all") {
        const all = (state.recallResult?.buckets || []).flatMap((b: any) => b.items || []);
        selectMany(all, "检索结果");
      } else if (act === "select-view-items") {
        selectMany(state.viewResult?.items || [], "视图结果");
      } else if (act === "drawer-toggle-select" && state.drawerCard) {
        toggleSelect({
          id: state.drawerCard.id,
          title: state.drawerCard.title,
          objectType: state.drawerCard.objectType,
          tags: state.drawerCard.tags || [],
        });
      } else if (act === "drawer-copy-mention" && state.drawerCard) {
        copyText(state.drawerCard.mention || state.drawerCard.id, "卡片 @mention");
      } else if (act === "drawer-copy-id" && state.drawerCard) {
        copyText(state.drawerCard.id, "卡片 ID");
      } else if (act === "drawer-attach" && state.drawerCard) {
        void attachCardsToContext([
          {
            id: state.drawerCard.id,
            title: state.drawerCard.title,
            objectType: state.drawerCard.objectType,
            tags: state.drawerCard.tags || [],
          },
        ]);
      }
    });
  });
}

// Register MCP App lifecycle handlers before connect()
app.ontoolinput = ({ arguments: args }: any) => {
  if (args?.tab && ["radar", "pulse", "audit", "recall", "views"].includes(args.tab)) {
    state.activeTab = args.tab;
  }
  if (args?.query) {
    state.recallQuery = String(args.query);
  }
};

app.ontoolresult = (result: any) => {
  if (result?.structuredContent) {
    applyDashboard(result.structuredContent);
  }
};

app.onhostcontextchanged = (ctx: any) => {
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function boot() {
  try {
    await app.connect();
    const ctx = app.getHostContext();
    if (ctx?.theme) applyDocumentTheme(ctx.theme);
    if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);

    const caps: any = app.getHostCapabilities() || {};
    state.canAttachContext = Boolean(caps.updateModelContext);
    state.canSendMessage = Boolean(caps.message);
    state.canOpenLinks = Boolean(caps.openLinks);
  } catch (err: any) {
    state.error = `宿主连接失败: ${err?.message || err}`;
    render();
    return;
  }

  window.setTimeout(() => {
    if (!state.dashboard && !state.error) {
      void loadDashboard(false);
    }
  }, 300);
}

void boot();
