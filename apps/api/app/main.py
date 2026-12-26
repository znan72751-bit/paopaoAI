"""paopaoAI 后端入口。

启动：
    cd apps/api
    .venv\\Scripts\\activate
    uvicorn app.main:app --reload
或：
    python run.py
"""

from __future__ import annotations

import mimetypes
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from . import __version__
from .api import brief, chat, conversations, inspect, library, models, projects, system, tasks
from .config import WEB_DIR, config_hint, get_settings
from .core import PaopaoAI
from .lan import (  # noqa: F401
    TOKEN_COOKIE,
    TOKEN_HEADER,
    TOKEN_QUERY,
    is_loopback,
    load_or_create_token,
    token_ok,
)
from .scheduler import Scheduler

# ---------------------------------------------------------------------------
# Windows 专属的坑，必须显式修正，否则前端页面会一直卡在「正在连接…」。
#
# 注册表里 HKEY_CLASSES_ROOT\.js 的 Content Type 常常是 text/plain，
# Python 的 mimetypes 会照抄这个值，于是 StaticFiles 用 text/plain 提供
# .js 文件。浏览器拒绝把 text/plain 的脚本当 ES Module 执行，而且**不会
# 去解析它的 import** —— 现象是服务端日志里只有 main.js 被下载，之后
# 所有模块和 /api/meta 请求全部消失，页面定格在静态 HTML 上。
#
# Node/jsdom 不校验模块 MIME，所以这个问题只在真实浏览器里暴露。
# 必须在挂载 StaticFiles 之前修正映射。
# ---------------------------------------------------------------------------
# 安卓安装包。手机要从这个后端直接下载 APK，MIME 不对的话浏览器不认。
mimetypes.add_type("application/vnd.android.package-archive", ".apk")
for _suffix in (".js", ".mjs"):
    mimetypes.add_type("text/javascript", _suffix, strict=True)
for _suffix, _type in (
    (".css", "text/css"),
    (".json", "application/json"),
    (".svg", "image/svg+xml"),
    (".ico", "image/x-icon"),
    (".woff2", "font/woff2"),
):
    mimetypes.add_type(_type, _suffix, strict=True)


@asynccontextmanager
async def lifespan(app: FastAPI):
    core = PaopaoAI()
    core.bootstrap()
    app.state.core = core
    # 局域网令牌：首次启动时生成，之后一直用同一个。
    # 注意用 core.settings —— 下面的局部变量 settings 在这一行还没赋值。
    app.state.lan_token = load_or_create_token(core.settings.database_path)
    settings = core.settings

    # 定时任务调度器。只在应用运行期间工作，关掉应用就停 ——
    # 这个边界会显示在界面上，不假装它一直在跑。
    scheduler = Scheduler(core)
    app.state.scheduler = scheduler
    scheduler.start()

    ready = core.router.configured_models()
    # flush=True：重定向到文件或管道时也能立刻看到启动信息
    print(f"  🫧 {settings.project_name} v{__version__} 已启动", flush=True)
    print(f"     默认模型：{core.router.preferred_model()}", flush=True)
    print(
        f"     可用模型：{'、'.join(ready) if ready else '（无，请配置 API Key）'}",
        flush=True,
    )
    print(f"     聊天记录：{settings.database_path}", flush=True)
    if not settings.deepseek_api_key:
        print(f"     提示：{config_hint()} 里还没有 DEEPSEEK_API_KEY，", flush=True)
        print("           当前可用离线自检模型 paopao-mock 验证界面与流式输出。", flush=True)
    try:
        yield
    finally:
        await scheduler.stop()
        core.shutdown()


app = FastAPI(
    title="paopaoAI",
    description="paopaoAI —— 面向个人用户的通用型 AI Assistant + Agent 平台",
    version=__version__,
    lifespan=lifespan,
)

# 本地开发：静态前端可能从别的端口打开，这里放开跨域
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(system.router)
app.include_router(models.router)
app.include_router(conversations.router)
app.include_router(library.router)
app.include_router(tasks.router)
app.include_router(projects.router)
app.include_router(brief.router)
app.include_router(inspect.router)
app.include_router(chat.router)


