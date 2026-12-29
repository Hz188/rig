#!/usr/bin/env python3
"""Zero-dependency stdio MCP App server for agy-automation.

Serves the interactive Automations Rotation UI (`ui://agy-automation/app.html`)
as a standalone full-page view from Antigravity's main left sidebar (`global`).
Reads scheduled sidecars from `~/.gemini/config/sidecars/` and reads/writes
rotation policies in `~/.gemini/config/agy-automation.json`.
"""

from __future__ import annotations

import calendar
import datetime
import json
import os
import re
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional
from zoneinfo import ZoneInfo

APP_URI = "ui://agy-automation/app.html"
SERVER_NAME = "agy-automation"
SERVER_VERSION = "0.2.0"

DEFAULT_CONFIG_PATH = Path.home() / ".gemini" / "config" / "agy-automation.json"
DEFAULT_STATE_PATH = Path.home() / ".gemini" / "config" / "agy-automation-state.json"
DEFAULT_SIDECARS_DIR = Path.home() / ".gemini" / "config" / "sidecars"
DEFAULT_CLI_PATH = Path.home() / ".local" / "bin" / "agy-automation"
DEFAULT_TIMEZONE = "Asia/Shanghai"
DEFAULT_EVERY = "weekly"
DAYS_RE = re.compile(r"^([1-9][0-9]*)d$")
MODEL_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$")

PLUGIN_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_HTML_PATH = PLUGIN_ROOT / "dist" / "app.html"

WEEKDAY_CN = {
    "0": "周日",
    "7": "周日",
    "1": "周一",
    "2": "周二",
    "3": "周三",
    "4": "周四",
    "5": "周五",
    "6": "周六",
}


def get_config_path() -> Path:
    env_path = os.environ.get("AGY_AUTOMATION_CONFIG")
    return Path(env_path).expanduser() if env_path else DEFAULT_CONFIG_PATH


def get_state_path() -> Path:
    env_path = os.environ.get("AGY_AUTOMATION_STATE")
    return Path(env_path).expanduser() if env_path else DEFAULT_STATE_PATH


def load_run_state() -> Dict[str, Any]:
    path = get_state_path()
    if not path.exists():
        return {"tasks": {}}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {"tasks": {}}
    except Exception:
        return {"tasks": {}}


def compute_cycle_progress(
    every: str,
    today: datetime.date,
    task_state: Optional[Dict[str, Any]],
) -> Optional[Dict[str, Any]]:
    if not task_state:
        return None
    if task_state.get("conversation_archived"):
        return {
            "percent": 100,
            "archived": True,
            "label": "已归档 · 下次定时触发将自动开启新周期会话",
        }
    if task_state.get("last_action") == "archive_pending":
        return {
            "percent": 100,
            "archived": False,
            "label": "等待本轮对话结束后自动归档…",
        }
    if task_state.get("last_action") == "archive_timeout":
        return {
            "percent": 100,
            "archived": False,
            "label": "等待空闲超时未归档 · 下次运行将自动重试",
        }
    create_raw = task_state.get("create_date")
    if not create_raw:
        return None
    try:
        create_date = datetime.date.fromisoformat(str(create_raw))
    except Exception:
        return None

    age_days = max(0, (today - create_date).days)
    norm = every.strip().lower()
    if norm == "off":
        return {
            "percent": None,
            "archived": False,
            "label": f"已暂停自动归档 · 当前会话已复用 {age_days + 1} 天",
        }
    if norm == "weekly":
        create_iso = create_date.isocalendar()[:2]
        today_iso = today.isocalendar()[:2]
        if create_iso != today_iso:
            return {"percent": 100, "archived": False, "label": "已跨周 · 下次运行将自动归档"}
        cur = today.isoweekday()
        rem = 7 - cur
        pct = int(round(cur / 7 * 100))
        tail = "今天跑完后归档" if rem == 0 else f"距周日归档剩 {rem} 天"
        return {"percent": pct, "archived": False, "label": f"本周第 {cur}/7 天 · {tail}"}
    if norm == "monthly":
        if (create_date.year, create_date.month) != (today.year, today.month):
            return {"percent": 100, "archived": False, "label": "已跨月 · 下次运行将自动归档"}
        total = calendar.monthrange(today.year, today.month)[1]
        cur = today.day
        rem = total - cur
        pct = int(round(cur / total * 100))
        tail = "月末跑完后归档" if rem == 0 else f"距月末剩 {rem} 天"
        return {"percent": pct, "archived": False, "label": f"本月第 {cur}/{total} 天 · {tail}"}
    m = DAYS_RE.match(norm)
    if m:
        n_days = int(m.group(1))
        cur = min(n_days, age_days + 1)
        rem = max(0, n_days - 1 - age_days)
        pct = min(100, int(round(cur / n_days * 100)))
        tail = "本次跑完后归档" if rem == 0 else f"距归档剩 {rem} 天"
        return {"percent": pct, "archived": False, "label": f"第 {cur}/{n_days} 天 · {tail}"}
    return None


