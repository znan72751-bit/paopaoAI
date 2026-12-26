"""基于 SQLite 的会话与消息存储。

只依赖标准库，零配置即可运行；数据库文件默认落在 apps/api/data/paopao.db。
每条连接都显式开启 WAL，便于后续换成 Postgres 之外的单机多进程读取。
"""

from __future__ import annotations

import json
import sqlite3
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

SCHEMA = """
CREATE TABLE IF NOT EXISTS projects (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    brief       TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS conversations (
    id          TEXT PRIMARY KEY,
    title       TEXT NOT NULL,
    model       TEXT NOT NULL,
    project_id  TEXT REFERENCES projects(id) ON DELETE SET NULL,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id TEXT NOT NULL
                    REFERENCES conversations(id) ON DELETE CASCADE,
    role            TEXT NOT NULL,
    content         TEXT NOT NULL,
    model           TEXT,
    created_at      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation
    ON messages (conversation_id, id);

CREATE INDEX IF NOT EXISTS idx_conversations_updated
    ON conversations (updated_at DESC);

-- 资料库：用户带进对话的文本文件。
-- 只存文本，不存二进制 —— 二进制读进来只会是一堆乱码，
-- 而且那需要另一套（带缩略图、类型嗅探）的设计，现在不做。
CREATE TABLE IF NOT EXISTS library_files (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    size        INTEGER NOT NULL,
    content     TEXT NOT NULL,
    created_at  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_library_created
    ON library_files (created_at DESC);

-- 定时任务：一段提示词 + 一个间隔，到点自动跑一次。
--
-- 只在应用开着时运行 —— 真正的系统级定时（关掉应用也跑）需要装一个常驻服务，
-- 那是另一个量级的东西，也会让「卸载干净」变得困难。
-- 这里如实告诉用户这个边界，而不是假装它一直在跑。
CREATE TABLE IF NOT EXISTS scheduled_tasks (
    id               TEXT PRIMARY KEY,
    name             TEXT NOT NULL,
    prompt           TEXT NOT NULL,
    interval_minutes INTEGER NOT NULL,
    enabled          INTEGER NOT NULL DEFAULT 1,
    last_run_at      TEXT,
    last_result      TEXT,
    last_error       TEXT,
    run_count        INTEGER NOT NULL DEFAULT 0,
    created_at       TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tasks_enabled
    ON scheduled_tasks (enabled, last_run_at);
"""


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _title_from(text: str, limit: int = 28) -> str:
    cleaned = " ".join(text.split())
    if not cleaned:
        return "新对话"
    return cleaned[:limit] + ("…" if len(cleaned) > limit else "")


