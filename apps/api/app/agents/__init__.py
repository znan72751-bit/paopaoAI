"""Agent 层。

v0.1：只提供人设与模式提示词（planning preview）。
v0.4：在这里加入真正的任务规划器与步骤执行器
      （任务分析 → 工具调用 → 结果汇总）。
"""

from .persona import AGENT_PROMPT, CHAT_PROMPT, PERSONA, PROMPTS, system_prompt

#: 前端模式切换器消费的元数据
MODES = [
    {
        "id": "chat",
        "label": "对话模式",
        "description": "标准问答与写作",
        "available": True,
    },
    {
        "id": "agent",
        "label": "Agent 模式",
        "description": "任务拆解与多步骤执行（v0.4 完整版）",
        "available": True,
        "preview": True,
    },
]

__all__ = ["PERSONA", "CHAT_PROMPT", "AGENT_PROMPT", "PROMPTS", "system_prompt", "MODES"]
