#!/usr/bin/env python3
"""Zero-dependency read-only Heptabase Lens engine.

Collects metadata snapshots via the local `heptabase` CLI (strictly read-only),
caches metadata under `~/.cache/heptabase-lens/snapshot.json`, loads personal
rules & Saved Views from `~/.config/heptabase-lens/config.json`, and provides
pulse, health audit, layered recall, on-demand card detail/highlights/backlinks,
and Saved View execution.
"""

from __future__ import annotations

import concurrent.futures
import copy
import datetime
import json
import os
import re
import shutil
import subprocess
import time
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

PLUGIN_ROOT = Path(__file__).resolve().parent.parent
EXAMPLE_CONFIG_PATH = PLUGIN_ROOT / "config.example.json"
DEFAULT_CONFIG_PATH = Path.home() / ".config" / "heptabase-lens" / "config.json"
DEFAULT_CACHE_PATH = Path.home() / ".cache" / "heptabase-lens" / "snapshot.json"

READ_TYPE_MAP = {
    "note": "card",
    "card": "card",
    "pdf": "pdfCard",
    "pdfCard": "pdfCard",
    "journal": "journal",
    "web": "webCard",
    "webCard": "webCard",
    "video": "videoCard",
    "videoCard": "videoCard",
    "audio": "audioCard",
    "audioCard": "audioCard",
    "image": "imageCard",
    "imageCard": "imageCard",
    "highlightElement": "highlightElement",
    "interactiveCard": "interactiveCard",
}

ENGLISH_STOPWORDS = {
    "the", "and", "for", "with", "from", "into", "that", "this", "what", "when",
    "where", "which", "while", "how", "why", "who", "are", "was", "were", "can",
    "will", "not", "but", "all", "any", "one", "two", "via", "using", "based",
    "towards", "toward", "over", "under", "about", "through", "between", "after",
    "before", "during", "without", "within", "fast", "large", "small", "high",
    "low", "new", "old", "best", "full", "deep", "open", "real", "time", "data",
    "model", "models", "system", "systems", "learning", "training", "inference",
    "paper", "papers", "book", "books", "note", "notes", "blog", "todo", "guide",
    "intro", "introduction", "overview", "part", "study", "review", "analysis",
    "design", "method", "methods", "code", "work", "test", "pdf", "card", "http",
    "https", "www", "com", "org", "github", "arxiv", "untitled", "draft", "final",
    "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec",
}

DEFAULT_CONFIG: Dict[str, Any] = {
    "inbox_gc_days": 30,
    "recent_days": 14,
    "whiteboard_cluster_threshold": 5,
    "todo_tag_keywords": ["Todo", "待办"],
    "exclude_archive_groups": ["Archive", "归档"],
    "public_tag_keywords": ["Public", "Blog", "数字花园"],
    "recall_buckets": [
        {"id": "ask", "label": "❓ 问题与踩坑", "tag_keywords": ["Ask", "问题", "踩坑"]},
        {"id": "ref", "label": "📌 速查与方法", "tag_keywords": ["Ref", "速查", "方法"]},
        {"id": "exp", "label": "🧪 实验与复盘", "tag_keywords": ["Exp", "实验", "复盘"]},
        {"id": "paper", "label": "📄 论文与书籍", "tag_keywords": ["Paper", "论文", "Book", "书籍"]},
    ],
    "saved_views": [
        {
            "id": "stale-inbox",
            "name": "超期 Inbox 待清理",
            "description": "在 Inbox 停留超过 30 天未处理的条目",
            "source": "inbox",
            "min_age_days": 30,
            "limit": 50,
        },
        {
            "id": "recent-notes",
            "name": "近 14 天活跃笔记",
            "description": "最近两周新建或编辑过的普通笔记卡片",
            "source": "cards",
            "card_types": ["note"],
            "max_edited_days": 14,
            "limit": 40,
        },
        {
            "id": "untagged-notes",
            "name": "未打标孤立笔记",
            "description": "尚未归入任何 Tag 的普通笔记（不含 Journal）",
            "source": "cards",
            "card_types": ["note"],
            "untagged_only": True,
            "limit": 50,
        },
        {
            "id": "dormant-refs",
            "name": "久未翻看高价值旧卡",
            "description": "超过 60 天未编辑的 Ref / Paper / Book 卡片，适合间隔重温",
            "source": "cards",
            "card_types": ["note", "pdf"],
            "tag_keywords": ["Ref", "Paper", "Book", "论文", "速查"],
            "min_unedited_days": 60,
            "limit": 30,
        },
    ],
}


def get_config_path() -> Path:
    env = os.environ.get("HEPTABASE_LENS_CONFIG")
    return Path(env).expanduser() if env else DEFAULT_CONFIG_PATH


def get_cache_path() -> Path:
    env = os.environ.get("HEPTABASE_LENS_CACHE")
    return Path(env).expanduser() if env else DEFAULT_CACHE_PATH


def resolve_heptabase_bin() -> str:
    env_bin = os.environ.get("HEPTABASE_BIN")
    if env_bin and Path(env_bin).expanduser().is_file():
        return str(Path(env_bin).expanduser())
    found = shutil.which("heptabase")
    if found:
        return found
    for candidate in (
        "/usr/local/bin/heptabase",
        "/opt/homebrew/bin/heptabase",
        str(Path.home() / ".local" / "bin" / "heptabase"),
    ):
        if Path(candidate).is_file():
            return candidate
    return "heptabase"


def load_config() -> Dict[str, Any]:
    path = get_config_path()
    base = copy.deepcopy(DEFAULT_CONFIG)
    if EXAMPLE_CONFIG_PATH.is_file():
        try:
            ex = json.loads(EXAMPLE_CONFIG_PATH.read_text(encoding="utf-8"))
            if isinstance(ex, dict):
                base.update(ex)
        except Exception:
            pass
    if path.is_file():
        try:
            user_cfg = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(user_cfg, dict):
                base.update(user_cfg)
        except Exception:
            pass
    return normalize_config(base)