def _maybe_clear_cache(client: str | None, request: Request, response):
    """本机打开的 HTML 文档：让客户端把本站的 HTTP 缓存清掉。

    为什么需要：Electron 把前端缓存在自己的用户目录里，**跨重启还在**。
    于是「服务器上已经改了，窗口里还是旧的」会反复出现 ——
    用户每次都得手动从托盘退出重启，而且重启也不一定有用。
    这个坑真实踩过三次。

    只对本机（loopback）做：本机取文件走内存，清缓存代价为零；
    手机走 Tailscale 时重新下载是有成本的，不该每次都清。
    只对 HTML 文档做：它是前端的入口，清掉它之后子资源会跟着重新校验。
    """
    if (
        is_loopback(client)
        and request.method == "GET"
        and response.headers.get("content-type", "").startswith("text/html")
    ):
        response.headers["Clear-Site-Data"] = '"cache"'
    return response


@app.middleware("http")
async def lan_guard(request: Request, call_next):
    """局域网访问必须带令牌，本机不用。

    为什么分两种：本机就是桌面应用自己，加一道令牌只是给自己添麻烦；
    而局域网是共享的，同一 WiFi 下任何人都能连过来 —— 那里必须有门槛。

    OPTIONS 预检放行：它不带自定义头，拦了会让跨域直接失败，
    而预检本身不返回任何数据。
    """
    if request.method == "OPTIONS":
        return await call_next(request)

    client = request.client.host if request.client else None
    if is_loopback(client):
        # 本机放行，但**不能直接 return** —— 下面那段「让浏览器清缓存」
        # 必须对这里也生效。我第一版就是直接 return 的，
        # 结果本机（也就是桌面应用）永远拿不到那个头，等于没写。
        return _maybe_clear_cache(client, request, await call_next(request))

    # 三种带令牌的方式，任一即可：
    #   请求头   程序化调用（前端 fetch）用
    #   查询参数 桌面端给的链接、以及第一次打开页面时用
    #   Cookie   页面打开之后，CSS/JS/图片这些**子资源请求**靠它 ——
    #            查询参数只作用于那一次导航，子资源不会自动带上
    supplied = (
        request.headers.get(TOKEN_HEADER)
        or request.query_params.get(TOKEN_QUERY)
        or request.cookies.get(TOKEN_COOKIE)
    )
    if not token_ok(supplied, request.app.state.lan_token):
        return JSONResponse(
            status_code=401,
            content={
                "detail": (
                    "这个后端只允许本机直接访问。手机等设备需要用令牌配对 —— "
                    "在电脑上的 paopaoAI 里打开「本机概览」，扫码即可。"
                )
            },
        )

    response = _maybe_clear_cache(client, request, await call_next(request))

    # 第一次是带着 ?token= 进来的，就把令牌落成 cookie，
    # 让这个页面后续的子资源请求（CSS / JS / 图片）也能通过。
    # 没有这一步，手机打开只会看到一个没有样式的空壳。
    if request.query_params.get(TOKEN_QUERY) and not request.cookies.get(TOKEN_COOKIE):
        response.set_cookie(
            TOKEN_COOKIE,
            request.app.state.lan_token,
            httponly=True,       # JS 读不到，降低被 XSS 偷走的风险
            samesite="lax",      # 跨站请求不带，防 CSRF
            secure=False,        # 局域网是 http，设 true 的话浏览器根本不会存
            max_age=60 * 60 * 24 * 180,
        )
    return response

# 静态文件加 no-cache。
#
# 为什么：这个前端是「改了就该立刻生效」的本地应用，没有任何理由让浏览器
# 长期缓存。而默认行为下手机浏览器会把 JS 缓很久 —— 表现是**服务器上已经
# 改了，手机上还是旧的**，排查起来极其费劲（这个坑真实踩过：手机一直停在
# 「正在连接…」，其实是因为它拿的还是修复前的 api.js）。
#
# no-cache 不是「不缓存」，而是「每次都要回来问一下有没有变」——
# 没变的话仍是 304，不浪费带宽。
class NoCacheStatic(StaticFiles):
    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        response.headers["Cache-Control"] = "no-cache"
        return response


# 前端零构建，直接由后端托管；必须最后挂载，否则会吃掉 /api/* 路由
if WEB_DIR.is_dir():
    app.mount("/", NoCacheStatic(directory=WEB_DIR, html=True), name="web")
else:  # pragma: no cover
    print(f"  ⚠️ 未找到前端目录：{WEB_DIR}")


def main() -> None:
    import uvicorn

    settings = get_settings()
    uvicorn.run(
        "app.main:app",
        host=settings.host,
        port=settings.port,
        reload=False,
    )


if __name__ == "__main__":
    main()
