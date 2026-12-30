#!/usr/bin/env python3
"""Zero-dependency stdio MCP App Server for heptabase-lens.

Exposes:
- Model-visible read-only tools:
  - open_lens       (UI entrypoint: aux_pane + global)
  - lens_pulse      (daily pulse, Inbox GC alerts, Todos, recent activity)
  - lens_audit      (Tag-First distribution, untagged notes, topic clusters, orphans)
  - lens_recall     (bucketed keyword/semantic/hybrid recall)
  - lens_saved_view (execute configured Saved View)
- App-only tools (visibility: ["app"], 0 LLM token overhead):
  - app_get_dashboard
  - app_refresh_snapshot
  - app_recall
  - app_get_card_detail
  - app_scan_orphans
  - app_run_saved_view
  - app_save_config
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

sys.path.insert(0, str(Path(__file__).resolve().parent))
import lens_engine as engine  # noqa: E402

APP_URI = "ui://heptabase-lens/app.html"
SERVER_NAME = "heptabase-lens"
SERVER_VERSION = "0.3.0"
PLUGIN_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_HTML_PATH = PLUGIN_ROOT / "dist" / "app.html"


def get_html_path() -> Path:
    env_html = os.environ.get("HEPTABASE_LENS_APP_HTML")
    return Path(env_html).expanduser() if env_html else DEFAULT_HTML_PATH


def summarize_radar_text(radar: Dict[str, Any], status_filter: str = "", tier_filter: str = "") -> str:
    items = radar.get("items") or []
    if status_filter:
        items = [it for it in items if it.get("status") == status_filter]
    if tier_filter:
        items = [it for it in items if it.get("tier") == tier_filter]
    c = radar.get("counts") or {}
    lines = [
        f"每日雷达情报聚合（近 {radar.get('lookbackDays', 30)} 天，共 {c.get('total', 0)} 条："
        f"未读 {c.get('unread', 0)} / 带学中 {c.get('learning', 0)} / 已沉淀 {c.get('done', 0)}）"
    ]
    for it in items[:20]:
        rel = f" · 关联旧卡 {len(it.get('relatedCards') or [])} 张" if it.get("relatedCards") else ""
        lines.append(
            f"- [{it['date']}][{it['status']}][{it['tierLabel']}] {it['title']} ({it['url']}){rel}"
        )
        if it.get("highlight"):
            lines.append(f"  亮点: {it['highlight'][:220]}")
    return "\n".join(lines)


def summarize_pulse_text(payload: Dict[str, Any]) -> str:
    p = payload["pulse"]
    a = payload["audit"]
    lines = [
        f"Heptabase 卡片库透视（同步时间: {payload.get('syncedAt') or '未同步'}）",
        f"- 卡片总数: {a['totalCards']}（白板: {a['whiteboardCount']}，未打标笔记: {a['untaggedCount']}）",
        f"- Inbox 活跃: {p['inboxTotal']} 条（超 {p['inboxGcDays']} 天待 GC: {p['inboxStaleCount']} 条）",
        f"- 待办卡片: {p['todoCount']} 张；近 {p['recentDays']} 天活跃笔记: {p['recentActiveCount']} 张",
    ]
    if payload.get("staleWarning"):
        lines.append(f"- 提示: {payload['staleWarning']}")
    if p["inboxItems"]:
        lines.append("\n活跃 Inbox:")
        for it in p["inboxItems"][:10]:
            flag = " [超期GC]" if it["isStale"] else ""
            lines.append(f"  - [{it['ageDays']}d]{flag} {it['title']} ({it['cardId']})")
    if p["todoCards"]:
        lines.append("\n待办卡片:")
        for tc in p["todoCards"][:10]:
            lines.append(f"  - {tc['title']} ({tc['id']})")
    return "\n".join(lines)


def summarize_audit_text(payload: Dict[str, Any]) -> str:
    a = payload["audit"]
    lines = [
        f"Heptabase 资产健康巡检（卡片总数: {a['totalCards']}，白板: {a['whiteboardCount']}）",
        f"- 未打标普通笔记: {a['untaggedCount']} 张",
        f"- 已扫描反链卡片: {a['scannedBacklinkCount']} 张，其中已知 0 反链孤岛: {a['knownOrphanCount']} 张",
        "\nTag 分组分布:",
    ]
    for g in a["tagGroups"]:
        tag_str = ", ".join(f"{t['name']}({t['cardCount']})" for t in g["tags"])
        suffix = " [归档]" if g["isArchive"] else ""
        lines.append(f"  - {g['name']}{suffix}: {tag_str}")
    if a["topicClusters"]:
        lines.append(f"\n专题聚集提醒（≥ {a['clusterThreshold']} 张，适合评估升格为白板）:")
        for cl in a["topicClusters"][:8]:
            wb_flag = " [已有白板]" if cl["hasWhiteboard"] else " [可建白板]"
            lines.append(f"  - {cl['topic']}: {cl['count']} 张{wb_flag}")
    return "\n".join(lines)


def summarize_recall_text(res: Dict[str, Any]) -> str:
    lines = [f"分层检索「{res['query']}」（模式: {res['mode']}，命中 {res['totalMatches']} 张）:"]
    if res.get("cliError"):
        lines.append(f"- CLI 提示: {res['cliError']}")
    for b in res["buckets"]:
        lines.append(f"\n### {b['label']} ({b['count']})")
        for it in b["items"]:
            tags_txt = f" [{', '.join(it['tags'])}]" if it["tags"] else ""
            lines.append(f"- {it['title']} (`{it['id']}`){tags_txt}")
            for sn in it.get("snippets", [])[:2]:
                lines.append(f"  > {sn[:160]}")
    return "\n".join(lines)


def summarize_saved_view_text(res: Dict[str, Any]) -> str:
    v = res["view"]
    lines = [f"Saved View「{v['name']}」({v['id']})：共命中 {res['totalCount']} 条"]
    if v.get("description"):
        lines.append(f"说明: {v['description']}")
    for it in res["items"][:25]:
        tags_txt = f" [{', '.join(it.get('tags', []))}]" if it.get("tags") else ""
        lines.append(f"- {it['title']} (`{it['id']}`){tags_txt}")
    return "\n".join(lines)


# --- Model-visible tool handlers ---


def tool_open_lens(args: Dict[str, Any]) -> Dict[str, Any]:
    force = bool(args.get("refresh", False))
    payload = engine.build_dashboard_payload(force_refresh=force)
    initial_tab = args.get("tab") or "radar"
    initial_query = args.get("query") or ""
    card_id = str(args.get("card_id") or "").strip()
    object_type = str(args.get("object_type") or "").strip() or None
    payload["initialTab"] = initial_tab
    payload["initialQuery"] = initial_query
    summary_text = summarize_radar_text(payload["radar"]) + "\n\n" + summarize_pulse_text(payload)
    if card_id:
        detail = engine.get_card_detail(card_id=card_id, object_type=object_type)
        payload["initialCardDetail"] = detail
        summary_text = f"已在 Heptabase 研学台右侧栏精排打开卡片：{detail['title']} ({card_id}，{detail['lineCount']} 行，{detail['backlinkCount']} 条反链)\n\n" + summary_text
    return {
        "content": [{"type": "text", "text": summary_text}],
        "structuredContent": payload,
    }


def tool_lens_radar(args: Dict[str, Any]) -> Dict[str, Any]:
    force = bool(args.get("refresh", False))
    status_filter = str(args.get("status") or "").strip()
    tier_filter = str(args.get("tier") or "").strip()
    payload = engine.build_dashboard_payload(force_refresh=force)
    radar = payload["radar"]
    items = radar.get("items") or []
    if status_filter:
        items = [it for it in items if it.get("status") == status_filter]
    if tier_filter:
        items = [it for it in items if it.get("tier") == tier_filter]
    return {
        "content": [{"type": "text", "text": summarize_radar_text(radar, status_filter, tier_filter)}],
        "structuredContent": {
            "syncedAt": payload["syncedAt"],
            "counts": radar["counts"],
            "lookbackDays": radar["lookbackDays"],
            "items": items,
        },
    }


def tool_lens_pulse(args: Dict[str, Any]) -> Dict[str, Any]:
    force = bool(args.get("refresh", False))
    payload = engine.build_dashboard_payload(force_refresh=force)
    return {
        "content": [{"type": "text", "text": summarize_pulse_text(payload)}],
        "structuredContent": {
            "syncedAt": payload["syncedAt"],
            "cliAvailable": payload["cliAvailable"],
            "staleWarning": payload["staleWarning"],
            "pulse": payload["pulse"],
        },
    }


def tool_lens_audit(args: Dict[str, Any]) -> Dict[str, Any]:
    force = bool(args.get("refresh", False))
    scan_orphans_limit = int(args.get("scan_orphans_limit", 0) or 0)
    tag_filter = args.get("tag_filter") or None

    snap = engine.ensure_snapshot(force_refresh=force)
    scan_res = None
    if scan_orphans_limit > 0:
        scan_res = engine.scan_backlink_orphans(
            snap, tag_filter=tag_filter, limit=scan_orphans_limit
        )
    payload = engine.build_dashboard_payload(force_refresh=False)
    text = summarize_audit_text(payload)
    if scan_res:
        text += f"\n\n本次反链抽检: 扫描 {scan_res['scannedCount']} 张，发现 0 反链孤岛 {scan_res['orphanFoundCount']} 张。"
    return {
        "content": [{"type": "text", "text": text}],
        "structuredContent": {
            "syncedAt": payload["syncedAt"],
            "audit": payload["audit"],
            "orphanScan": scan_res,
        },
    }


def tool_lens_recall(args: Dict[str, Any]) -> Dict[str, Any]:
    query = str(args.get("query") or "").strip()
    mode = str(args.get("mode") or "hybrid")
    limit = int(args.get("limit") or 20)
    res = engine.recall_context(query=query, mode=mode, limit=limit)
    return {
        "content": [{"type": "text", "text": summarize_recall_text(res)}],
        "structuredContent": res,
    }


def tool_lens_saved_view(args: Dict[str, Any]) -> Dict[str, Any]:
    view_name = str(args.get("view") or "").strip()
    force = bool(args.get("refresh", False))
    snap = engine.ensure_snapshot(force_refresh=force)
    res = engine.run_saved_view(view_name, snapshot=snap)
    return {
        "content": [{"type": "text", "text": summarize_saved_view_text(res)}],
        "structuredContent": res,
    }


# --- App-only tool handlers (visibility: ["app"]) ---


def tool_app_get_dashboard(args: Dict[str, Any]) -> Dict[str, Any]:
    force = bool(args.get("refresh", False))
    payload = engine.build_dashboard_payload(force_refresh=force)
    return {
        "content": [{"type": "text", "text": "ok"}],
        "structuredContent": payload,
    }


def tool_app_get_card_detail(args: Dict[str, Any]) -> Dict[str, Any]:
    card_id = str(args.get("card_id") or "").strip()
    if not card_id:
        raise ValueError("缺少 card_id")
    obj_type = args.get("object_type")
    detail = engine.get_card_detail(card_id=card_id, object_type=obj_type)
    return {
        "content": [{"type": "text", "text": detail["title"]}],
        "structuredContent": detail,
    }


def tool_app_scan_orphans(args: Dict[str, Any]) -> Dict[str, Any]:
    snap = engine.ensure_snapshot(force_refresh=False)
    tag_filter = args.get("tag_filter") or None
    limit = int(args.get("limit") or 12)
    only_unscanned = bool(args.get("only_unscanned", True))
    scan_res = engine.scan_backlink_orphans(
        snap, tag_filter=tag_filter, limit=limit, only_unscanned=only_unscanned
    )
    payload = engine.build_dashboard_payload(force_refresh=False)
    return {
        "content": [{"type": "text", "text": "ok"}],
        "structuredContent": {
            "scan": scan_res,
            "dashboard": payload,
        },
    }


def tool_app_save_config(args: Dict[str, Any]) -> Dict[str, Any]:
    cfg_data = args.get("config")
    if not isinstance(cfg_data, dict):
        raise ValueError("config 必须是 JSON 对象")
    engine.save_config(cfg_data)
    payload = engine.build_dashboard_payload(force_refresh=False)
    return {
        "content": [{"type": "text", "text": "saved"}],
        "structuredContent": payload,
    }


def tool_app_set_radar_status(args: Dict[str, Any]) -> Dict[str, Any]:
    item_id = str(args.get("item_id") or "").strip()
    status = str(args.get("status") or "").strip()
    note = args.get("note")
    notebook_url = args.get("notebook_url")
    if not item_id or not status:
        raise ValueError("缺少 item_id 或 status")
    entry = engine.set_radar_status(
        item_id=item_id, status=status, note=note, notebook_url=notebook_url
    )
    payload = engine.build_dashboard_payload(force_refresh=False)
    return {
        "content": [{"type": "text", "text": status}],
        "structuredContent": {
            "entry": entry,
            "dashboard": payload,
        },
    }


def tool_app_fetch_radar_preview(args: Dict[str, Any]) -> Dict[str, Any]:
    url = str(args.get("url") or "").strip()
    arxiv_id = args.get("arxiv_id") or None
    force = bool(args.get("refresh", False))
    preview = engine.fetch_radar_preview(url=url, arxiv_id=arxiv_id, force_refresh=force)
    return {
        "content": [{"type": "text", "text": preview.get("sourceMethod", "ok")}],
        "structuredContent": preview,
    }


def tool_app_radar_related(args: Dict[str, Any]) -> Dict[str, Any]:
    query = str(args.get("query") or "").strip()
    res = engine.recall_context(query=query, mode="hybrid", limit=12)
    return {
        "content": [{"type": "text", "text": f"found {res['totalMatches']}"}],
        "structuredContent": res,
    }


TOOLS_SPEC: List[Dict[str, Any]] = [
    {
        "name": "open_lens",
        "title": "Heptabase 研学台",
        "description": "打开 Heptabase 研学台（只读个人研学工作台 UI 面板），支持每日雷达一键送 NotebookLM 粗学与深度带学精学、卡片 Markdown 精排阅读、脉搏待办、Tag 资产巡检与 Saved Views。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "tab": {
                    "type": "string",
                    "enum": ["radar", "pulse", "audit", "recall", "views"],
                    "description": "可选，初始打开的标签页（默认 radar）",
                },
                "query": {
                    "type": "string",
                    "description": "可选，打开即在分层检索中搜索该主题",
                },
                "card_id": {
                    "type": "string",
                    "description": "可选，打开研学台后立即在抽屉中精排展开指定 Heptabase 卡片（或 Journal 日期 YYYY-MM-DD）",
                },
                "object_type": {
                    "type": "string",
                    "description": "可选，配合 card_id 指定对象类型（note / journal / pdf / web）",
                },
                "refresh": {
                    "type": "boolean",
                    "description": "是否强制从 Heptabase CLI 刷新元数据快照（默认使用本地缓存秒开）",
                },
            },
            "additionalProperties": False,
        },
        "_meta": {
            "ui": {"resourceUri": APP_URI},
            "com.google.antigravity/ui": {
                "entrypoints": [
                    {"type": "aux_pane", "title": "Heptabase 研学台"},
                    {"type": "global", "title": "Heptabase 研学台"},
                ]
            },
        },
    },
    {
        "name": "lens_radar",
        "title": "Heptabase 每日雷达情报",
        "description": "只读解析近期 Heptabase Journal 中的每日雷达小节，返回所有精选论文/工程博客条目、亮点、URL、本机学习状态（未读/带学中/已沉淀/跳过）以及卡片库关联旧卡。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "status": {
                    "type": "string",
                    "enum": ["unread", "learning", "done", "skipped"],
                    "description": "可选，按学习状态筛选",
                },
                "tier": {
                    "type": "string",
                    "enum": ["deep", "skim"],
                    "description": "可选，按档位筛选（deep=值得深度带学，skim=顺手了解）",
                },
                "refresh": {"type": "boolean", "description": "是否先强制刷新快照"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "lens_pulse",
        "title": "Heptabase 每日脉搏",
        "description": "只读获取 Heptabase 今日脉搏：Inbox 活跃条目、超期 GC 预警、待办卡片与近期活跃笔记/Journal 摘要。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "refresh": {"type": "boolean", "description": "是否强制刷新快照"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "lens_audit",
        "title": "Heptabase 资产健康巡检",
        "description": "只读巡检 Heptabase 卡片库：Tag 分组分布、未打标笔记、专题聚集（白板升格信号）以及可选的反链孤岛抽检。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "refresh": {"type": "boolean", "description": "是否强制刷新快照"},
                "scan_orphans_limit": {
                    "type": "integer",
                    "minimum": 0,
                    "maximum": 30,
                    "description": "可选，顺带抽检反链的卡片数量（0 表示不新扫，仅返回已有缓存统计）",
                },
                "tag_filter": {
                    "type": "string",
                    "description": "可选，限定反链抽检只针对包含该关键词的 Tag",
                },
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "lens_recall",
        "title": "Heptabase 分层以新带旧检索",
        "description": "只读检索 Heptabase 历史卡片并按个人 PKM 分桶（如 Ask / Ref / Exp / Paper）归类返回标题、标签与匹配片段，用于写新卡查重或对话回忆。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "检索关键词或自然语言主题"},
                "mode": {
                    "type": "string",
                    "enum": ["hybrid", "keyword", "semantic"],
                    "description": "检索模式，默认 hybrid（关键词+语义并行合并）",
                },
                "limit": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 30,
                    "description": "最多返回卡片数，默认 20",
                },
            },
            "required": ["query"],
            "additionalProperties": False,
        },
    },
    {
        "name": "lens_saved_view",
        "title": "运行 Heptabase 定制视图",
        "description": "运行用户在本地 config.json 中定义的 Saved View（如超期 Inbox、近 14 天笔记、未打标笔记、久未翻看旧卡等）。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "view": {"type": "string", "description": "Saved View 的 id 或名称（留空返回第一个）"},
                "refresh": {"type": "boolean", "description": "是否先刷新快照"},
            },
            "additionalProperties": False,
        },
    },
    # App-only tools
    {
        "name": "app_get_dashboard",
        "title": "Load Dashboard",
        "description": "Load or refresh dashboard payload for UI.",
        "inputSchema": {
            "type": "object",
            "properties": {"refresh": {"type": "boolean"}},
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "app_recall",
        "title": "UI Layered Recall",
        "description": "Run bucketed keyword/semantic/hybrid recall for UI.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string"},
                "mode": {"type": "string", "enum": ["hybrid", "keyword", "semantic"]},
                "limit": {"type": "integer"},
            },
            "required": ["query"],
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "app_get_card_detail",
        "title": "UI Card Detail",
        "description": "Read full card content, highlights, and backlinks on demand.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "card_id": {"type": "string"},
                "object_type": {"type": "string"},
            },
            "required": ["card_id"],
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "app_scan_orphans",
        "title": "UI Scan Backlink Orphans",
        "description": "Scan a batch of cards for 0-backlink islands.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "tag_filter": {"type": "string"},
                "limit": {"type": "integer"},
                "only_unscanned": {"type": "boolean"},
            },
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "app_run_saved_view",
        "title": "UI Run Saved View",
        "description": "Run a Saved View from local config.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "view": {"type": "string"},
            },
            "required": ["view"],
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "app_save_config",
        "title": "UI Save Local Config",
        "description": "Persist local plugin rules & Saved Views to ~/.config/heptabase-lens/config.json.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "config": {"type": "object"},
            },
            "required": ["config"],
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "app_set_radar_status",
        "title": "UI Update Radar Learning Status",
        "description": "Update local learning status for a radar entry without modifying Heptabase.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "item_id": {"type": "string"},
                "status": {"type": "string", "enum": ["unread", "learning", "done", "skipped"]},
                "note": {"type": "string"},
                "notebook_url": {"type": "string"},
            },
            "required": ["item_id", "status"],
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "app_fetch_radar_preview",
        "title": "UI Fetch Radar Source Preview",
        "description": "Fetch clean arXiv abstract or firecrawl-local Markdown preview for a radar URL.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "url": {"type": "string"},
                "arxiv_id": {"type": "string"},
                "refresh": {"type": "boolean"},
            },
            "required": ["url"],
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "app_radar_related",
        "title": "UI Deep Search Related Cards for Radar",
        "description": "Run hybrid recall on a radar topic to discover related historical cards.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string"},
            },
            "required": ["query"],
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
]

TOOL_HANDLERS = {
    "open_lens": tool_open_lens,
    "lens_radar": tool_lens_radar,
    "lens_pulse": tool_lens_pulse,
    "lens_audit": tool_lens_audit,
    "lens_recall": tool_lens_recall,
    "lens_saved_view": tool_lens_saved_view,
    "app_get_dashboard": tool_app_get_dashboard,
    "app_recall": tool_lens_recall,
    "app_get_card_detail": tool_app_get_card_detail,
    "app_scan_orphans": tool_app_scan_orphans,
    "app_run_saved_view": tool_lens_saved_view,
    "app_save_config": tool_app_save_config,
    "app_set_radar_status": tool_app_set_radar_status,
    "app_fetch_radar_preview": tool_app_fetch_radar_preview,
    "app_radar_related": tool_app_radar_related,
}


def make_result(req_id: Any, result: Dict[str, Any]) -> Dict[str, Any]:
    return {"jsonrpc": "2.0", "id": req_id, "result": result}


def make_error(req_id: Any, code: int, message: str) -> Dict[str, Any]:
    return {"jsonrpc": "2.0", "id": req_id, "error": {"code": code, "message": message}}


def handle_request(msg: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    method = msg.get("method")
    req_id = msg.get("id")
    params = msg.get("params") or {}

    if req_id is None:
        return None

    if method == "initialize":
        proto = params.get("protocolVersion") or "2025-03-26"
        return make_result(
            req_id,
            {
                "protocolVersion": proto,
                "capabilities": {
                    "tools": {"listChanged": False},
                    "resources": {"subscribe": False, "listChanged": False},
                },
                "serverInfo": {
                    "name": SERVER_NAME,
                    "version": SERVER_VERSION,
                },
            },
        )

    if method == "ping":
        return make_result(req_id, {})

    if method == "tools/list":
        return make_result(req_id, {"tools": TOOLS_SPEC})

    if method == "tools/call":
        name = params.get("name")
        arguments = params.get("arguments") or {}
        handler = TOOL_HANDLERS.get(name)
        if handler is None:
            return make_error(req_id, -32601, f"Unknown tool: {name}")
        try:
            res = handler(arguments)
            return make_result(req_id, res)
        except Exception as exc:
            return make_result(
                req_id,
                {
                    "isError": True,
                    "content": [{"type": "text", "text": f"执行失败: {exc}"}],
                },
            )

    if method == "resources/list":
        return make_result(
            req_id,
            {
                "resources": [
                    {
                        "uri": APP_URI,
                        "name": "Heptabase 研学台",
                        "description": "Read-only Heptabase research & learning workbench UI.",
                        "mimeType": "text/html;profile=mcp-app",
                        "_meta": {
                            "ui": {"prefersBorder": False},
                            "com.google.antigravity/ui": {"scrollable": False},
                        },
                    }
                ]
            },
        )

    if method == "resources/read":
        uri = params.get("uri")
        if uri != APP_URI:
            return make_error(req_id, -32002, f"Resource not found: {uri}")
        html_path = get_html_path()
        if not html_path.is_file():
            return make_error(req_id, -32603, f"UI bundle missing: {html_path}")
        html = html_path.read_text(encoding="utf-8")
        return make_result(
            req_id,
            {
                "contents": [
                    {
                        "uri": APP_URI,
                        "mimeType": "text/html;profile=mcp-app",
                        "text": html,
                        "_meta": {
                            "ui": {"prefersBorder": False},
                            "com.google.antigravity/ui": {"scrollable": False},
                        },
                    }
                ]
            },
        )

    return make_error(req_id, -32601, f"Method not found: {method}")


def main() -> int:
    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except Exception as exc:
            sys.stderr.write(f"[heptabase-lens-mcp] invalid JSON: {exc}\n")
            sys.stderr.flush()
            continue
        try:
            resp = handle_request(msg)
        except Exception as exc:
            sys.stderr.write(f"[heptabase-lens-mcp] unhandled error: {exc}\n")
            sys.stderr.flush()
            req_id = msg.get("id")
            resp = make_error(req_id, -32603, str(exc)) if req_id is not None else None
        if resp is not None:
            sys.stdout.write(json.dumps(resp, ensure_ascii=False) + "\n")
            sys.stdout.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
