"""paopaoAI 后端配置。

配置来源的优先级：
1. 真实环境变量
2. ``apps/api/.env``
3. ``paopaoAI/.env``

内置了一个极简的 .env 解析器，这样首次运行不需要额外安装
python-dotenv，也不需要手工在 PowerShell 里 export 变量。
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent          # apps/api/app
API_DIR = APP_DIR.parent                            # apps/api
PROJECT_ROOT = API_DIR.parents[1]                   # paopaoAI/
WEB_DIR = PROJECT_ROOT / "apps" / "web"
DATA_DIR = API_DIR / "data"

ENV_FILES = (API_DIR / ".env", PROJECT_ROOT / ".env")


def load_env_files() -> None:
    """把 .env 里的键值读进 os.environ（已存在的真实环境变量优先）。"""
    for env_file in ENV_FILES:
        if not env_file.is_file():
            continue
        for raw_line in env_file.read_text(encoding="utf-8-sig").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, _, value = line.partition("=")
            key = key.strip()
            value = value.strip().strip('"').strip("'")
            if key and not os.environ.get(key):
                os.environ[key] = value


def _flag(name: str, default: bool = False) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _number(name: str, default: float) -> float:
    raw = os.getenv(name)
    if not raw:
        return default
    try:
        return float(raw)
    except ValueError:
        return default


@dataclass(frozen=True)
class Settings:
    """运行期不可变配置。"""

    project_name: str = "paopaoAI"
    tagline: str = "AI that grows with you."
    default_model: str = "deepseek-flash"

    deepseek_api_key: str = ""
    deepseek_base_url: str = "https://api.deepseek.com"

    qwen_api_key: str = ""
    qwen_base_url: str = "https://dashscope.aliyuncs.com/compatible-mode/v1"

    request_timeout: float = 120.0
    host: str = "127.0.0.1"
    port: int = 8000
    database_path: Path = DATA_DIR / "paopao.db"
    expose_mock: bool = True

    def public_view(self) -> dict:
        """可以安全回传给前端的配置（绝不包含密钥明文）。"""
        return {
            "project_name": self.project_name,
            "tagline": self.tagline,
            "default_model": self.default_model,
            "host": self.host,
            "port": self.port,
            "providers": {
                "deepseek": {
                    "configured": bool(self.deepseek_api_key),
                    "base_url": self.deepseek_base_url,
                },
                "qwen": {
                    "configured": bool(self.qwen_api_key),
                    "base_url": self.qwen_base_url,
                },
            },
        }


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    load_env_files()
    db_path = Path(os.getenv("PAOPAO_DATABASE", str(DATA_DIR / "paopao.db")))
    return Settings(
        project_name=os.getenv("PAOPAO_NAME", "paopaoAI"),
        default_model=os.getenv("PAOPAO_DEFAULT_MODEL", "deepseek-flash"),
        deepseek_api_key=os.getenv("DEEPSEEK_API_KEY", ""),
        deepseek_base_url=os.getenv("DEEPSEEK_BASE_URL", "https://api.deepseek.com"),
        qwen_api_key=os.getenv("QWEN_API_KEY", "") or os.getenv("DASHSCOPE_API_KEY", ""),
        qwen_base_url=os.getenv(
            "QWEN_BASE_URL", "https://dashscope.aliyuncs.com/compatible-mode/v1"
        ),
        request_timeout=_number("PAOPAO_TIMEOUT", 120.0),
        host=os.getenv("PAOPAO_HOST", "127.0.0.1"),
        port=int(_number("PAOPAO_PORT", 8000)),
        database_path=db_path,
        expose_mock=_flag("PAOPAO_EXPOSE_MOCK", True),
    )


def config_hint() -> str:
    """该去哪里填 API Key —— 用于所有面向用户的提示文案。

    开发时是 apps/api/.env，但打包后程序目录不可写（通常在 Program Files），
    配置改放在用户目录。桌面外壳启动后端时会通过 PAOPAO_CONFIG_PATH 告知
    真实路径，所以这里不要在别处写死 apps/api/.env。
    """
    return os.getenv("PAOPAO_CONFIG_PATH") or "apps/api/.env"