def extract_prompt_text(s_args: List[Any]) -> str:
    if "--" in s_args:
        idx = s_args.index("--")
        if idx + 1 < len(s_args):
            return str(s_args[idx + 1])
    return ""


def supports_model_flag(s_args: List[Any]) -> bool:
    return "agentapi" in s_args and "new-conversation" in s_args


def extract_model_from_args(s_args: List[Any]) -> str:
    if not s_args:
        return ""
    try:
        start = s_args.index("new-conversation") + 1
    except ValueError:
        start = 0
    end = s_args.index("--") if "--" in s_args else len(s_args)
    i = start
    while i < end:
        tok = str(s_args[i])
        if tok.startswith("--model="):
            return tok.split("=", 1)[1].strip()
        if tok == "--model" and i + 1 < end:
            return str(s_args[i + 1]).strip()
        i += 1
    return ""


MODEL_SHORT_LABELS = {
    "gemini-4-neon-low": "Neon Low",
    "gemini-4-neon-medium": "Neon Med",
    "gemini-4-neon-high": "Neon High",
    "gemini-4-neon-xhigh": "Neon XHigh",
    "gemini-4-carbon-low": "Carbon Low",
    "gemini-4-carbon-medium": "Carbon Med",
    "gemini-4-carbon-high": "Carbon High",
    "gemini-helium-low": "Helium Low",
    "gemini-helium-medium": "Helium Med",
    "gemini-helium-high": "Helium High",
    "gemini-helium-xhigh": "Helium XHigh",
    "gemini-4-hydrogen-low": "Hydrogen Low",
    "gemini-4-hydrogen-medium": "Hydrogen Med",
    "gemini-4-hydrogen-high": "Hydrogen High",
    "gemini-4-hydrogen-xhigh": "Hydrogen XHigh",
    "gemini-pro-orchestrator-neon": "Orch (Neon)",
    "gemini-pro-orchestrator": "Orch (Carbon)",
    "claude-opus-5-5-low": "Opus 5.5 Low",
    "claude-opus-5-5-medium": "Opus 5.5 Med",
    "claude-opus-5-5-high": "Opus 5.5 High",
    "claude-sonnet-5-5-low": "Sonnet 5.5 Low",
    "claude-sonnet-5-5-medium": "Sonnet 5.5 Med",
    "claude-sonnet-5-5-high": "Sonnet 5.5 High",
    "flash": "Flash",
    "flash_lite": "Flash Lite",
    "pro": "Pro",
}


def format_model_short(model: str) -> str:
    m = (model or "").strip()
    if not m:
        return "Default"
    if m in MODEL_SHORT_LABELS:
        return MODEL_SHORT_LABELS[m]
    if m.startswith("gemini-4-"):
        return m[len("gemini-4-"):]
    if m.startswith("gemini-"):
        return m[len("gemini-"):]
    return m


def normalize_model_value(model: str) -> str:
    val = (model or "").strip()
    if not val or val.lower() == "default":
        return ""
    if not MODEL_ID_RE.match(val):
        raise ValueError(f"无效模型 ID {model!r}：仅允许字母、数字、点、下划线与短横线。")
    return val


def apply_model_to_args(s_args: List[Any], model: str) -> List[Any]:
    if not supports_model_flag(s_args):
        raise ValueError("该任务不是标准 agentapi new-conversation 调度，不支持直接修改 --model。")
    norm = normalize_model_value(model)
    nc_idx = s_args.index("new-conversation")
    sep_idx = s_args.index("--") if "--" in s_args else len(s_args)

    prefix = list(s_args[: nc_idx + 1])
    middle: List[Any] = []
    i = nc_idx + 1
    while i < sep_idx:
        tok = str(s_args[i])
        if tok.startswith("--model="):
            i += 1
            continue
        if tok == "--model" and i + 1 < sep_idx:
            i += 2
            continue
        middle.append(s_args[i])
        i += 1
    suffix = list(s_args[sep_idx:])

    if norm:
        middle.append(f"--model={norm}")
    return prefix + middle + suffix


