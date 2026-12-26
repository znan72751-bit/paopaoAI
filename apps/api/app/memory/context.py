"""记忆层：把「聊天记录」翻译成「模型可用的上下文」。

v0.1 的记忆 = 当前会话的历史消息 + 系统人设。
后续在这里扩展，不动上层调用方：

- v0.2 会话级摘要（长对话压缩，避免爆上下文）
- v0.5 跨会话长期记忆（用户偏好、事实抽取、向量检索）
"""

from __future__ import annotations

from typing import Sequence

from ..agents import system_prompt
from ..services.llm import ChatMessage, normalise
from .. import profile


class ConversationMemory:
    def __init__(self, store, *, history_limit: int = 40, profile_loader=None) -> None:
        self.store = store
        self.history_limit = history_limit
        # 每次组装都重新读，而不是构造时读一次。
        # 用户可能在界面里刚改完档案就发消息，缓存住的话得重启才生效 ——
        # 那种「改了没反应」最难排查。
        self._load_profile = profile_loader or (lambda: {})

    @property
    def profile(self) -> dict[str, str]:
        try:
            return self._load_profile() or {}
        except Exception:  # noqa: BLE001 - 档案读不出来不该让对话整体失败
            return {}

    def build(
        self,
        conversation_id: str,
        *,
        mode: str = "chat",
        history_limit: int | None = None,
    ) -> list[ChatMessage]:
        """组装发给模型的完整消息列表。

        调用前用户消息应当已经落库，这样 history 天然包含本轮提问，
        不需要在这里额外拼接，避免重复。
        """
        limit = history_limit or self.history_limit
        history: Sequence[dict[str, str]] = self.store.history(conversation_id, limit=limit)

        # 系统提示 = 基础人格 + 我的风格档案 + 所属项目的背景。
        #
        # 顺序有讲究：通用人设 → 个人偏好 → **当前项目的背景**。
        # 越靠近末尾权重越高，而项目背景是此刻最具体、最该被遵守的。
        system = system_prompt(mode) + profile.as_prompt(self.profile)

        project = self._project(conversation_id)
        if project and (project.get("brief") or project.get("name")):
            system += (
                "\n\n---\n"
                f"# 当前项目：{project.get('name') or '（未命名）'}\n\n"
                f"{project.get('brief') or '（这个项目还没有写背景资料）'}\n\n"
                "以上是这个项目已经定下的背景。**直接沿用，不要重复询问**，"
                "也不要给出与它冲突的建议。"
            )

        messages = [ChatMessage(role="system", content=system)]
        messages.extend(normalise(history))
        return messages

    def _project(self, conversation_id: str) -> dict | None:
        try:
            return self.store.project_for_conversation(conversation_id)
        except Exception:  # noqa: BLE001 - 取不到项目不该让对话整体失败
            return None