def normalize_config(cfg: Dict[str, Any]) -> Dict[str, Any]:
    out = copy.deepcopy(DEFAULT_CONFIG)
    out.update(cfg)
    out["inbox_gc_days"] = max(1, int(out.get("inbox_gc_days", 30)))
    out["recent_days"] = max(1, int(out.get("recent_days", 14)))
    out["whiteboard_cluster_threshold"] = max(2, int(out.get("whiteboard_cluster_threshold", 5)))
    for key in ("todo_tag_keywords", "exclude_archive_groups", "public_tag_keywords"):
        val = out.get(key)
        if not isinstance(val, list):
            out[key] = DEFAULT_CONFIG[key]
        else:
            out[key] = [str(x).strip() for x in val if str(x).strip()]
    if not isinstance(out.get("recall_buckets"), list):
        out["recall_buckets"] = copy.deepcopy(DEFAULT_CONFIG["recall_buckets"])
    if not isinstance(out.get("saved_views"), list):
        out["saved_views"] = copy.deepcopy(DEFAULT_CONFIG["saved_views"])
    return out


def save_config(new_cfg: Dict[str, Any]) -> Dict[str, Any]:
    normalized = normalize_config(new_cfg)
    path = get_config_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(normalized, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp, path)
    return normalized


def parse_iso_dt(raw: Optional[str]) -> Optional[datetime.datetime]:
    if not raw:
        return None
    s = str(raw).strip()
    if not s:
        return None
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    try:
        dt = datetime.datetime.fromisoformat(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=datetime.timezone.utc)
        return dt
    except Exception:
        return None


def utc_now() -> datetime.datetime:
    return datetime.datetime.now(datetime.timezone.utc)