def update_sidecar_model(task_id: str, model: str) -> str:
    if not task_id or "/" in task_id or "\\" in task_id or task_id in (".", ".."):
        raise ValueError(f"无效任务 ID: {task_id!r}")
    sidecar_file = get_sidecars_dir() / task_id / "sidecar.json"
    if not sidecar_file.is_file():
        raise ValueError(f"未找到任务 {task_id!r} 的 sidecar.json。")
    raw = json.loads(sidecar_file.read_text(encoding="utf-8"))
    if not isinstance(raw, dict):
        raise ValueError("sidecar.json 格式无效。")
    s_args = raw.get("args")
    if not isinstance(s_args, list):
        raise ValueError("sidecar.json 缺少有效的 args 数组。")
    norm = normalize_model_value(model)
    raw["args"] = apply_model_to_args(s_args, norm)
    tmp = sidecar_file.with_suffix(".json.tmp")
    with tmp.open("w", encoding="utf-8") as f:
        json.dump(raw, f, ensure_ascii=False, indent=2)
        f.write("\n")
    tmp.replace(sidecar_file)
    return norm


def get_sidecars_dir() -> Path:
    env_path = os.environ.get("AGY_SIDECARS_DIR")
    return Path(env_path).expanduser() if env_path else DEFAULT_SIDECARS_DIR


def get_html_path() -> Path:
    env_path = os.environ.get("AGY_AUTOMATION_APP_HTML")
    return Path(env_path).expanduser() if env_path else DEFAULT_HTML_PATH


def validate_every(spec: str) -> str:
    norm = spec.strip().lower()
    if norm in ("weekly", "monthly", "off", "never"):
        return "off" if norm == "never" else norm
    if DAYS_RE.match(norm):
        return norm
    raise ValueError(
        f"无效周期 {spec!r}，支持 weekly / monthly / off / <N>d（例如 10d）。"
    )


def load_config() -> Dict[str, Any]:
    path = get_config_path()
    if not path.exists():
        return {
            "timezone": DEFAULT_TIMEZONE,
            "default_every": DEFAULT_EVERY,
            "tasks": {},
        }
    with path.open("r", encoding="utf-8") as f:
        data = json.load(f)
    if not isinstance(data, dict):
        return {
            "timezone": DEFAULT_TIMEZONE,
            "default_every": DEFAULT_EVERY,
            "tasks": {},
        }
    data.setdefault("timezone", DEFAULT_TIMEZONE)
    data.setdefault("default_every", DEFAULT_EVERY)
    data.setdefault("tasks", {})
    return data


