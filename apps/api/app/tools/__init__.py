"""工具层（v0.1 为空壳，接口先定下来）。

规划：

- v0.3 联网搜索（web_search）、文件上传与 PDF 解析
- v0.5 通过 MCP 接入 Figma / Blender / GitHub / 本地文件

现在不注册任何工具，是为了让 Agent 模式如实告诉用户「我还不能做这一步」，
而不是假装已经调用成功。
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Callable


@dataclass(frozen=True)
class ToolSpec:
    name: str
    label: str
    description: str
    handler: Callable[..., Any] | None = None

    @property
    def available(self) -> bool:
        return self.handler is not None


class ToolRegistry:
    def __init__(self) -> None:
        self._tools: dict[str, ToolSpec] = {}

    def register(self, spec: ToolSpec) -> None:
        self._tools[spec.name] = spec

    def catalog(self) -> list[dict[str, Any]]:
        return [
            {
                "name": spec.name,
                "label": spec.label,
                "description": spec.description,
                "available": spec.available,
            }
            for spec in self._tools.values()
        ]

    def get(self, name: str) -> ToolSpec | None:
        return self._tools.get(name)


def build_registry() -> ToolRegistry:
    """v0.1：没有任何可用工具。"""
    return ToolRegistry()


__all__ = ["ToolSpec", "ToolRegistry", "build_registry"]