class ConversationStore:
    """线程安全的聊天记录仓库。

    FastAPI 的流式响应会跑在线程池里，因此这里用一把可重入锁而不是
    单连接假设；单用户场景下这个开销可以忽略。
    """

    def __init__(self, path: Path | str) -> None:
        self.path = Path(path)
        self._lock = threading.RLock()
        self._conn: sqlite3.Connection | None = None

    # ---------------------------------------------------------------- 生命周期

    def init(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self._lock:
            self._conn = sqlite3.connect(self.path, check_same_thread=False)
            self._conn.row_factory = sqlite3.Row
            self._conn.execute("PRAGMA journal_mode=WAL")
            self._conn.execute("PRAGMA foreign_keys=ON")
            self._conn.executescript(SCHEMA)
            self._migrate()
            self._conn.commit()

    def _migrate(self) -> None:
        """给已存在的库补上后来加的列。

        CREATE TABLE IF NOT EXISTS 对**已经建好的表**不会加列，
        所以新字段必须走 ALTER TABLE。SQLite 没有
        ADD COLUMN IF NOT EXISTS，只能先查一下现有列。
        """
        assert self._conn is not None
        have = {row["name"] for row in self._conn.execute("PRAGMA table_info(messages)")}
        for column in ("prompt_tokens", "completion_tokens", "total_tokens"):
            if column not in have:
                self._conn.execute(f"ALTER TABLE messages ADD COLUMN {column} INTEGER")

        # 会话归属哪个项目。老库里没有这一列。
        # 图片列：每条消息可以带若干张图（JSON 数组文本）。
        # CREATE TABLE IF NOT EXISTS 不会给已有表加列，所以必须走 ALTER。
        if "images" not in have:
            self._conn.execute("ALTER TABLE messages ADD COLUMN images TEXT")

        conv_cols = {row["name"] for row in self._conn.execute("PRAGMA table_info(conversations)")}
        if "project_id" not in conv_cols:
            self._conn.execute(
                "ALTER TABLE conversations ADD COLUMN project_id TEXT REFERENCES projects(id)"
            )

    def close(self) -> None:
        with self._lock:
            if self._conn is not None:
                self._conn.close()
                self._conn = None

    @property
    def conn(self) -> sqlite3.Connection:
        if self._conn is None:
            raise RuntimeError("ConversationStore 尚未 init()")
        return self._conn

    # ---------------------------------------------------------------- 会话

    def list_conversations(self, limit: int = 100) -> list[dict[str, Any]]:
        with self._lock:
            rows = self.conn.execute(
                """
                SELECT c.id, c.title, c.model, c.created_at, c.updated_at,
                       (SELECT COUNT(*) FROM messages m
                         WHERE m.conversation_id = c.id) AS message_count
                  FROM conversations c
              ORDER BY c.updated_at DESC
                 LIMIT ?
                """,
                (limit,),
            ).fetchall()
        return [dict(row) for row in rows]

    def create_conversation(self, *, title: str = "新对话", model: str) -> dict[str, Any]:
        conversation_id = uuid.uuid4().hex[:12]
        stamp = _now()
        with self._lock:
            self.conn.execute(
                "INSERT INTO conversations (id, title, model, created_at, updated_at)"
                " VALUES (?, ?, ?, ?, ?)",
                (conversation_id, title, model, stamp, stamp),
            )
            self.conn.commit()
        return {
            "id": conversation_id,
            "title": title,
            "model": model,
            "created_at": stamp,
            "updated_at": stamp,
            "message_count": 0,
        }

    def get_conversation(self, conversation_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self.conn.execute(
                "SELECT id, title, model, created_at, updated_at"
                "  FROM conversations WHERE id = ?",
                (conversation_id,),
            ).fetchone()
            if row is None:
                return None
            messages = self.conn.execute(
                # 带上 images：不查这一列的话，界面刷新后图片就消失了，
                # 而用户明明发过 —— 那种「图去哪了」很难自己想明白。
                "SELECT id, role, content, model, created_at, images"
                "  FROM messages WHERE conversation_id = ? ORDER BY id",
                (conversation_id,),
            ).fetchall()
        payload = dict(row)
        payload["messages"] = [self._decode_message(dict(item)) for item in messages]
        payload["message_count"] = len(payload["messages"])
        return payload

    @staticmethod
    def _decode_message(item: dict[str, Any]) -> dict[str, Any]:
        """把库里存的 images JSON 文本还原成数组。"""
        raw = item.get("images")
        if not raw:
            item["images"] = []
            return item
        try:
            decoded = json.loads(raw)
        except (json.JSONDecodeError, TypeError):
            decoded = []
        item["images"] = decoded if isinstance(decoded, list) else []
        return item

    def rename_conversation(self, conversation_id: str, title: str) -> bool:
        with self._lock:
            cursor = self.conn.execute(
                "UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?",
                (title.strip() or "新对话", _now(), conversation_id),
            )
            self.conn.commit()
        return cursor.rowcount > 0

    def delete_conversation(self, conversation_id: str) -> bool:
        with self._lock:
            cursor = self.conn.execute(
                "DELETE FROM conversations WHERE id = ?", (conversation_id,)
            )
            self.conn.commit()
        return cursor.rowcount > 0

    # ---------------------------------------------------------------- 消息

    def add_message(
        self,
        conversation_id: str,
        *,
        role: str,
        content: str,
        model: str | None = None,
        usage: dict[str, int] | None = None,
        images: list[str] | None = None,
    ) -> dict[str, Any]:
        stamp = _now()
        usage = usage or {}
        prompt_tokens = usage.get("prompt_tokens") or usage.get("input_tokens")
        completion_tokens = usage.get("completion_tokens") or usage.get("output_tokens")
        total_tokens = usage.get("total_tokens")
        # 图片存成 JSON 数组文本。空列表存 NULL 而不是 '[]'，
        # 这样「有没有图」的判断只需要看是不是 NULL。
        images_json = json.dumps(images or [], ensure_ascii=False) if images else None
        with self._lock:
            cursor = self.conn.execute(
                "INSERT INTO messages "
                "(conversation_id, role, content, model, created_at,"
                " prompt_tokens, completion_tokens, total_tokens, images)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    conversation_id, role, content, model, stamp,
                    prompt_tokens, completion_tokens, total_tokens, images_json,
                ),
            )
            self.conn.execute(
                "UPDATE conversations SET updated_at = ? WHERE id = ?",
                (stamp, conversation_id),
            )
            self.conn.commit()
        return {
            "id": cursor.lastrowid,
            "conversation_id": conversation_id,
            "role": role,
            "content": content,
            "model": model,
            "created_at": stamp,
            "prompt_tokens": prompt_tokens,
            "completion_tokens": completion_tokens,
            "total_tokens": total_tokens,
            "images": images or [],
        }

    # ---------------------------------------------------------------- 项目
    #
    # 项目 = 一组会话 + 一段共享的背景资料。
    #
    # 为什么需要它：用户同时在做几件事（比如「端午文创」「奶茶品牌」），
    # 对话混在一起时，AI 每次都要重新问「你说的是哪个」。项目让背景
    # 只写一次，之后这个项目下的每次对话都自动带上。

    def list_projects(self) -> list[dict[str, Any]]:
        with self._lock:
            rows = self.conn.execute(
                """
                SELECT p.*,
                       (SELECT COUNT(*) FROM conversations c WHERE c.project_id = p.id)
                           AS conversation_count
                FROM projects p
                ORDER BY p.updated_at DESC
                """
            ).fetchall()
        return [dict(r) for r in rows]

    def get_project(self, project_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self.conn.execute(
                "SELECT * FROM projects WHERE id = ?", (project_id,)
            ).fetchone()
        return dict(row) if row else None

    def add_project(self, *, name: str, brief: str = "") -> dict[str, Any]:
        stamp = _now()
        project_id = uuid.uuid4().hex[:12]
        with self._lock:
            self.conn.execute(
                "INSERT INTO projects (id, name, brief, created_at, updated_at)"
                " VALUES (?, ?, ?, ?, ?)",
                (project_id, name, brief, stamp, stamp),
            )
            self.conn.commit()
        return {"id": project_id, "name": name, "brief": brief, "created_at": stamp}

    def update_project(self, project_id: str, **fields: Any) -> dict[str, Any] | None:
        allowed = {k: v for k, v in fields.items() if k in ("name", "brief") and v is not None}
        if not allowed:
            return self.get_project(project_id)
        sets = ", ".join(f"{key} = ?" for key in allowed)
        with self._lock:
            self.conn.execute(
                f"UPDATE projects SET {sets}, updated_at = ? WHERE id = ?",
                (*allowed.values(), _now(), project_id),
            )
            self.conn.commit()
        return self.get_project(project_id)

    def delete_project(self, project_id: str) -> bool:
        # 只删项目，**不删它下面的会话** —— 那些是用户的聊天记录。
        # 它们会变成「不属于任何项目」，仍然完整可用。
        #
        # 顺序要紧：**必须先解开引用再删项目**。连接开了
        # PRAGMA foreign_keys=ON，会话还指着项目的时候去删它，
        # 会直接抛外键冲突（接口那边表现为 500）。
        # 这个顺序写反过一次，是接口测试抓出来的。
        with self._lock:
            self.conn.execute(
                "UPDATE conversations SET project_id = NULL WHERE project_id = ?",
                (project_id,),
            )
            cursor = self.conn.execute("DELETE FROM projects WHERE id = ?", (project_id,))
            self.conn.commit()
        return cursor.rowcount > 0

    def set_conversation_project(self, conversation_id: str, project_id: str | None) -> bool:
        with self._lock:
            cursor = self.conn.execute(
                "UPDATE conversations SET project_id = ? WHERE id = ?",
                (project_id or None, conversation_id),
            )
            self.conn.commit()
        return cursor.rowcount > 0

    def project_for_conversation(self, conversation_id: str) -> dict[str, Any] | None:
        """取某个会话所属的项目。组装提示词时要用它拿背景资料。"""
        with self._lock:
            row = self.conn.execute(
                """
                SELECT p.* FROM projects p
                JOIN conversations c ON c.project_id = p.id
                WHERE c.id = ?
                """,
                (conversation_id,),
            ).fetchone()
        return dict(row) if row else None

    def usage_stats(self) -> dict[str, Any]:
        """按模型汇总 token 用量。

        界面上的「花了多少钱」就是拿这个去乘价目表算出来的 ——
        定价放在前端（见 lib/pricing.js），因为它会变，
        而库里的历史用量不该跟着变。
        """
        with self._lock:
            rows = self.conn.execute(
                """
                SELECT model,
                       COUNT(*)                       AS messages,
                       SUM(COALESCE(prompt_tokens, 0))     AS prompt_tokens,
                       SUM(COALESCE(completion_tokens, 0)) AS completion_tokens,
                       SUM(COALESCE(total_tokens, 0))      AS total_tokens
                FROM messages
                WHERE role = 'assistant'
                GROUP BY model
                ORDER BY total_tokens DESC
                """
            ).fetchall()
            counted = self.conn.execute(
                "SELECT COUNT(*) AS n FROM messages "
                "WHERE role = 'assistant' AND total_tokens IS NOT NULL"
            ).fetchone()["n"]
            turns = self.conn.execute(
                "SELECT COUNT(*) AS n FROM messages WHERE role = 'user'"
            ).fetchone()["n"]

        by_model = [dict(r) for r in rows]
        return {
            "by_model": by_model,
            "turns": turns,
            # 有多少条回复带用量数据。老记录没有 —— 功能是后加的。
            "messages_with_usage": counted,
            "prompt_tokens": sum(r["prompt_tokens"] or 0 for r in by_model),
            "completion_tokens": sum(r["completion_tokens"] or 0 for r in by_model),
            "total_tokens": sum(r["total_tokens"] or 0 for r in by_model),
        }

    def history(self, conversation_id: str, limit: int = 40) -> list[dict[str, Any]]:
        """取最近 N 条消息，转成模型需要的 {role, content, images} 形式。"""
        with self._lock:
            rows = self.conn.execute(
                "SELECT role, content, images FROM messages"
                " WHERE conversation_id = ? AND role IN ('user', 'assistant')"
                " ORDER BY id DESC LIMIT ?",
                (conversation_id, limit),
            ).fetchall()
        out: list[dict[str, Any]] = []
        for row in reversed(rows):
            item: dict[str, Any] = {"role": row["role"], "content": row["content"]}
            raw = row["images"]
            if raw:
                try:
                    decoded = json.loads(raw)
                except (json.JSONDecodeError, TypeError):
                    decoded = []
                if decoded:
                    item["images"] = tuple(decoded)
            out.append(item)
        return out

    def ensure_conversation(
        self, conversation_id: str | None, *, model: str, first_message: str
    ) -> dict[str, Any]:
        if conversation_id:
            existing = self.get_conversation(conversation_id)
            if existing is not None:
                return existing
        return self.create_conversation(title=_title_from(first_message), model=model)

    # -------------------------------------------------------------- 资料库

    def list_files(self, limit: int = 200) -> list[dict[str, Any]]:
        """列出资料库里的文件。

        刻意**不返回 content** —— 单个文件上限 256KB，列表里带上正文
        会让响应体膨胀到几十 MB。列表只要元信息加一段预览。
        """
        with self._lock:
            rows = self.conn.execute(
                """
                SELECT id, name, size, created_at, substr(content, 1, 240) AS preview
                FROM library_files
                ORDER BY created_at DESC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
        return [dict(r) for r in rows]

    def get_file(self, file_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self.conn.execute(
                "SELECT id, name, size, content, created_at FROM library_files WHERE id = ?",
                (file_id,),
            ).fetchone()
        return dict(row) if row else None

    def add_file(self, *, name: str, content: str) -> dict[str, Any]:
        file_id = uuid.uuid4().hex[:12]
        now = _now()
        size = len(content.encode("utf-8"))
        with self._lock:
            self.conn.execute(
                "INSERT INTO library_files (id, name, size, content, created_at) "
                "VALUES (?, ?, ?, ?, ?)",
                (file_id, name, size, content, now),
            )
            self.conn.commit()
        return {"id": file_id, "name": name, "size": size, "created_at": now}

    def delete_file(self, file_id: str) -> bool:
        with self._lock:
            cur = self.conn.execute("DELETE FROM library_files WHERE id = ?", (file_id,))
            self.conn.commit()
        return cur.rowcount > 0

    # ------------------------------------------------------------ 定时任务

    def list_tasks(self) -> list[dict[str, Any]]:
        with self._lock:
            rows = self.conn.execute(
                """
                SELECT id, name, prompt, interval_minutes, enabled,
                       last_run_at, last_error, run_count, created_at,
                       substr(COALESCE(last_result, ''), 1, 400) AS result_preview
                FROM scheduled_tasks
                ORDER BY created_at DESC
                """
            ).fetchall()
        out = []
        for row in rows:
            item = dict(row)
            item["enabled"] = bool(item["enabled"])
            out.append(item)
        return out

    def get_task(self, task_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self.conn.execute(
                "SELECT * FROM scheduled_tasks WHERE id = ?", (task_id,)
            ).fetchone()
        if row is None:
            return None
        item = dict(row)
        item["enabled"] = bool(item["enabled"])
        return item

    def add_task(
        self, *, name: str, prompt: str, interval_minutes: int, enabled: bool = True
    ) -> dict[str, Any]:
        task_id = uuid.uuid4().hex[:12]
        now = _now()
        with self._lock:
            self.conn.execute(
                "INSERT INTO scheduled_tasks "
                "(id, name, prompt, interval_minutes, enabled, run_count, created_at) "
                "VALUES (?, ?, ?, ?, ?, 0, ?)",
                (task_id, name, prompt, interval_minutes, 1 if enabled else 0, now),
            )
            self.conn.commit()
        return self.get_task(task_id)  # type: ignore[return-value]

    def set_task_enabled(self, task_id: str, enabled: bool) -> bool:
        with self._lock:
            cur = self.conn.execute(
                "UPDATE scheduled_tasks SET enabled = ? WHERE id = ?",
                (1 if enabled else 0, task_id),
            )
            self.conn.commit()
        return cur.rowcount > 0

    def delete_task(self, task_id: str) -> bool:
        with self._lock:
            cur = self.conn.execute("DELETE FROM scheduled_tasks WHERE id = ?", (task_id,))
            self.conn.commit()
        return cur.rowcount > 0

    def record_task_run(
        self, task_id: str, *, result: str = "", error: str = ""
    ) -> None:
        """记一次运行结果。无论成功失败都要写 last_run_at，
        否则失败的任务会被调度器判定为「还没跑过」而无限重试。"""
        with self._lock:
            self.conn.execute(
                "UPDATE scheduled_tasks "
                "SET last_run_at = ?, last_result = ?, last_error = ?, run_count = run_count + 1 "
                "WHERE id = ?",
                (_now(), result or None, error or None, task_id),
            )
            self.conn.commit()

    def due_tasks(self, now: datetime | None = None) -> list[dict[str, Any]]:
        """找出到点的任务。

        判断放在 Python 里而不是 SQL 里 —— SQLite 的日期函数要处理
        ISO 字符串的时区偏移，容易出错；任务数量本来就是个位数。
        """
        now = now or datetime.now(timezone.utc)
        out = []
        for task in self.list_tasks():
            if not task["enabled"]:
                continue
            last = task["last_run_at"]
            if not last:
                out.append(task)
                continue
            try:
                last_dt = datetime.fromisoformat(last)
            except ValueError:
                out.append(task)
                continue
            if last_dt.tzinfo is None:
                last_dt = last_dt.replace(tzinfo=timezone.utc)
            if (now - last_dt).total_seconds() >= task["interval_minutes"] * 60:
                out.append(task)
        return out

    # ---------------------------------------------------------------- 统计

    def stats(self) -> dict[str, Any]:
        with self._lock:
            conversations = self.conn.execute(
                "SELECT COUNT(*) AS n FROM conversations"
            ).fetchone()["n"]
            messages = self.conn.execute("SELECT COUNT(*) AS n FROM messages").fetchone()["n"]
            first = self.conn.execute(
                "SELECT MIN(created_at) AS t FROM messages"
            ).fetchone()["t"]
            last = self.conn.execute(
                "SELECT MAX(created_at) AS t FROM messages"
            ).fetchone()["t"]
        return {
            "conversations": conversations,
            "messages": messages,
            "first_message_at": first,
            "last_message_at": last,
            "database": str(self.path),
        }