def save_config(data: Dict[str, Any]) -> None:
    path = get_config_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    with tmp.open("w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write("\n")
    tmp.replace(path)


def format_period_title(
    title_prefix: str,
    every: str,
    create_date: datetime.date,
) -> str:
    if not title_prefix.strip():
        return ""
    norm = validate_every(every)
    if norm == "weekly":
        iso = create_date.isocalendar()
        week_start = create_date - datetime.timedelta(days=create_date.isoweekday() - 1)
        week_end = week_start + datetime.timedelta(days=6)
        return f"{title_prefix} · {week_start.isoformat()}~{week_end.strftime('%m-%d')} (W{iso[1]:02d})"
    if norm == "monthly":
        return f"{title_prefix} · {create_date.year}-{create_date.month:02d}"
    m = DAYS_RE.match(norm)
    if m:
        n_days = int(m.group(1))
        if n_days == 1:
            return f"{title_prefix} · {create_date.isoformat()} (1d)"
        end_date = create_date + datetime.timedelta(days=n_days - 1)
        return f"{title_prefix} · {create_date.isoformat()}~{end_date.strftime('%m-%d')} ({norm})"
    return f"{title_prefix} · {create_date.isoformat()}"


def format_cron_human(schedule: str, include_tz: bool = True) -> str:
    if not schedule or schedule == "-":
        return "-"
    parts = schedule.strip().split()
    tz_label = ""
    if parts and (parts[0].startswith("CRON_TZ=") or parts[0].startswith("TZ=")):
        tz_label = parts[0].split("=", 1)[1]
        parts = parts[1:]
    if len(parts) != 5:
        return schedule
    minute, hour, dom, month, dow = parts
    if minute.isdigit() and hour.isdigit():
        hhmm = f"{int(hour):02d}:{int(minute):02d}"
        if dom == "*" and month == "*" and dow == "*":
            desc = f"每天 {hhmm}"
        elif dom == "*" and month == "*" and dow == "1-5":
            desc = f"工作日 {hhmm}"
        elif dom == "*" and month == "*" and dow in WEEKDAY_CN:
            desc = f"每{WEEKDAY_CN[dow]} {hhmm}"
        else:
            desc = " ".join(parts)
    else:
        desc = " ".join(parts)
    return f"{desc} ({tz_label})" if (include_tz and tz_label) else desc


def build_state() -> Dict[str, Any]:
    cfg = load_config()
    run_state_all = load_run_state().get("tasks", {})
    cfg_path = get_config_path()
    sidecars_dir = get_sidecars_dir()
    rot_tasks: Dict[str, Any] = cfg.get("tasks", {})
    global_tz = cfg.get("timezone", DEFAULT_TIMEZONE)
    default_every = cfg.get("default_every", DEFAULT_EVERY)

    try:
        today = datetime.datetime.now(ZoneInfo(global_tz)).date()
    except Exception:
        today = datetime.date.today()

    sidecar_map: Dict[str, Dict[str, Any]] = {}
    if sidecars_dir.exists():
        for sc_file in sorted(sidecars_dir.glob("*/sidecar.json")):
            sid = sc_file.parent.name
            try:
                raw = json.loads(sc_file.read_text(encoding="utf-8"))
            except Exception as exc:
                sidecar_map[sid] = {
                    "id": sid,
                    "display_name": sid,
                    "description": f"JSON 解析错误: {exc}",
                    "schedule": "-",
                    "schedule_human": "-",
                    "schedule_short": "-",
                    "reuse_conversation": False,
                    "model": "",
                    "model_short": "flash(默认)",
                    "can_edit_model": False,
                    "has_sidecar": True,
                    "has_cli_grant": False,
                    "sidecar_path": str(sc_file),
                    "sidecar_uri": sc_file.as_uri(),
                    "sidecar_json": "",
                    "access_grants": [],
                    "prompt_preview": "",
                }
                continue
            if raw.get("builtin") != "schedule":
                continue
            s_args = raw.get("args") or []
            schedule = s_args[0] if s_args else "-"
            reuse = "--reuse-conversation" in s_args
            model_val = extract_model_from_args(s_args)
            can_edit_model = supports_model_flag(s_args)
            grants = [str(g) for g in ((raw.get("agent_permissions") or {}).get("access_grants") or [])]
            has_cli_grant = any("agy-automation" in g for g in grants)
            prompt_full = extract_prompt_text(s_args)
            prompt_preview = prompt_full[:650] + ("…" if len(prompt_full) > 650 else "")
            sidecar_map[sid] = {
                "id": sid,
                "display_name": raw.get("display_name") or sid,
                "description": raw.get("description") or "",
                "schedule": schedule,
                "schedule_human": format_cron_human(schedule, include_tz=True),
                "schedule_short": format_cron_human(schedule, include_tz=False),
                "reuse_conversation": reuse,
                "model": model_val,
                "model_short": format_model_short(model_val),
                "can_edit_model": can_edit_model,
                "has_sidecar": True,
                "has_cli_grant": has_cli_grant,
                "sidecar_path": str(sc_file),
                "sidecar_uri": sc_file.as_uri(),
                "sidecar_json": json.dumps(raw, ensure_ascii=False, indent=2),
                "access_grants": grants,
                "prompt_preview": prompt_preview,
            }

    all_ids = sorted(set(sidecar_map.keys()) | set(rot_tasks.keys()))
    items: List[Dict[str, Any]] = []
    for idx, tid in enumerate(all_ids):
        sc = sidecar_map.get(
            tid,
            {
                "id": tid,
                "display_name": tid,
                "description": "",
                "schedule": "-",
                "schedule_human": "未发现对应 sidecar",
                "schedule_short": "未配置",
                "reuse_conversation": False,
                "model": "",
                "model_short": "flash(默认)",
                "can_edit_model": False,
                "has_sidecar": False,
                "has_cli_grant": False,
                "sidecar_path": "",
                "sidecar_uri": "",
                "sidecar_json": "",
                "access_grants": [],
                "prompt_preview": "",
            },
        )
        rot = rot_tasks.get(tid)
        configured = isinstance(rot, dict)
        every = rot.get("every", default_every) if configured else default_every
        title_prefix = rot.get("title_prefix", "") if configured else ""
        run_interval_days = int(rot.get("run_interval_days", 1)) if configured else 1
        task_tz = rot.get("timezone", global_tz) if configured else global_tz

        try:
            task_today = datetime.datetime.now(ZoneInfo(task_tz)).date()
        except Exception:
            task_today = today

        try:
            preview = format_period_title(title_prefix, every, task_today) if (configured and title_prefix) else ""
        except Exception:
            preview = ""

        t_state = run_state_all.get(tid) if isinstance(run_state_all.get(tid), dict) else None
        progress = compute_cycle_progress(every, task_today, t_state)

        items.append(
            {
                "index": idx,
                **sc,
                "configured": configured,
                "every": every if configured else "unconfigured",
                "effective_every": every,
                "title_prefix": title_prefix,
                "run_interval_days": run_interval_days,
                "timezone": task_tz,
                "title_preview": preview,
                "state": t_state,
                "progress": progress,
            }
        )

    return {
        "config_path": str(cfg_path),
        "state_path": str(get_state_path()),
        "cli_path": str(DEFAULT_CLI_PATH),
        "sidecars_dir": str(sidecars_dir),
        "timezone": global_tz,
        "default_every": default_every,
        "today": today.isoformat(),
        "summary": {
            "total": len(items),
            "reuse_count": sum(1 for it in items if it["reuse_conversation"]),
            "configured_count": sum(1 for it in items if it["configured"]),
            "active_rotation_count": sum(
                1 for it in items if it["configured"] and it["every"] != "off"
            ),
        },
        "automations": items,
    }


def tool_open_automations(_args: Dict[str, Any]) -> Dict[str, Any]:
    state = build_state()
    lines = [
        f"共发现 {state['summary']['total']} 个定时自动化（{state['summary']['active_rotation_count']} 个已开启会话自动轮换）："
    ]
    for it in state["automations"]:
        lines.append(
            f"- [{it['index']}] {it['display_name']} (`{it['id']}`): {it['schedule_human']} | 轮换={it['every']}"
        )
    return {
        "content": [{"type": "text", "text": "\n".join(lines)}],
        "structuredContent": state,
    }


def tool_app_set_rotation(args: Dict[str, Any]) -> Dict[str, Any]:
    task = str(args.get("task") or "").strip()
    if not task:
        raise ValueError("缺少 task 参数。")
    every = validate_every(str(args.get("every") or ""))
    cfg = load_config()
    tasks = cfg.setdefault("tasks", {})
    entry = dict(tasks.get(task, {})) if isinstance(tasks.get(task), dict) else {}
    entry["every"] = every

    if "title_prefix" in args and args["title_prefix"] is not None:
        prefix = str(args["title_prefix"]).strip()
        if prefix:
            entry["title_prefix"] = prefix
        else:
            entry.pop("title_prefix", None)

    if "run_interval_days" in args and args["run_interval_days"] is not None:
        step = int(args["run_interval_days"])
        if step < 1:
            raise ValueError("run_interval_days 必须 >= 1。")
        if step == 1:
            entry.pop("run_interval_days", None)
        else:
            entry["run_interval_days"] = step

    if "timezone" in args and args["timezone"] is not None:
        tz = str(args["timezone"]).strip()
        if tz and tz != cfg.get("timezone"):
            ZoneInfo(tz)
            entry["timezone"] = tz
        else:
            entry.pop("timezone", None)

    tasks[task] = entry
    save_config(cfg)
    model_note = ""
    if "model" in args and args["model"] is not None:
        saved_model = update_sidecar_model(task, str(args["model"]))
        model_note = f"，模型已更新为 {saved_model or '默认 (flash)'}"
    state = build_state()
    return {
        "content": [{"type": "text", "text": f"已更新 {task} 轮换策略为 {every}{model_note}。"}],
        "structuredContent": state,
    }


def tool_app_set_model(args: Dict[str, Any]) -> Dict[str, Any]:
    task = str(args.get("task") or "").strip()
    if not task:
        raise ValueError("缺少 task 参数。")
    saved_model = update_sidecar_model(task, str(args.get("model") or ""))
    state = build_state()
    return {
        "content": [{"type": "text", "text": f"已更新 {task} 执行模型为 {saved_model or '默认 (flash)'}。"}],
        "structuredContent": state,
    }


def tool_app_remove_rotation(args: Dict[str, Any]) -> Dict[str, Any]:
    task = str(args.get("task") or "").strip()
    if not task:
        raise ValueError("缺少 task 参数。")
    cfg = load_config()
    tasks = cfg.get("tasks", {})
    tasks.pop(task, None)
    save_config(cfg)
    state = build_state()
    return {
        "content": [{"type": "text", "text": f"已移除 {task} 的自定义轮换策略。"}],
        "structuredContent": state,
    }


def tool_app_set_defaults(args: Dict[str, Any]) -> Dict[str, Any]:
    cfg = load_config()
    if "timezone" in args and args["timezone"]:
        tz = str(args["timezone"]).strip()
        ZoneInfo(tz)
        cfg["timezone"] = tz
    if "default_every" in args and args["default_every"]:
        cfg["default_every"] = validate_every(str(args["default_every"]))
    save_config(cfg)
    state = build_state()
    return {
        "content": [{"type": "text", "text": "已更新默认全局配置。"}],
        "structuredContent": state,
    }


TOOLS_SPEC: List[Dict[str, Any]] = [
    {
        "name": "open_automations",
        "title": "Automations 轮换",
        "description": "打开 Automations 会话轮换控制台，可视化查看所有定时任务并一键修改归档周期与周期标题前缀。",
        "inputSchema": {
            "type": "object",
            "properties": {},
            "additionalProperties": False,
        },
        "_meta": {
            "ui": {"resourceUri": APP_URI},
            "com.google.antigravity/ui": {
                "entrypoints": [
                    {"type": "global", "title": "Automations 轮换"},
                ]
            },
        },
    },
    {
        "name": "app_list_automations",
        "title": "Refresh Automations",
        "description": "Reload automation list and rotation policies from disk.",
        "inputSchema": {
            "type": "object",
            "properties": {},
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "app_set_rotation",
        "title": "Save Rotation Policy",
        "description": "Update a task's conversation rotation cadence, title prefix, and run interval.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "task": {"type": "string"},
                "every": {"type": "string"},
                "title_prefix": {"type": "string"},
                "run_interval_days": {"type": "integer", "minimum": 1},
                "timezone": {"type": "string"},
                "model": {"type": "string"},
            },
            "required": ["task", "every"],
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "app_set_model",
        "title": "Save Automation Model",
        "description": "Update a scheduled sidecar's --model flag in sidecar.json.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "task": {"type": "string"},
                "model": {"type": "string"},
            },
            "required": ["task", "model"],
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "app_remove_rotation",
        "title": "Remove Rotation Policy",
        "description": "Remove custom rotation override for a task.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "task": {"type": "string"},
            },
            "required": ["task"],
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "app_set_defaults",
        "title": "Save Global Defaults",
        "description": "Update global timezone and default rotation cadence.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "timezone": {"type": "string"},
                "default_every": {"type": "string"},
            },
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
]

