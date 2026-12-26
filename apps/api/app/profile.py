"""我的风格档案。

**为什么需要它**：通用 AI 每次都要你重新解释一遍「我是做文创的、风格偏国潮、
不要那种 AI 味配色」。这些信息对它来说永远是新的，因为**它不知道你是谁**。

paopaoAI 是本地应用，可以真的记住这些 —— 而且**只存在你自己电脑上**，
不像云端那样存在别人的服务器里。

存储用 JSON 文件而不是数据库表：它只有一份、结构简单、用户可能想直接
打开看或手动改。放进数据库反而不好取用。
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

FILE_NAME = "profile.json"

# 字段固定下来，界面才好做表单。
# 不用自由文本一个大框 —— 那会让人不知道该写什么。
FIELDS = (
    "identity",   # 你是谁、做什么的
    "style",      # 审美取向
    "palette",    # 常用/偏好的配色
    "avoid",      # 忌讳（最重要的一条，也最容易被通用 AI 忽略）
    "extra",      # 其它补充
)

LABELS = {
    "identity": "我是谁",
    "style": "我的风格",
    "palette": "配色偏好",
    "avoid": "别这么干",
    "extra": "其它",
}


def profile_path(database_path: Path | str) -> Path:
    return Path(database_path).parent / FILE_NAME


def load(database_path: Path | str) -> dict[str, str]:
    """读出档案。文件不存在或坏掉都返回空档案，不阻断启动。"""
    empty = {key: "" for key in FIELDS}
    try:
        raw = json.loads(profile_path(database_path).read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError, OSError):
        return empty
    if not isinstance(raw, dict):
        return empty
    return {key: str(raw.get(key) or "").strip() for key in FIELDS}


def save(database_path: Path | str, data: dict[str, Any]) -> dict[str, str]:
    clean = {key: str(data.get(key) or "").strip() for key in FIELDS}
    path = profile_path(database_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(clean, ensure_ascii=False, indent=2), encoding="utf-8")
    return clean


def is_empty(profile: dict[str, str]) -> bool:
    return not any(profile.get(key) for key in FIELDS)


def as_prompt(profile: dict[str, str]) -> str:
    """把档案拼成一段注入系统提示的文字。

    **措辞上刻意强硬**：模型对系统提示里的「背景信息」往往只是参考，
    对「必须遵守」才会真的照做。尤其是「别这么干」那一栏 ——
    用户写进去的东西必须被当作硬约束，否则通用 AI 那种 AI 味会照旧冒出来。
    """
    if is_empty(profile):
        return ""

    lines = ["", "---", "# 关于我的使用者（务必遵守）", ""]
    for key in FIELDS:
        value = profile.get(key)
        if not value:
            continue
        lines.append(f"**{LABELS[key]}**：{value}")
    lines.append("")
    lines.append(
        "上面是这位使用者长期稳定的偏好，**不是一次性的请求**。"
        "请在本次以及之后的每一次回答里都体现出来。"
        "特别是「别这么干」里写到的，属于硬性要求，不要因为话题不同就忽略。"
    )
    return "\n".join(lines)