def days_since(raw: Optional[str], now: Optional[datetime.datetime] = None) -> Optional[int]:
    dt = parse_iso_dt(raw)
    if dt is None:
        return None
    ref = now or utc_now()
    delta = ref - dt.astimezone(datetime.timezone.utc)
    return max(0, int(delta.total_seconds() // 86400))


def run_heptabase(args: List[str], timeout: int = 20) -> Tuple[bool, Any, str]:
    """Run a read-only `heptabase` CLI command and parse JSON output."""
    binary = resolve_heptabase_bin()
    env = os.environ.copy()
    path_parts = env.get("PATH", "").split(":")
    for extra in ("/usr/local/bin", "/opt/homebrew/bin", str(Path.home() / ".local" / "bin")):
        if extra not in path_parts:
            path_parts.append(extra)
    env["PATH"] = ":".join(p for p in path_parts if p)

    try:
        proc = subprocess.run(
            [binary, *args],
            capture_output=True,
            text=True,
            timeout=timeout,
            env=env,
            check=False,
        )
    except FileNotFoundError:
        return False, None, f"未找到 heptabase CLI（尝试路径: {binary}）"
    except subprocess.TimeoutExpired:
        return False, None, f"heptabase {' '.join(args)} 超时（>{timeout}s）"
    except Exception as exc:
        return False, None, str(exc)

    stdout = (proc.stdout or "").strip()
    stderr = (proc.stderr or "").strip()
    if proc.returncode != 0:
        err_msg = stderr or stdout or f"exit code {proc.returncode}"
        return False, None, err_msg

    if not stdout:
        return True, {}, ""
    try:
        return True, json.loads(stdout), ""
    except json.JSONDecodeError:
        return True, {"content": stdout}, ""


def parse_tag_list(content: str) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    groups: List[Dict[str, Any]] = []
    tags: List[Dict[str, Any]] = []
    current_group: Optional[Dict[str, Any]] = None
    group_re = re.compile(r'^---\s+Group\s+"(.*?)"\s+\[([^\]]+)\]\s+---\s*$')
    tag_re = re.compile(r'^(\s*)tag\s+"(.*?)"\s+\[([^\]]+)\]\s+(\d+)\s+card')

    for line in content.splitlines():
        gm = group_re.match(line.strip())
        if gm:
            current_group = {
                "id": gm.group(2),
                "name": gm.group(1),
                "tagIds": [],
                "totalCards": 0,
            }
            groups.append(current_group)
            continue

        tm = tag_re.match(line)
        if tm:
            indent = len(tm.group(1))
            tag_name = tm.group(2)
            tag_id = tm.group(3)
            card_count = int(tm.group(4))
            tag_obj = {
                "id": tag_id,
                "name": tag_name,
                "cardCount": card_count,
                "groupId": current_group["id"] if current_group else None,
                "groupName": current_group["name"] if current_group else "未分组",
                "isSubtag": indent >= 4,
            }
            tags.append(tag_obj)
            if current_group is not None:
                current_group["tagIds"].append(tag_id)
                current_group["totalCards"] += card_count

    return groups, tags


def parse_inbox_list(content: str) -> List[Dict[str, Any]]:
    items: List[Dict[str, Any]] = []
    header_re = re.compile(
        r'^-\s+inbox item\s+\[([^\]]+)\]\s+·\s+([^·]+?)\s+·\s+([^·]+?)\s+·\s+(\S+)\s*$'
    )
    card_re = re.compile(
        r'^\s+([a-zA-Z]+)\s+"(.*?)"\s+\[([^\]]+)\](?:\s+·\s+(.*))?$'
    )
    current: Optional[Dict[str, Any]] = None

    for line in content.splitlines():
        hm = header_re.match(line)
        if hm:
            current = {
                "inboxItemId": hm.group(1),
                "status": hm.group(2).strip(),
                "source": hm.group(3).strip(),
                "addedTime": hm.group(4).strip(),
                "objectType": "note",
                "cardId": "",
                "title": "",
                "placement": "",
                "tags": [],
            }
            items.append(current)
            continue

        if current is not None:
            cm = card_re.match(line)
            if cm:
                raw_type = cm.group(1).strip()
                current["objectType"] = "note" if raw_type == "card" else raw_type
                current["title"] = cm.group(2)
                current["cardId"] = cm.group(3)
                rest = (cm.group(4) or "").strip()
                parts = [p.strip() for p in rest.split("·") if p.strip()]
                for part in parts:
                    if part.startswith("tags:"):
                        tag_str = part[len("tags:"):].strip()
                        current["tags"] = re.findall(r'"([^"]+)"', tag_str)
                    elif part == "no tags":
                        current["tags"] = []
                    else:
                        current["placement"] = part
                continue

    return items


def parse_search_results(content: str) -> List[Dict[str, Any]]:
    """Parse `heptabase search keyword` or `search semantic` text output."""
    obj_re = re.compile(
        r'^(card|pdfCard|videoCard|audioCard|imageCard|webCard|interactiveCard|journal|highlightElement|whiteboard|section|textElement|mindMap|tag)\s+"(.*?)"\s+\[([^\]]+)\](.*)$'
    )
    results: List[Dict[str, Any]] = []
    current: Optional[Dict[str, Any]] = None
    snippet_lines: List[str] = []

    def flush() -> None:
        nonlocal current, snippet_lines
        if current is not None:
            cleaned = [ln for ln in snippet_lines if ln.strip() and ln.strip() != "---"]
            current["snippets"] = cleaned[:6]
            results.append(current)
        current = None
        snippet_lines = []

    for line in content.splitlines():
        m = obj_re.match(line)
        if m:
            flush()
            raw_type = m.group(1)
            norm_type = "note" if raw_type == "card" else ("pdf" if raw_type == "pdfCard" else raw_type)
            current = {
                "id": m.group(3),
                "rawType": raw_type,
                "objectType": norm_type,
                "title": m.group(2),
                "meta": m.group(4).strip(),
                "snippets": [],
            }
        elif current is not None:
            if line.startswith("  ") or line.startswith("\t"):
                snippet_lines.append(line.strip())
    flush()
    return results


def parse_backlinks(content: str) -> List[Dict[str, Any]]:
    obj_re = re.compile(
        r'^(card|pdfCard|videoCard|audioCard|imageCard|webCard|interactiveCard|journal|whiteboard|section|textElement|mindMap)\s+"(.*?)"\s+\[([^\]]+)\](.*)$'
    )
    links: List[Dict[str, Any]] = []
    current: Optional[Dict[str, Any]] = None

    for line in content.splitlines():
        m = obj_re.match(line)
        if m:
            raw_type = m.group(1)
            current = {
                "id": m.group(3),
                "objectType": "note" if raw_type == "card" else raw_type,
                "title": m.group(2),
                "context": [],
            }
            links.append(current)
        elif current is not None and line.strip().startswith("- content:"):
            snippet = line.strip()[len("- content:"):].strip()
            if snippet and len(current["context"]) < 3:
                current["context"].append(snippet[:220])
    return links


def parse_object_read(content: str) -> Dict[str, Any]:
    """Parse `heptabase object read` into clean body lines & tag list."""
    lines = content.splitlines()
    body_lines: List[str] = []
    tags: List[str] = []
    line_re = re.compile(r'^(\d+)\t(.*)$')
    tag_line_re = re.compile(r'^-\s+tag\s+"(.*?)"\s+\[([^\]]+)\]')
    in_body = False

    for line in lines:
        lm = line_re.match(line)
        if lm:
            in_body = True
            body_lines.append(lm.group(2))
            continue
        if not in_body:
            tm = tag_line_re.match(line.strip())
            if tm:
                tags.append(tm.group(1))
        else:
            body_lines.append(line)

    body = "\n".join(body_lines).strip()
    if not body and lines:
        body = content.strip()
    return {
        "body": body,
        "lineCount": len(body_lines),
        "tagsFromHeader": tags,
    }


def load_cached_snapshot() -> Optional[Dict[str, Any]]:
    path = get_cache_path()
    if not path.is_file():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else None
    except Exception:
        return None


def save_snapshot(snapshot: Dict[str, Any]) -> None:
    path = get_cache_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(snapshot, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, path)


def refresh_snapshot(preserve_backlinks: bool = True) -> Dict[str, Any]:
    """Fetch a fresh read-only metadata snapshot from `heptabase` CLI."""
    started = time.monotonic()
    prev = load_cached_snapshot() if preserve_backlinks else None
    prev_backlinks: Dict[str, int] = {}
    if prev:
        for card in prev.get("cards", []):
            if "backlinkCount" in card and card["backlinkCount"] is not None:
                prev_backlinks[card["id"]] = card["backlinkCount"]

    ok_tags, tags_data, err_tags = run_heptabase(["tag", "list"], timeout=15)
    if not ok_tags:
        if prev:
            prev_copy = copy.deepcopy(prev)
            prev_copy["cliAvailable"] = False
            prev_copy["staleWarning"] = (
                f"Heptabase 桌面端未启动或 CLI 不可用（{err_tags}），当前展示上次缓存快照。可运行 `heptabase start` 后点击刷新。"
            )
            return prev_copy
        return {
            "syncedAt": None,
            "cliAvailable": False,
            "staleWarning": f"无法连接 Heptabase CLI：{err_tags}。请确认 Heptabase 桌面端已运行并在设置中开启 CLI。",
            "tagGroups": [],
            "tags": [],
            "cards": [],
            "inbox": [],
            "whiteboards": [],
            "totalCards": 0,
            "syncDurationMs": int((time.monotonic() - started) * 1000),
        }

    tag_groups, tags = parse_tag_list(str(tags_data.get("content", "")))

    # Paginate card list (limit=100 per page)
    all_cards: List[Dict[str, Any]] = []
    offset = 0
    total_reported = 0
    for _ in range(25):
        ok_c, cdata, _ = run_heptabase(
            ["card", "list", "--limit", "100", "--offset", str(offset), "--sort", "lastUpdatedTime"],
            timeout=20,
        )
        if not ok_c or not isinstance(cdata, dict):
            break
        batch = cdata.get("results") or []
        total_reported = int(cdata.get("total") or total_reported)
        all_cards.extend(batch)
        if len(batch) < 100 or len(all_cards) >= total_reported:
            break
        offset += 100

    # Parallel fetch: inbox list, whiteboard list, and tag cards for non-empty tags
    inbox_items: List[Dict[str, Any]] = []
    whiteboards: List[Dict[str, Any]] = []
    card_tags_map: Dict[str, List[Dict[str, str]]] = defaultdict(list)

    def fetch_tag_cards(tag_obj: Dict[str, Any]) -> Tuple[Dict[str, Any], List[Dict[str, Any]]]:
        ok_tc, tcdata, _ = run_heptabase(["tag", "cards", tag_obj["id"]], timeout=15)
        if not ok_tc or not isinstance(tcdata, dict):
            return tag_obj, []
        return tag_obj, tcdata.get("cards") or []

    non_empty_tags = [t for t in tags if t.get("cardCount", 0) > 0]

    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
        fut_inbox = pool.submit(run_heptabase, ["inbox", "list"], 15)
        fut_wb = pool.submit(run_heptabase, ["whiteboard", "list", "--limit", "100"], 15)
        fut_tag_cards = [pool.submit(fetch_tag_cards, t) for t in non_empty_tags]

        ok_in, in_data, _ = fut_inbox.result()
        if ok_in and isinstance(in_data, dict):
            inbox_items = parse_inbox_list(str(in_data.get("content", "")))

        ok_wb, wb_data, _ = fut_wb.result()
        if ok_wb and isinstance(wb_data, dict):
            whiteboards = wb_data.get("whiteboards") or []

        for fut in concurrent.futures.as_completed(fut_tag_cards):
            tag_obj, tcards = fut.result()
            for tc in tcards:
                cid = tc.get("id")
                if cid:
                    card_tags_map[cid].append({
                        "id": tag_obj["id"],
                        "name": tag_obj["name"],
                        "groupName": tag_obj.get("groupName", "未分组"),
                    })

    # Deduplicate cards and attach tags + preserved backlink counts
    seen_ids = set()
    enriched_cards: List[Dict[str, Any]] = []
    for c in all_cards:
        cid = c.get("id")
        if not cid or cid in seen_ids:
            continue
        seen_ids.add(cid)
        tlist = card_tags_map.get(cid, [])
        enriched_cards.append({
            "id": cid,
            "objectType": c.get("objectType", "note"),
            "title": (c.get("title") or "").strip() or "(无标题)",
            "createdTime": c.get("createdTime"),
            "lastEditedTime": c.get("lastEditedTime"),
            "tags": [t["name"] for t in tlist],
            "tagIds": [t["id"] for t in tlist],
            "tagGroups": sorted({t["groupName"] for t in tlist}),
            "backlinkCount": prev_backlinks.get(cid),
        })

    snapshot = {
        "syncedAt": utc_now().isoformat(),
        "cliAvailable": True,
        "staleWarning": None,
        "syncDurationMs": int((time.monotonic() - started) * 1000),
        "totalCards": len(enriched_cards),
        "tagGroups": tag_groups,
        "tags": tags,
        "cards": enriched_cards,
        "inbox": inbox_items,
        "whiteboards": whiteboards,
    }
    save_snapshot(snapshot)
    return snapshot


def ensure_snapshot(force_refresh: bool = False) -> Dict[str, Any]:
    if not force_refresh:
        cached = load_cached_snapshot()
        if cached and cached.get("syncedAt"):
            return cached
    return refresh_snapshot()


def matches_any_keyword(text: str, keywords: List[str]) -> bool:
    low = text.lower()
    return any(kw.lower() in low for kw in keywords if kw)


def card_matches_keywords(card: Dict[str, Any], keywords: List[str]) -> bool:
    for t in card.get("tags", []):
        if matches_any_keyword(t, keywords):
            return True
    return False


def compute_pulse(snapshot: Dict[str, Any], cfg: Dict[str, Any]) -> Dict[str, Any]:
    now = utc_now()
    gc_days = cfg["inbox_gc_days"]
    recent_days = cfg["recent_days"]
    todo_kws = cfg["todo_tag_keywords"]

    inbox_enriched: List[Dict[str, Any]] = []
    stale_inbox: List[Dict[str, Any]] = []
    for item in snapshot.get("inbox", []):
        age = days_since(item.get("addedTime"), now)
        is_stale = age is not None and age >= gc_days
        row = {
            **item,
            "ageDays": age if age is not None else 0,
            "isStale": is_stale,
        }
        inbox_enriched.append(row)
        if is_stale:
            stale_inbox.append(row)

    cards = snapshot.get("cards", [])
    todo_cards: List[Dict[str, Any]] = []
    recent_journals: List[Dict[str, Any]] = []
    recent_notes: List[Dict[str, Any]] = []

    # Daily activity buckets for the last N days
    today_date = datetime.datetime.now().date()
    day_keys = [
        (today_date - datetime.timedelta(days=i)).isoformat()
        for i in range(recent_days - 1, -1, -1)
    ]
    created_by_day = {k: 0 for k in day_keys}
    edited_by_day = {k: 0 for k in day_keys}

    for card in cards:
        if card_matches_keywords(card, todo_kws):
            todo_cards.append({
                "id": card["id"],
                "title": card["title"],
                "objectType": card["objectType"],
                "tags": card["tags"],
                "createdTime": card.get("createdTime"),
                "lastEditedTime": card.get("lastEditedTime"),
                "editedDaysAgo": days_since(card.get("lastEditedTime"), now),
            })

        if card.get("objectType") == "journal":
            recent_journals.append({
                "id": card["id"],
                "title": card["title"],
                "objectType": "journal",
                "tags": card["tags"],
                "lastEditedTime": card.get("lastEditedTime"),
                "editedDaysAgo": days_since(card.get("lastEditedTime"), now),
            })
        else:
            ed_days = days_since(card.get("lastEditedTime"), now)
            if ed_days is not None and ed_days <= recent_days:
                recent_notes.append({
                    "id": card["id"],
                    "title": card["title"],
                    "objectType": card["objectType"],
                    "tags": card["tags"],
                    "createdTime": card.get("createdTime"),
                    "lastEditedTime": card.get("lastEditedTime"),
                    "editedDaysAgo": ed_days,
                })

        cdt = parse_iso_dt(card.get("createdTime"))
        if cdt is not None:
            ck = cdt.astimezone().date().isoformat()
            if ck in created_by_day:
                created_by_day[ck] += 1
        edt = parse_iso_dt(card.get("lastEditedTime"))
        if edt is not None:
            ek = edt.astimezone().date().isoformat()
            if ek in edited_by_day:
                edited_by_day[ek] += 1

    todo_cards.sort(key=lambda x: x.get("lastEditedTime") or "", reverse=True)
    recent_journals.sort(key=lambda x: x.get("id") or "", reverse=True)
    recent_notes.sort(key=lambda x: x.get("lastEditedTime") or "", reverse=True)

    activity_series = [
        {
            "date": d,
            "label": d[5:],
            "created": created_by_day[d],
            "edited": edited_by_day[d],
        }
        for d in day_keys
    ]

    return {
        "inboxTotal": len(inbox_enriched),
        "inboxStaleCount": len(stale_inbox),
        "inboxGcDays": gc_days,
        "inboxItems": inbox_enriched,
        "staleInboxItems": stale_inbox,
        "todoCount": len(todo_cards),
        "todoCards": todo_cards,
        "recentDays": recent_days,
        "recentActiveCount": len(recent_notes),
        "recentNotes": recent_notes[:20],
        "recentJournals": recent_journals[:7],
        "activitySeries": activity_series,
    }


def extract_title_tokens(title: str) -> List[str]:
    """Extract technical English terms & domain tokens from a card title."""
    tokens: List[str] = []
    seen = set()
    # English words / acronyms / hyphenated terms like FSDP, MoE, KV-Cache, Perfsim
    for raw in re.findall(r'[A-Za-z][A-Za-z0-9_+-]{1,24}', title):
        norm = raw.strip("_-+")
        if len(norm) < 2:
            continue
        low = norm.lower()
        if low in ENGLISH_STOPWORDS:
            continue
        if len(norm) == 2 and not norm.isupper():
            continue
        if norm.isdigit():
            continue
        if low not in seen:
            seen.add(low)
            tokens.append(norm)
    return tokens


def compute_topic_clusters(
    cards: List[Dict[str, Any]],
    whiteboards: List[Dict[str, Any]],
    threshold: int,
) -> List[Dict[str, Any]]:
    wb_names = [(wb.get("name") or "").lower() for wb in whiteboards]
    token_cards: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    token_casing: Dict[str, Counter] = defaultdict(Counter)

    for c in cards:
        if c.get("objectType") == "journal":
            continue
        title = c.get("title") or ""
        for tok in extract_title_tokens(title):
            low = tok.lower()
            token_cards[low].append(c)
            token_casing[low][tok] += 1

    raw_clusters: List[Dict[str, Any]] = []
    for low, clist in token_cards.items():
        if len(clist) < threshold:
            continue
        label = token_casing[low].most_common(1)[0][0]
        has_wb = any(low in wn for wn in wb_names)
        raw_clusters.append({
            "topic": label,
            "count": len(clist),
            "hasWhiteboard": has_wb,
            "cardIds": {c["id"] for c in clist},
            "cards": [
                {
                    "id": c["id"],
                    "title": c["title"],
                    "objectType": c["objectType"],
                    "tags": c["tags"],
                    "lastEditedTime": c.get("lastEditedTime"),
                }
                for c in sorted(clist, key=lambda x: x.get("lastEditedTime") or "", reverse=True)[:12]
            ],
        })

    raw_clusters.sort(key=lambda x: (x["hasWhiteboard"], -x["count"], x["topic"].lower()))

    # Suppress near-duplicate clusters (>80% overlap with a larger cluster)
    deduped: List[Dict[str, Any]] = []
    for item in raw_clusters:
        overlap = False
        for kept in deduped:
            inter = len(item["cardIds"] & kept["cardIds"])
            if inter / max(1, len(item["cardIds"])) >= 0.8:
                overlap = True
                break
        if not overlap:
            deduped.append(item)
        if len(deduped) >= 12:
            break

    for item in deduped:
        item.pop("cardIds", None)
    return deduped


def compute_audit(snapshot: Dict[str, Any], cfg: Dict[str, Any]) -> Dict[str, Any]:
    now = utc_now()
    archive_kws = cfg["exclude_archive_groups"]
    public_kws = cfg["public_tag_keywords"]
    threshold = cfg["whiteboard_cluster_threshold"]

    cards = snapshot.get("cards", [])
    tags = snapshot.get("tags", [])
    tag_groups = snapshot.get("tagGroups", [])
    whiteboards = snapshot.get("whiteboards", [])

    # Card type breakdown
    type_counts = Counter(c.get("objectType", "note") for c in cards)

    # Group distribution
    group_map: Dict[str, Dict[str, Any]] = {}
    for g in tag_groups:
        gname = g["name"]
        group_map[g["id"]] = {
            "id": g["id"],
            "name": gname,
            "isArchive": matches_any_keyword(gname, archive_kws),
            "tags": [],
            "totalCards": 0,
        }

    for t in tags:
        gid = t.get("groupId") or "_ungrouped"
        if gid not in group_map:
            group_map[gid] = {
                "id": gid,
                "name": t.get("groupName") or "未分组",
                "isArchive": matches_any_keyword(t.get("groupName") or "", archive_kws),
                "tags": [],
                "totalCards": 0,
            }
        t_entry = {
            "id": t["id"],
            "name": t["name"],
            "cardCount": t["cardCount"],
            "isSubtag": t.get("isSubtag", False),
            "isPublic": matches_any_keyword(t["name"], public_kws),
        }
        group_map[gid]["tags"].append(t_entry)
        group_map[gid]["totalCards"] += t["cardCount"]

    groups_list = list(group_map.values())

    # Untagged non-journal notes
    untagged_notes: List[Dict[str, Any]] = []
    orphan_known: List[Dict[str, Any]] = []
    scanned_backlink_total = 0

    for c in cards:
        if c.get("objectType") == "note" and not c.get("tags"):
            untagged_notes.append({
                "id": c["id"],
                "title": c["title"],
                "objectType": "note",
                "createdTime": c.get("createdTime"),
                "lastEditedTime": c.get("lastEditedTime"),
                "editedDaysAgo": days_since(c.get("lastEditedTime"), now),
            })
        if c.get("backlinkCount") is not None:
            scanned_backlink_total += 1
            if c.get("backlinkCount") == 0 and c.get("objectType") != "journal":
                orphan_known.append({
                    "id": c["id"],
                    "title": c["title"],
                    "objectType": c["objectType"],
                    "tags": c.get("tags", []),
                    "lastEditedTime": c.get("lastEditedTime"),
                    "editedDaysAgo": days_since(c.get("lastEditedTime"), now),
                })

    untagged_notes.sort(key=lambda x: x.get("lastEditedTime") or "", reverse=True)
    orphan_known.sort(key=lambda x: x.get("lastEditedTime") or "", reverse=True)

    clusters = compute_topic_clusters(cards, whiteboards, threshold)

    return {
        "totalCards": len(cards),
        "cardTypeCounts": dict(type_counts),
        "whiteboardCount": len(whiteboards),
        "whiteboards": whiteboards,
        "tagGroups": groups_list,
        "untaggedCount": len(untagged_notes),
        "untaggedNotes": untagged_notes[:40],
        "clusterThreshold": threshold,
        "topicClusters": clusters,
        "scannedBacklinkCount": scanned_backlink_total,
        "knownOrphanCount": len(orphan_known),
        "knownOrphans": orphan_known[:30],
    }


def scan_backlink_orphans(
    snapshot: Dict[str, Any],
    tag_filter: Optional[str] = None,
    limit: int = 12,
    only_unscanned: bool = True,
) -> Dict[str, Any]:
    """On-demand parallel backlink scan for a bounded batch of cards."""
    limit = max(1, min(30, int(limit)))
    cards = snapshot.get("cards", [])

    candidates: List[Dict[str, Any]] = []
    for c in cards:
        if c.get("objectType") == "journal":
            continue
        if tag_filter:
            if not any(tag_filter.lower() in t.lower() for t in c.get("tags", [])):
                continue
        if only_unscanned and c.get("backlinkCount") is not None:
            continue
        candidates.append(c)

    if not candidates and only_unscanned:
        # Re-scan most recently edited matching cards if all were already scanned
        for c in cards:
            if c.get("objectType") == "journal":
                continue
            if tag_filter and not any(tag_filter.lower() in t.lower() for t in c.get("tags", [])):
                continue
            candidates.append(c)

    candidates.sort(key=lambda x: x.get("lastEditedTime") or "", reverse=True)
    batch = candidates[:limit]

    def check_one(card: Dict[str, Any]) -> Tuple[str, Optional[int]]:
        rtype = READ_TYPE_MAP.get(card.get("objectType", "note"), "card")
        ok, data, _ = run_heptabase(["object", "backlinks", rtype, card["id"]], timeout=12)
        if not ok or not isinstance(data, dict):
            return card["id"], None
        links = parse_backlinks(str(data.get("content", "")))
        return card["id"], len(links)

    scanned_results: List[Dict[str, Any]] = []
    counts_by_id: Dict[str, int] = {}

    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        futs = [pool.submit(check_one, c) for c in batch]
        for fut in concurrent.futures.as_completed(futs):
            cid, count = fut.result()
            if count is not None:
                counts_by_id[cid] = count

    # Persist backlink counts into cached snapshot
    for c in cards:
        if c["id"] in counts_by_id:
            c["backlinkCount"] = counts_by_id[c["id"]]
            scanned_results.append({
                "id": c["id"],
                "title": c["title"],
                "objectType": c["objectType"],
                "tags": c.get("tags", []),
                "backlinkCount": counts_by_id[c["id"]],
                "lastEditedTime": c.get("lastEditedTime"),
            })

    if counts_by_id:
        save_snapshot(snapshot)

    scanned_results.sort(key=lambda x: (x["backlinkCount"], -(days_since(x.get("lastEditedTime")) or 0)))
    orphans = [r for r in scanned_results if r["backlinkCount"] == 0]
    return {
        "scannedCount": len(scanned_results),
        "orphanFoundCount": len(orphans),
        "tagFilter": tag_filter or "",
        "orphans": orphans,
        "results": scanned_results,
    }


def assign_recall_bucket(
    tags: List[str],
    object_type: str,
    buckets: List[Dict[str, Any]],
) -> Tuple[str, str]:
    if object_type == "journal":
        return "journal", "📅 Journal 日志"
    for b in buckets:
        kws = b.get("tag_keywords") or []
        for t in tags:
            if matches_any_keyword(t, kws):
                return b["id"], b["label"]
    if object_type == "pdf":
        for b in buckets:
            if b["id"] == "paper":
                return b["id"], b["label"]
    return "other", "🗂 其他卡片"


def recall_context(
    query: str,
    mode: str = "hybrid",
    limit: int = 20,
    snapshot: Optional[Dict[str, Any]] = None,
    cfg: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Search Heptabase via keyword / semantic / hybrid and bucket by user PKM tags."""
    query = (query or "").strip()
    if not query:
        return {"query": "", "mode": mode, "totalMatches": 0, "buckets": [], "cliError": None}

    cfg = cfg or load_config()
    snap = snapshot or ensure_snapshot(force_refresh=False)
    cards_by_id = {c["id"]: c for c in snap.get("cards", [])}
    limit = max(1, min(30, int(limit)))

    raw_hits: List[Dict[str, Any]] = []
    errors: List[str] = []

    def do_kw() -> Tuple[bool, Any, str]:
        return run_heptabase(["search", "keyword", query, "--limit", str(min(20, limit))], timeout=18)

    def do_sem() -> Tuple[bool, Any, str]:
        return run_heptabase(["search", "semantic", query], timeout=22)

    if mode == "keyword":
        ok, data, err = do_kw()
        if ok and isinstance(data, dict):
            for r in parse_search_results(str(data.get("content", ""))):
                r["matchSource"] = "keyword"
                raw_hits.append(r)
        elif err:
            errors.append(err)
    elif mode == "semantic":
        ok, data, err = do_sem()
        if ok and isinstance(data, dict):
            for r in parse_search_results(str(data.get("content", ""))):
                r["matchSource"] = "semantic"
                raw_hits.append(r)
        elif err:
            errors.append(err)
    else:
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            f_kw = pool.submit(do_kw)
            f_sem = pool.submit(do_sem)
            ok_kw, data_kw, err_kw = f_kw.result()
            ok_sem, data_sem, err_sem = f_sem.result()

        if ok_kw and isinstance(data_kw, dict):
            for r in parse_search_results(str(data_kw.get("content", ""))):
                r["matchSource"] = "keyword"
                raw_hits.append(r)
        elif err_kw:
            errors.append(err_kw)

        if ok_sem and isinstance(data_sem, dict):
            for r in parse_search_results(str(data_sem.get("content", ""))):
                r["matchSource"] = "semantic"
                raw_hits.append(r)
        elif err_sem:
            errors.append(err_sem)

    # Fallback: local title/tag substring search on cached snapshot if CLI unavailable
    used_cache_fallback = False
    if not raw_hits and errors and snap.get("cards"):
        used_cache_fallback = True
        ql = query.lower()
        for c in snap["cards"]:
            if ql in (c.get("title") or "").lower() or any(ql in t.lower() for t in c.get("tags", [])):
                raw_hits.append({
                    "id": c["id"],
                    "objectType": c["objectType"],
                    "title": c["title"],
                    "snippets": [],
                    "matchSource": "cache",
                })

    # Deduplicate by card ID while merging match sources & snippets
    merged: Dict[str, Dict[str, Any]] = {}
    order: List[str] = []
    for hit in raw_hits:
        hid = hit["id"]
        if hid not in merged:
            cached_card = cards_by_id.get(hid) or {}
            tags = cached_card.get("tags") or []
            obj_type = cached_card.get("objectType") or hit.get("objectType", "note")
            merged[hid] = {
                "id": hid,
                "title": cached_card.get("title") or hit["title"],
                "objectType": obj_type,
                "tags": tags,
                "createdTime": cached_card.get("createdTime"),
                "lastEditedTime": cached_card.get("lastEditedTime"),
                "backlinkCount": cached_card.get("backlinkCount"),
                "matchSources": [hit.get("matchSource", "keyword")],
                "snippets": list(hit.get("snippets") or []),
            }
            order.append(hid)
        else:
            src = hit.get("matchSource", "keyword")
            if src not in merged[hid]["matchSources"]:
                merged[hid]["matchSources"].append(src)
            for sn in hit.get("snippets") or []:
                if sn not in merged[hid]["snippets"] and len(merged[hid]["snippets"]) < 6:
                    merged[hid]["snippets"].append(sn)

    # Bucket results according to configured recall_buckets
    bucket_defs = cfg["recall_buckets"]
    bucket_order = [b["id"] for b in bucket_defs] + ["other", "journal"]
    bucket_labels = {b["id"]: b["label"] for b in bucket_defs}
    bucket_labels["other"] = "🗂 其他卡片"
    bucket_labels["journal"] = "📅 Journal 日志"

    grouped: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for hid in order[:limit]:
        item = merged[hid]
        bid, _ = assign_recall_bucket(item["tags"], item["objectType"], bucket_defs)
        item["bucketId"] = bid
        grouped[bid].append(item)

    buckets_out = []
    for bid in bucket_order:
        items = grouped.get(bid)
        if items:
            buckets_out.append({
                "id": bid,
                "label": bucket_labels[bid],
                "count": len(items),
                "items": items,
            })

    return {
        "query": query,
        "mode": mode,
        "totalMatches": sum(b["count"] for b in buckets_out),
        "usedCacheFallback": used_cache_fallback,
        "cliError": "; ".join(errors) if (errors and not raw_hits) else None,
        "buckets": buckets_out,
    }


def get_card_detail(
    card_id: str,
    object_type: Optional[str] = None,
    line_limit: int = 160,
    snapshot: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """On-demand read of card body, highlights, and backlinks."""
    snap = snapshot or load_cached_snapshot() or {}
    cached_card = next((c for c in snap.get("cards", []) if c["id"] == card_id), None)
    eff_type = object_type or (cached_card.get("objectType") if cached_card else "note") or "note"
    read_type = READ_TYPE_MAP.get(eff_type, "card")

    def do_read() -> Tuple[bool, Any, str]:
        return run_heptabase(
            ["object", "read", read_type, card_id, "--offset", "0", "--limit", str(line_limit)],
            timeout=15,
        )

    def do_backlinks() -> Tuple[bool, Any, str]:
        return run_heptabase(["object", "backlinks", read_type, card_id], timeout=15)

    def do_highlights() -> Tuple[bool, Any, str]:
        if eff_type in ("note", "pdf", "card", "pdfCard"):
            return run_heptabase(["card", "highlights", card_id], timeout=15)
        return True, {"content": ""}, ""

    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        f_read = pool.submit(do_read)
        f_bl = pool.submit(do_backlinks)
        f_hl = pool.submit(do_highlights)
        ok_r, data_r, err_r = f_read.result()
        ok_bl, data_bl, _ = f_bl.result()
        ok_hl, data_hl, _ = f_hl.result()

    parsed_body = parse_object_read(str(data_r.get("content", ""))) if (ok_r and isinstance(data_r, dict)) else {
        "body": "",
        "lineCount": 0,
        "tagsFromHeader": [],
    }
    backlinks = parse_backlinks(str(data_bl.get("content", ""))) if (ok_bl and isinstance(data_bl, dict)) else []

    hl_raw = str(data_hl.get("content", "")).strip() if (ok_hl and isinstance(data_hl, dict)) else ""
    if "No highlights are available" in hl_raw:
        hl_raw = ""

    # Update cached backlink count if card exists in snapshot
    if cached_card is not None and ok_bl:
        cached_card["backlinkCount"] = len(backlinks)
        try:
            save_snapshot(snap)
        except Exception:
            pass

    title = (cached_card.get("title") if cached_card else "") or card_id
    tags = (cached_card.get("tags") if cached_card else None) or parsed_body.get("tagsFromHeader") or []

    return {
        "id": card_id,
        "objectType": eff_type,
        "title": title,
        "tags": tags,
        "createdTime": cached_card.get("createdTime") if cached_card else None,
        "lastEditedTime": cached_card.get("lastEditedTime") if cached_card else None,
        "body": parsed_body["body"],
        "lineCount": parsed_body["lineCount"],
        "highlights": hl_raw,
        "backlinks": backlinks,
        "backlinkCount": len(backlinks),
        "mention": f'<hepta-mention type="card" id="{card_id}">{title}</hepta-mention>',
        "cliError": err_r if not ok_r else None,
    }


def run_saved_view(
    view_id_or_name: str,
    snapshot: Optional[Dict[str, Any]] = None,
    cfg: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    cfg = cfg or load_config()
    snap = snapshot or ensure_snapshot(force_refresh=False)
    now = utc_now()

    views = cfg.get("saved_views") or []
    target = None
    needle = (view_id_or_name or "").strip().lower()
    for v in views:
        if v.get("id", "").lower() == needle or v.get("name", "").lower() == needle:
            target = v
            break
    if target is None and views and not needle:
        target = views[0]
    if target is None:
        raise ValueError(f"未找到 Saved View: {view_id_or_name}")

    source = target.get("source", "cards")
    limit = max(1, min(100, int(target.get("limit", 40))))
    q = (target.get("query") or "").strip().lower()
    tag_kws = target.get("tag_keywords") or []
    exclude_tag_kws = target.get("exclude_tag_keywords") or []

    matched: List[Dict[str, Any]] = []
    if source == "inbox":
        min_age = target.get("min_age_days")
        for item in snap.get("inbox", []):
            age = days_since(item.get("addedTime"), now) or 0
            if min_age is not None and age < int(min_age):
                continue
            if q and q not in (item.get("title") or "").lower():
                continue
            if tag_kws and not any(matches_any_keyword(t, tag_kws) for t in item.get("tags", [])):
                continue
            matched.append({
                "id": item.get("cardId") or item.get("inboxItemId"),
                "inboxItemId": item.get("inboxItemId"),
                "title": item.get("title") or "(无标题)",
                "objectType": item.get("objectType", "note"),
                "tags": item.get("tags", []),
                "addedTime": item.get("addedTime"),
                "ageDays": age,
                "source": item.get("source", ""),
            })
        matched.sort(key=lambda x: -x.get("ageDays", 0))
    else:
        card_types = set(target.get("card_types") or [])
        untagged_only = bool(target.get("untagged_only", False))
        max_edited = target.get("max_edited_days")
        min_unedited = target.get("min_unedited_days")

        for c in snap.get("cards", []):
            if card_types and c.get("objectType") not in card_types:
                continue
            if untagged_only and c.get("tags"):
                continue
            if tag_kws and not card_matches_keywords(c, tag_kws):
                continue
            if exclude_tag_kws and card_matches_keywords(c, exclude_tag_kws):
                continue
            if q and q not in (c.get("title") or "").lower() and not any(q in t.lower() for t in c.get("tags", [])):
                continue
            ed_days = days_since(c.get("lastEditedTime"), now)
            if max_edited is not None and (ed_days is None or ed_days > int(max_edited)):
                continue
            if min_unedited is not None and (ed_days is None or ed_days < int(min_unedited)):
                continue
            matched.append({
                "id": c["id"],
                "title": c["title"],
                "objectType": c["objectType"],
                "tags": c.get("tags", []),
                "createdTime": c.get("createdTime"),
                "lastEditedTime": c.get("lastEditedTime"),
                "editedDaysAgo": ed_days,
                "backlinkCount": c.get("backlinkCount"),
            })

        sort_by = target.get("sort_by", "lastEditedTime")
        if sort_by == "oldest_edited":
            matched.sort(key=lambda x: x.get("lastEditedTime") or "")
        elif sort_by == "createdTime":
            matched.sort(key=lambda x: x.get("createdTime") or "", reverse=True)
        else:
            matched.sort(key=lambda x: x.get("lastEditedTime") or "", reverse=True)

    return {
        "view": target,
        "totalCount": len(matched),
        "items": matched[:limit],
    }


def build_dashboard_payload(force_refresh: bool = False) -> Dict[str, Any]:
    cfg = load_config()
    snap = ensure_snapshot(force_refresh=force_refresh)
    pulse = compute_pulse(snap, cfg)
    audit = compute_audit(snap, cfg)

    saved_views_summary = []
    for v in cfg.get("saved_views", []):
        try:
            res = run_saved_view(v["id"], snapshot=snap, cfg=cfg)
            saved_views_summary.append({
                **v,
                "count": res["totalCount"],
            })
        except Exception:
            saved_views_summary.append({**v, "count": 0})

    return {
        "syncedAt": snap.get("syncedAt"),
        "syncDurationMs": snap.get("syncDurationMs"),
        "cliAvailable": snap.get("cliAvailable", True),
        "staleWarning": snap.get("staleWarning"),
        "configPath": str(get_config_path()),
        "cachePath": str(get_cache_path()),
        "config": cfg,
        "pulse": pulse,
        "audit": audit,
        "savedViews": saved_views_summary,
    }