TOOL_HANDLERS = {
    "open_automations": tool_open_automations,
    "app_list_automations": tool_open_automations,
    "app_set_rotation": tool_app_set_rotation,
    "app_set_model": tool_app_set_model,
    "app_remove_rotation": tool_app_remove_rotation,
    "app_set_defaults": tool_app_set_defaults,
}


def make_result(req_id: Any, result: Dict[str, Any]) -> Dict[str, Any]:
    return {"jsonrpc": "2.0", "id": req_id, "result": result}


def make_error(req_id: Any, code: int, message: str) -> Dict[str, Any]:
    return {"jsonrpc": "2.0", "id": req_id, "error": {"code": code, "message": message}}


def handle_request(msg: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    method = msg.get("method")
    req_id = msg.get("id")
    params = msg.get("params") or {}

    # Notifications have no id and must not receive a response.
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
                    "content": [{"type": "text", "text": f"操作失败: {exc}"}],
                },
            )

    if method == "resources/list":
        return make_result(
            req_id,
            {
                "resources": [
                    {
                        "uri": APP_URI,
                        "name": "Automations 轮换控制台",
                        "description": "Interactive UI for Antigravity scheduled automation rotation policies.",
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
            sys.stderr.write(f"[agy-automation-mcp] invalid JSON: {exc}\n")
            sys.stderr.flush()
            continue
        try:
            resp = handle_request(msg)
        except Exception as exc:
            sys.stderr.write(f"[agy-automation-mcp] unhandled error: {exc}\n")
            sys.stderr.flush()
            req_id = msg.get("id")
            resp = make_error(req_id, -32603, str(exc)) if req_id is not None else None
        if resp is not None:
            sys.stdout.write(json.dumps(resp, ensure_ascii=False) + "\n")
            sys.stdout.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
