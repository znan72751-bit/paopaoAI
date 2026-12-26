# paopaoAI 架构文档

> 对应代码版本：v0.1.0（`apps/api/app/__init__.py` 的 `__version__`）
> 本文只描述**已实现**的内容；未实现的一律标注「规划中」并归入 [roadmap.md](./roadmap.md)。

---

## 1. 架构总览

```
                            ┌─────────────────────────────────┐
                            │            用户（个人）           │
                            └────────────────┬────────────────┘
                                             │ HTTP  http://127.0.0.1:8000
                                             ▼
        ┌────────────────────────────────────────────────────────────────┐
        │  前端  apps/web/   零构建静态页面（无 npm、无打包器）              │
        │  index.html · assets/styles.css · assets/app-icon.png             │
        │  src/main.js → lib/（api·router·store·markdown·toast）           │
        │              → components/（sidebar·message·composer）           │
        │              → app/（chat·agent·memory·settings）                │
        │  职责：渲染会话列表 / 消息流 / 模式与模型切换器                    │
        └────────────────────────────────┬───────────────────────────────┘
                                         │ fetch /api/*  +  SSE(text/event-stream)
                                         ▼
        ┌────────────────────────────────────────────────────────────────┐
        │  后端  FastAPI（apps/api/app/main.py）                          │
        │  CORSMiddleware → /api 路由 → StaticFiles 挂载在 "/"（最后）      │
        └────────────────────────────────┬───────────────────────────────┘
                                         │
                    ┌────────────────────┼────────────────────┐
                    ▼                    ▼                    ▼
        ┌────────────────────┐ ┌──────────────────┐ ┌────────────────────┐
        │  api/  接口层       │ │  core.PaopaoAI   │ │  database/         │
        │  chat              │ │  「产品系统」本体  │ │  ConversationStore │
        │  conversations     │◀│  · store         │◀│  SQLite + WAL      │
        │  models / system   │ │  · router        │ │  data/paopao.db    │
        └────────────────────┘ │  · memory        │ └────────────────────┘
                               │  · tools         │
                               └────────┬─────────┘
                                        │  resolve(model_id)
                                        ▼
                       ┌────────────────────────────────────┐
                       │  services/llm/  ModelRouter        │
                       │  provider 注册表 + 模型 id 索引     │
                       └───┬────────┬────────┬────────┬─────┘
                           │        │        │        │
                           ▼        ▼        ▼        ▼
                    ┌──────────┐┌────────┐┌────────┐┌──────────────┐
                    │ DeepSeek ││ Qwen   ││ GPT    ││ 本地模型      │
                    │ v0.1 默认 ││ 已实现  ││ 规划中  ││ 规划中        │
                    │ 大脑      ││        ││        ││              │
                    └──────────┘└────────┘└────────┘└──────────────┘
                           ▲         ▲
                           └────┬────┘
                                │ 均为 OpenAI 兼容协议 → 共用 OpenAICompatibleLLM
                                │
                    ┌───────────┴────────────┐
                    │ MockLLM（paopao-mock）  │
                    │ 离线自检，永远可用       │
                    └────────────────────────┘
```

要点：**模型是挂在路由上的可替换零件**。`core.PaopaoAI` 只认 `ModelRouter`，不认识 DeepSeek；`ModelRouter` 只认 `BaseLLM`，不认识 HTTP。

---

## 2. 目录结构

对照仓库真实文件逐条列出：

```
paopaoAI/
├── README.md                       项目首页与快速开始
├── .env.example                    环境变量模板（可提交）
├── .gitignore                      .env / *.db / .venv 全部忽略
├── 启动paopaoAI.cmd                Windows 双击启动（纯 ASCII，自动建 .env / 开浏览器）
├── docs/
│   ├── product.md                  产品文档
│   ├── architecture.md             本文
│   └── roadmap.md                  路线图
├── scripts/
│   └── check-module-graph.mjs      前端依赖树 MIME 自检（纯 Node，零依赖）
└── apps/
    ├── api/                        后端（单进程 FastAPI）
    │   ├── requirements.txt        fastapi / uvicorn / openai / pydantic
    │   ├── run.py                  便捷启动：python run.py
    │   ├── data/                   运行期数据目录（被 gitignore）
    │   │   └── paopao.db           SQLite 聊天记录（首次启动自动创建）
    │   └── app/
    │       ├── __init__.py         包声明，__version__ = "0.1.0"
    │       ├── main.py             FastAPI 应用、lifespan、CORS、静态挂载
    │       ├── config.py           配置与 .env 解析
    │       ├── core.py             PaopaoAI：产品系统本体
    │       ├── api/                HTTP 接口层
    │       │   ├── __init__.py
    │       │   ├── schemas.py      Pydantic 请求/响应模型
    │       │   ├── chat.py         /api/chat/stream、/api/chat
    │       │   ├── conversations.py /api/conversations CRUD
    │       │   ├── models.py       /api/models、/api/meta
    │       │   └── system.py       /api/health、/api/memory/stats
    │       ├── agents/             人设与模式
    │       │   ├── __init__.py     MODES 元数据
    │       │   └── persona.py      PERSONA / CHAT_PROMPT / AGENT_PROMPT
    │       ├── memory/
    │       │   ├── __init__.py
    │       │   └── context.py      ConversationMemory：历史 → 模型上下文
    │       ├── services/
    │       │   ├── __init__.py
    │       │   └── llm/            模型供应商层（唯一能被替换的一层）
    │       │       ├── __init__.py build_router()：按配置装配供应商
    │       │       ├── base.py     BaseLLM / OpenAICompatibleLLM / 数据结构 / 异常
    │       │       ├── router.py   ModelRouter：模型 id → 供应商实例
    │       │       ├── deepseek.py DeepSeekLLM
    │       │       ├── qwen.py     QwenLLM
    │       │       └── mock.py     MockLLM（paopao-mock）
    │       ├── database/
    │       │   ├── __init__.py
    │       │   └── store.py        ConversationStore：SQLite 建表与读写
    │       └── tools/
    │           └── __init__.py     ToolSpec / ToolRegistry / build_registry()
    └── web/                        前端（零构建静态页面）
        ├── index.html              页面骨架：侧边栏 + 主区域 + 提示条 + 移动端菜单按钮
        ├── assets/
        │   ├── styles.css          全部样式（约 19 KB，顶部有 [hidden] 兜底规则）
        │   ├── app-icon.png        设计稿 App 图标（512×512 原图，来自设计师）
        │   └── app-icon.svg        矢量图标（描摹自 PNG，任何尺寸都锐利）
├── app-icon.ico        多尺寸图标（16–256，透明背景），窗口 / 快捷方式共用
        └── src/                    浏览器原生 ES Module，无打包器、无 node_modules
            ├── main.js             入口：启动流程、路由注册、视图装配
            ├── lib/
            │   ├── api.js          接口客户端 + streamChat()（SSE 解析）+ 15 秒超时
            │   ├── router.js       极简 hash 路由（#/chat、#/agent、#/memory、#/settings）
            │   ├── store.js        全局状态 + localStorage 持久化
            │   ├── markdown.js     零依赖 Markdown 渲染器（先转义再插标签）
            │   └── toast.js        轻量提示条
            ├── components/
            │   ├── sidebar.js      导航、会话列表、模型选择器、连接状态（三态 + 点击重试）
            │   ├── message.js      消息气泡 + 思考过程折叠 + 流式增量更新
            │   └── composer.js     输入框：自适应高度、Enter 发送、停止按钮
            └── app/
                ├── chat/           createThreadView / createChatView（对话视图）
                ├── agent/          Agent 模式视图（复用线程视图 + 规划横幅）
                ├── memory/         记忆页：真实统计 + 机制说明
                └── settings/       设置页：采样参数、供应商状态、服务状态、接口一览、安全提醒
```

`chat/` 与 `agent/` 共用 `createThreadView()`：Agent 模式只是换一套 system prompt、换一段横幅与占位文案，所以流式逻辑只有一份，不做两份各自演化。

---

## 3. 后端分层职责

| 层 | 文件 | 职责 | 明确不做什么 |
| --- | --- | --- | --- |
| **config** | `config.py` | 定义不可变 `Settings`；从「真实环境变量 → `apps/api/.env` → `paopaoAI/.env`」按优先级加载；提供 `public_view()` 输出可安全回传前端的配置 | 不持有运行期状态，不碰业务逻辑，不做密钥校验 |
| **core** | `core.py` | `PaopaoAI` 产品系统本体：持有 `store` / `router` / `memory` / `tools`，对外提供 `stream_reply()`、`reply()`、`health()`、`catalog()` | 不处理 HTTP，不解析请求体，不认识 FastAPI |
| **services.llm** | `services/llm/*` | 把「某家的某个模型」抽象成统一的可流式调用接口；维护模型目录与「是否已配置」 | 不拼提示词（属 agents），不碰数据库，不感知会话 |
| **api** | `api/*.py` | HTTP 边界：路由、请求校验（Pydantic）、状态码、SSE 编码 | 不写业务逻辑，只把请求转成 `core` 调用 |
| **database** | `database/store.py` | SQLite 持久化：建表、会话 CRUD、消息追加、取历史、统计 | 不组装模型消息（由 memory 负责），不判断模型可用性 |
| **memory** | `memory/context.py` | 把「聊天记录 + 人设」翻译成模型可用的 `ChatMessage` 列表 | 不做摘要（v0.2），不做向量检索（v0.5） |
| **agents** | `agents/persona.py`、`agents/__init__.py` | 人设与模式提示词（产品资产，与厂商无关）；模式元数据 `MODES` | v0.1 不做任务规划、不做步骤执行 |
| **tools** | `tools/__init__.py` | 工具契约先行：`ToolSpec` / `ToolRegistry` / `catalog()` | `build_registry()` 在 v0.1 返回**空注册表**——故意不加任何工具，让 Agent 模式如实承认「我做不到」 |

依赖方向是单向的：`main → api → core → {store, router, memory, agents, tools}`。反向依赖不存在——`core` 里没有任何一处 import `fastapi`。

### 3.1 前端各模块职责

| 模块 | 文件 | 职责 |
| --- | --- | --- |
| 入口 | `src/main.js` | 启动流程：**先 `startRouter(show)` 渲染外壳（导航、空状态立刻可见），再 `loadMeta()` / `refreshConversations()` 加载数据**；监听 `paopao:conversations-changed` 刷新侧边栏；`retryConnection()` 供状态栏「点击重试」调用 |
| 接口客户端 | `src/lib/api.js` | 封装全部 HTTP 调用；`request()` 内置 **15 秒超时**（`AbortController` + `window.setTimeout`，与调用方传入的 `signal` 用 `AbortSignal.any` 合并）；`streamChat()` 是 SSE 解析器（`getReader` + 按 `\n\n` 切分 + 只取 `data:` 行）；`BASE` 为空，因为前后端同源 |
| 路由 | `src/lib/router.js` | 极简 **hash** 路由（`#/chat`、`#/agent`、`#/memory`、`#/settings`）。选 hash 而非 History API 的原因：静态文件由 `StaticFiles` 托管，没有服务端重写规则，hash 刷新永远不会 404 |
| 状态 | `src/lib/store.js` | 可变对象 `state` + `subscribe()` 订阅，不引入状态库；`model` / `temperature` / `sidebar` 三个偏好持久化到 `localStorage`；后端连接状态用 **`metaLoaded` 与 `metaError`** 两个字段表达（`meta` 为 null 且两者分别为 false/null 时即「正在连接」） |
| Markdown | `src/lib/markdown.js` | 零依赖渲染器：代码块、标题、有序/无序/任务列表、引用、分隔线、表格、行内代码、粗体、斜体、删除线、链接与裸链接。**安全策略：先 `escapeHtml()` 转义全部输入，再插入自己生成的标签**，所以模型即使输出 `<script>` 也只会被当文本显示 |
| 提示条 | `src/lib/toast.js` | 轻量 toast（`toastError` 停留 6.5 秒） |
| 侧边栏 | `src/components/sidebar.js` | 四项导航（对话 / Agent·预览 / 记忆 / 设置）、会话列表与删除、模型选择器（未配置的模型 `disabled` 并标注「未配置密钥」）、连接状态。状态栏分档渲染：`已连接 · N 个模型可用`（N 只计真实模型）/ `仅离线自检模型可用` / `没有可用模型` / `未连接 · 点击重试`（可点击，`title` 显示具体原因）/ `正在连接…` |
| 消息 | `src/components/message.js` | 消息气泡；用户用 🙋，助手用 `brand/logo-mark.svg`；**推理模型的思考过程用原生 `<details class="reasoning">` 折叠渲染**（流式时带 `open`，标题「正在深度思考…」；结束后自动收起，标题变「深度思考过程」）；流式中只更新气泡 `innerHTML`，不整条重绘；既无正文也无思考时显示思考动画，有正文时尾部加光标 |
| 输入框 | `src/components/composer.js` | 自适应高度（上限 200 px）、Enter 发送、Shift+Enter 换行（`isComposing` 时让输入法优先）、流式期间显示「停止」按钮 |
| 视图 | `src/app/{chat,agent}/view.js` | `createThreadView()` 是对话与 Agent 共用的线程视图：发送、SSE 事件分发（`meta` / `reasoning` / `delta` / `done` / `error`）、`requestAnimationFrame` 节流渲染、错误与中止处理 |
| 视图 | `src/app/memory/view.js` | 记忆页：真实调用 `/api/memory/stats` 展示会话数、消息数、数据库路径、上下文保留条数、首末消息时间，并说明 v0.2 / v0.3 / v0.5 的演进方向 |
| 视图 | `src/app/settings/view.js` | 设置页：temperature 滑杆（0–2）、当前模型、各供应商「已配置 / 未配置」徽标与 `base_url`、服务状态（来自 `/api/health`）、接口一览、安全提醒 |
| 视图 | `src/app/memory/view.js` | 记忆页：真实调用 `/api/memory/stats` 展示会话数、消息数、数据库路径、上下文保留条数、首末消息时间，并说明 v0.2 / v0.3 / v0.5 的演进方向 |
| 视图 | `src/app/settings/view.js` | 设置页：temperature 滑杆（0–2）、当前模型、各供应商「已配置 / 未配置」徽标与 `base_url`、服务状态（来自 `/api/health`）、接口一览、安全提醒 |

---

## 4. 关键设计决策

### 4.1 为什么要把模型层抽象成 `BaseLLM`

`services/llm/base.py` 的注释写得很直白：paopaoAI 的核心竞争力不是「比 DeepSeek 更聪明」，而是把不同的大脑接进同一套产品系统。

具体收益：

1. **换厂商不动上层。** `core.PaopaoAI` 只调用 `provider.stream(messages, model=...)`，不关心对方是 HTTP、是 SDK、还是本地进程。实测证据：`core.py` 里没有一个 `deepseek` 字样。
2. **失败被统一翻译。** `OpenAICompatibleLLM._explain()` 把 401 / 402 / 429 / 5xx 统一成带中文说明的 `LLMError`，前端只需要认识一种错误形态。
3. **能力探测是数据不是分支。** `BaseLLM.configured` 与 `ModelSpec` 让前端能直接渲染「这个模型能不能用」，不需要 `if provider == 'deepseek'` 这类硬编码。
4. **离线可测。** `MockLLM` 继承同一个基类，于是「前端 → 后端 → 流式 → 落库」这条链路在没有任何 Key 的情况下也能被真实验证。

代价是**多了一层间接**：加一个供应商要写一个类并注册。这个成本被明确接受。

### 4.2 为什么用 OpenAI 兼容协议统一 DeepSeek 与 Qwen

两家都提供 OpenAI 兼容端点（DeepSeek 官方 API、Qwen 走 DashScope 兼容模式 `https://dashscope.aliyuncs.com/compatible-mode/v1`）。于是：

- 只依赖官方 `openai` 包，**不需要为每家写 HTTP 客户端**，也不用装 DashScope SDK。
- 流式解析逻辑只写一次，落在 `OpenAICompatibleLLM.stream()`；子类通常只覆盖 `models()`。
- 未来的 GPT / 本地 vLLM / Ollama（同样提供兼容端点）可以**零成本继承**。

差异用**声明式**处理，而不是分支：`no_temperature_markers = ("reasoner",)` 让 `deepseek-reasoner` 自动跳过 `temperature` 参数（推理模型传了会 400）。

风险与应对：兼容模式的行为可能与官方 SDK 有细微差别。当前代码的兜底是 `_explain()`——任何异常都会被翻译成可读的 `LLMError`，而不是抛出裸异常。

### 4.3 为什么用 SSE 而不是 WebSocket

| 维度 | SSE（当前选择） | WebSocket |
| --- | --- | --- |
| 通信方向 | 服务端→客户端单向即可满足流式 | 双向，但 v0.1 用不上 |
| 协议成本 | 就是 HTTP POST，浏览器用 `fetch` + `ReadableStream` 即可消费 | 需要握手、心跳、重连、消息分帧约定 |
| 调试 | `curl -N` 就能看到逐条事件 | 需要专用客户端 |
| 部署 | 与普通 HTTP 同端口、同中间件、同 CORS 配置 | 部分代理/网关需额外配置 |
| 中断语义 | 客户端断开即取消请求，服务端捕获 `CancelledError` | 需要自己定义取消消息 |

关键理由：**v0.1 的需求是「单向、逐字吐字」，SSE 用最少的协议成本满足它。** 并且 SSE 的路由就是 `POST /api/chat/stream` → `StreamingResponse`，与普通接口共用同一套 Pydantic 校验。

为让逐字输出不被缓冲，响应头显式设置：

```python
SSE_HEADERS = {
    "Cache-Control": "no-cache, no-transform",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no",   # 防止反向代理缓冲
}
```

当未来需要「执行中实时双向交互」（Agent 中途提问、人工确认工具调用）时再评估 WebSocket——那属于 v0.4 的决策，本文不预先假设。

### 4.4 为什么用 SQLite

| 理由 | 说明 |
| --- | --- |
| 零依赖 | Python 标准库自带 `sqlite3`，不需要数据库服务、不需要连接串、不需要 Docker |
| 单用户场景刚好 | 目标用户就是一个人，一台机器；没有并发写入压力 |
| 文件即数据 | `apps/api/data/paopao.db` 拷贝走就是完整备份，删除即彻底清除 |
| 打开 WAL | `PRAGMA journal_mode=WAL`，允许读写并发，为后续可能的多进程读取留余地 |
| 顺手解决外键 | `PRAGMA foreign_keys=ON` + `ON DELETE CASCADE`，删会话自动清消息 |

线程安全用的是 `threading.RLock` 而不是「单连接假设」：FastAPI 的流式响应可能跑在线程池里，单用户场景下这把锁的开销可以忽略。连接创建时带 `check_same_thread=False`。

**不选 Postgres** 的理由是它会立刻引入运维负担，而 v0.1 连多用户都没有；**不选纯 JSON 文件**的理由是并发写会损坏、且无法高效查询与分页。

### 4.5 为什么前端零构建（无 npm、无打包器）

| 理由 | 说明 |
| --- | --- |
| 降低上手门槛 | 使用者的第一步是「填个 Key 就能聊」，而不是「先装 Node.js、再 `npm install`」 |
| 单进程交付 | `main.py` 把 `apps/web` 直接挂成 `StaticFiles`，**前后端同源同端口**，没有跨域、没有反代、没有 CORS 预检失败 |
| 依赖越少越不容易烂 | v0.1 的界面复杂度用原生 ES Module 完全够；打包器带来的抽象成本此刻是负债 |
| 与「泡泡」理念一致 | 轻量是产品主张，前端形态也该体现它 |

实现细节：静态目录**必须在所有 `/api` 路由之后挂载**，否则 `mount("/")` 会吃掉 `/api/*`：

```python
app.include_router(system.router)
app.include_router(models.router)
app.include_router(conversations.router)
app.include_router(chat.router)

if WEB_DIR.is_dir():                       # 必须最后挂载
    app.mount("/", StaticFiles(directory=WEB_DIR, html=True), name="web")
```

CORS 中间件仍然存在（`allow_origins=["*"]`，`allow_credentials=False`），用途是允许开发者把静态页面放到别的端口或别的工具里调试；因为不携带凭证，通配源在这里是可接受的选择。

### 4.6 Windows 专属陷阱：`.js` 的 `Content-Type` 决定前端生死

这是本项目**最隐蔽、最贵**的一个坑，值得单独成节——因为它同时满足三个条件：只在真实浏览器里暴露、只在 Windows 上出现、所有自动化测试都是绿的。

#### 4.6.1 故障现象

页面一直卡在侧边栏的「正在连接…」，界面完全不动：没有导航、没有会话列表、没有报错弹窗，**控制台也没有任何红色错误**。

#### 4.6.2 根因链条

| 步 | 发生的事 |
| --- | --- |
| 1 | Windows 注册表 `HKEY_CLASSES_ROOT\.js` 的 `Content Type` 被写成 `text/plain` |
| 2 | Python 的 `mimetypes.guess_type('x.js')` **会读注册表**，于是返回 `text/plain`（同一个环境里 `x.mjs` 反而正常返回 `text/javascript`） |
| 3 | FastAPI 的 `StaticFiles` 直接把这个值当作响应的 `Content-Type`，于是 `/src/main.js` 以 `text/plain` 返回 |
| 4 | 浏览器拒绝把非 JavaScript 类型的响应当作 ES Module 执行，而且**不会去解析它的 `import`** |
| 5 | 现象定格：服务端日志里只有 `main.js` 被下载（HTTP 200），之后的 12 个模块和 `/api/meta` 请求**全部消失**，页面停在静态 HTML 上 |

#### 4.6.3 为什么小看它会被反咬：测试全绿

Node 与 jsdom 都是**按文件路径直接 `import`** 模块，**完全不校验 HTTP 的 `Content-Type`**。所以任何基于 jsdom 的前端自动化测试都不会发现这个缺陷——它只在真实浏览器 + Windows 的组合下暴露。

本机实测（Windows 11 + 项目虚拟环境里的 Python 3.12.14）可以直接复现前两步：

```powershell
python -c "import mimetypes; print(mimetypes.guess_type('x.js')); print(mimetypes.guess_type('x.mjs'))"
# 故障机器上的输出：
# ('text/plain', None)
# ('text/javascript', None)
```

#### 4.6.4 修复（`apps/api/app/main.py`，必须在挂载 `StaticFiles` **之前**执行）

```python
import mimetypes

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
```

`strict=True` 把类型写进 `guess_type(strict=True)` 优先读取的映射表（`_types_map`），从而覆盖 Python 从注册表推断出的结果——同一个 Python 进程里验证：

```python
import mimetypes
mimetypes.guess_type("x.js")                          # ('text/plain', None)   ← 故障
mimetypes.add_type("text/javascript", ".js", strict=True)
mimetypes.guess_type("x.js")                          # ('text/javascript', None) ← 已修正
```

这段代码位于 `main.py` 的模块顶层，执行时机早于该文件末尾的 `app.mount("/", StaticFiles(...))`。

#### 4.6.5 回归防护：`scripts/check-module-graph.mjs`

纯 Node、零依赖，**复刻浏览器的判定规则**：从 `/src/main.js` 出发递归跟随 `import`，并在每一步校验响应的 MIME 是否匹配 `^(text|application)/(java|ecma)script$`；一旦不匹配就**就此停住**（精确模拟浏览器行为，不继续递归）。

```powershell
# 先启动后端，然后在项目根目录执行
node scripts/check-module-graph.mjs
node scripts/check-module-graph.mjs http://127.0.0.1:8000   # 显式指定基地址
```

退出码 `0` 表示整棵依赖树的 MIME 与路径全部正确，`1` 表示有问题（并会打印修复位置提示）。退出码可直接用于 CI 门禁。

> 💡 **实现细节（这里踩过一次坑）**：脚本刻意**不调用** `process.exit()`，并对每个请求发送
> `Connection: close`，让事件循环自然结束。早期版本递归 `fetch` 之后直接 `process.exit(0)`，
> 与 undici 的 keep-alive 句柄拆卸发生竞态，触发 libuv 断言
> （`Assertion failed: !(handle->flags & UV_HANDLE_CLOSING) ... src\win\async.c, line 94`），
> 退出码变成 `-1073740791`（`0xC0000409`）——**成功却报崩溃**，这样的门禁形同虚设。
> 已修复并实测：成功 `0`、失败 `1`。

**修复前后对比**（同一台 Windows 机器、同一个后端）：

| 场景 | 脚本输出 | 退出码 | 浏览器实际表现 |
| --- | --- | --- | --- |
| 修复前（`/src/main.js` 返回 `text/plain`） | `自 /src/main.js 出发，成功加载 1 个模块` + `Content-Type "text/plain" 不是 JavaScript 类型` | `1` | 停在静态 HTML，卡在「正在连接…」 |
| 修复后 | `通过校验的模块：13 个` + `✅ 依赖树的 MIME 与路径全部正确` | `0` | 导航、会话列表、模型切换器全部正常 |

> 注意这个计数的语义：脚本在两处使用 `visited.size`，而 `visited` 在**发起请求时**就已记录 URL。所以在 MIME 失败的那条路径上，计数等于「入口模块 + 已经成功展开的模块」，**不是**「全部正确的模块数」。判断是否通过请以退出码与 `✅/❌` 行为准。
>
> 另一条边界：脚本遇到第一个 MIME 错误就停止递归，所以修复前的输出恰好是 `1`——这本身就是「整棵子树消失」的直接证据。
>
> 计数的含义：`13` 是**从入口可到达的模块数**（去重后），恰好等于当前文件结构：入口 1（`main.js`）+ `lib/` 5（api、router、store、markdown、toast）+ `components/` 3（sidebar、message、composer）+ `app/` 4（chat、agent、memory、settings）。新增或删除一个 `import` 会改变这个数字，请同步更新本节与 README 里的数字。

---

## 5. `class PaopaoAI`（`app/core.py`）

### 5.1 定位

`PaopaoAI` 就是**产品系统本身**。它持有四样东西，构成 paopaoAI 相对「裸模型 API」的全部增量：

```python
class PaopaoAI:
    history_limit = 40     # 一次回复最多保留的历史消息条数（v0.2 换成摘要压缩）

    def __init__(self, settings=None):
        self.settings = settings or get_settings()
        self.store   = ConversationStore(self.settings.database_path)  # 记忆的落点
        self.router  = build_router(self.settings)                     # 可替换的大脑
        self.memory  = ConversationMemory(self.store, history_limit=...)
        self.tools   = build_registry()                                # v0.1 为空
        self.started_at = time.time()
```

生命周期由 FastAPI 的 `lifespan` 管理：启动时 `bootstrap()`（建表、开 WAL），关闭时 `shutdown()`（关连接）。实例挂在 `app.state.core`，接口层通过 `request.app.state.core` 取用。

### 5.2 对外能力

| 方法 | 作用 |
| --- | --- |
| `bootstrap()` / `shutdown()` | 建库与关连接 |
| `health()` | 状态、产品名、版本、运行时长、默认模型、已配置模型列表 |
| `catalog()` | 模型目录 + 模式 + 工具 + 默认模型 + 配置公开视图（`/api/meta` 用） |
| `stream_reply(...)` | **核心**：产出 SSE 事件字典 |
| `reply(...)` | 非流式：消费 `stream_reply` 并把 delta 拼成完整回复（`/api/chat` 用） |

### 5.3 事件流协议（`stream_reply` 的执行顺序）

```
1. 校验消息非空 ──────────── 空 → 直接 yield error，结束（不落库）
2. router.resolve(model) ─── 解析失败 → yield error，结束
                              ★ 先解析模型再落库 ★
3. store.ensure_conversation(...)   无 id 则新建（标题取首条消息前 28 字）
4. store.add_message(role="user")   用户消息先落库
5. yield meta                       把会话 id / 标题 / 模型 / 供应商 / 模式推给前端
6. memory.build(conversation_id)    读最近 40 条（已含本轮提问）+ system 人设
7. provider.stream(...) 循环 ────── 每块 StreamChunk：
   │                                 kind == "reasoning" → thinking.append + yield reasoning
   │                                 kind == "content"   → collected.append + yield delta
   ├─ CancelledError ────────────── 客户端断开 → 落库已生成部分 → raise
   ├─ LLMError / 其他异常 ───────── 落库已生成部分 → yield error(含 partial) → 结束
   └─ 正常结束
8. store.add_message(role="assistant")  只落库 content（思考过程不入库）
9. yield done                       返回 message_id、完整内容、模型、reasoning、had_reasoning
```

三个容易被忽略的设计点：

1. **先解析模型再落库。** 如果模型不可用（没填 Key、模型名写错），用户消息根本不该进数据库——否则会话列表里会累积一堆「只有提问、永远没有回答」的僵尸会话。解析成功后用户消息才落库，`resolve()` 抛出的 `UnknownModelError` / `ProviderNotConfigured` 都被统一转换成 SSE `error` 事件。
2. **用户消息先落库，再组装上下文。** `ConversationMemory.build()` 因此天然包含本轮提问，不需要在 memory 里额外拼接一次——避免重复。
3. **中断也要落库。** 见第 11 节。

### 5.4 思考过程（reasoning）为什么不入库

`stream_reply()` 用两个列表分别累积两条流：

```python
collected: list[str] = []   # 正文 → 落库、进上下文
thinking:  list[str] = []   # 思考过程 → 只发给前端展示
```

| 决策 | 理由 |
| --- | --- |
| 思考过程**不写入** `messages` 表 | 与主流产品一致：思考是过程性信息，不是回答的一部分 |
| 思考过程**不参与**后续轮次上下文 | `memory.build()` 只读数据库，思考不在库里，因此天然不会被带回模型；省 token，也避免模型被自己上一轮的草稿干扰 |
| 思考过程仍出现在 `done` 事件里 | 前端若因节流丢帧、或页面重连后重新渲染，可以用 `done.reasoning` 一次校正完整文本 |

---

## 6. SSE 事件协议

传输格式：每个事件一行 `data: ` + 单行 JSON + 空行，`ensure_ascii=False`（中文不转义），媒体类型 `text/event-stream`。

事件共 **五种**：`meta` / `reasoning` / `delta` / `done` / `error`。

```
data: {"event":"meta","conversation_id":"...","title":"...","model":"deepseek-chat",...}

data: {"event":"reasoning","text":"我们"}

data: {"event":"reasoning","text":"先分析一下"}

data: {"event":"delta","text":"你好"}

data: {"event":"delta","text":"，有什么"}

data: {"event":"done","conversation_id":"...","message_id":42,"content":"...","model":"deepseek-chat","reasoning":"我们先分析一下...","had_reasoning":true}
```

> 用 `deepseek-chat` 或 `paopao-mock` 之外的纯对话模型时，`reasoning` 事件不会出现，`done.had_reasoning` 为 `false`。

### 6.1 事件字段表

| 事件 | 字段 | 类型 | 含义 |
| --- | --- | --- | --- |
| **meta** | `event` | string | 固定 `"meta"` |
| | `conversation_id` | string | 会话 id（12 位十六进制）。新会话在此事件中首次出现，前端必须记住 |
| | `title` | string | 会话标题（新建时取首条消息前 28 字，超出加 `…`） |
| | `model` | string | 实际使用的模型 id，例如 `deepseek-chat` |
| | `model_label` | string | 模型显示名，例如 `DeepSeek Chat` |
| | `provider` | string | 供应商 id，例如 `deepseek` |
| | `provider_label` | string | 供应商显示名，例如 `DeepSeek` |
| | `mode` | string | `chat` 或 `agent`，回显本次请求的模式 |
| | `is_new_conversation` | bool | 是否为本次新建（前端可据此刷新侧边栏列表） |
| **reasoning** | `event` | string | 固定 `"reasoning"` |
| | `text` | string | 本次新增的**思考过程**增量。推理模型（`deepseek-reasoner`）先吐它，再吐 `delta` |
| **delta** | `event` | string | 固定 `"delta"` |
| | `text` | string | 本次新增的**正文**增量，前端直接追加渲染即可 |
| **done** | `event` | string | 固定 `"done"` |
| | `conversation_id` | string | 会话 id |
| | `message_id` | int | 助手消息在 `messages` 表里的自增主键 |
| | `content` | string | 完整正文（等于所有 `delta` 拼接），用于校正前端渲染 |
| | `model` | string | 实际使用的模型 id |
| | `reasoning` | string | 完整思考文本（等于所有 `reasoning` 拼接）；无思考时为 `""`。**不落库** |
| | `had_reasoning` | bool | 本轮是否产生过思考过程；前端可据此决定是否渲染折叠区 |
| **error** | `event` | string | 固定 `"error"` |
| | `message` | string | 面向用户的中文错误说明 |
| | `partial` | string | 出错前已生成的**正文**部分（可能为 `""`）；仅在流中途出错时出现 |
| | `conversation_id` | string | 出错时所属会话 id；仅在**已落库之后**才出现（模型解析阶段失败没有此字段） |

> `reasoning` 与 `delta` 是**两条独立的增量流**，前端必须分别累加（`message.reasoning` 与 `message.content`），不可以拼进同一个字符串。事件顺序上，同一轮里 `reasoning` 段总是出现在 `delta` 段之前，但协议不保证「绝无交错」——按事件类型分发即可，不要依赖位置。

### 6.2 终止语义

| 情况 | 事件序列 | 是否落库 |
| --- | --- | --- |
| 正常完成（对话模型） | `meta` → `delta`×N → `done`（`had_reasoning=false`） | 用户消息 + 助手完整回复 |
| 正常完成（推理模型） | `meta` → `reasoning`×N → `delta`×M → `done`（`had_reasoning=true`） | 用户消息 + 助手完整正文（**思考过程不入库**） |
| 消息为空 | `error` | 否 |
| 模型未配置 / 模型名错误 | `error` | 否（此时尚未落库） |
| 供应商调用失败（401/402/429/5xx/网络） | `meta` → (`reasoning`/`delta`)×M → `error`（带 `partial`） | 用户消息 + 助手部分正文（带未完成标记） |
| 其他未预期异常 | `meta` → (`reasoning`/`delta`)×M → `error`（带 `partial`） | 同上 |
| 客户端断开 / 用户点停止 | 无（连接已断） | 用户消息 + 助手部分正文（带未完成标记） |

**前端实现约定**：把 `meta` 视为「本轮开始」，`done` 或 `error` 视为「本轮结束」，两者之间的 `reasoning` 与 `delta` 分别追加；收到 `error` 时若有 `partial` 应先渲染它再显示错误提示。不要假设一定有 `done`。流中途报错时，已收到的思考过程**只留在界面上**，不会被写入数据库。

### 6.3 前端实际是怎么消费这条流的

| 环节 | 实现 | 位置 |
| --- | --- | --- |
| 发起 | `fetch('/api/chat/stream')` + `AbortController`（「停止」按钮即 `abort()`） | `src/lib/api.js`、`src/components/composer.js` |
| 解析 | `response.body.getReader()` + `TextDecoder`，按 `\n\n` 切分，只取 `data:` 行后 `JSON.parse`；单个片段解析失败会被忽略，不中断整条流 | `src/lib/api.js` 的 `streamChat()` |
| 分发 | `for await (const event of streamChat(...))`，按 `event.event` 分支处理 | `src/app/chat/view.js` |
| 思考过程 | `reasoning` 追加到 `assistantMessage.reasoning`；`message.js` 把它渲染成 `<details class="reasoning" open>`，流式标题「正在深度思考…」 | `src/app/chat/view.js`、`src/components/message.js` |
| 正文 | `delta` 追加到 `assistantMessage.content` | `src/app/chat/view.js` |
| 收尾校正 | `done` 时用 `event.content` 覆盖正文、`event.reasoning` 覆盖思考文本（若存在），并把 `assistantMessage.streaming = false`，此时 `<details>` 自动收起、标题变「深度思考过程」 | `src/app/chat/view.js`、`src/components/message.js` |
| 渲染节流 | 流式期间用 `requestAnimationFrame` 把重绘压到每帧一次，避免长回复反复解析 Markdown；排队的帧按消息「当前」的 `streaming` 状态渲染，`done` 后不会被旧帧插回光标 | `src/app/chat/view.js` 的 `scheduleStreamingRender()` / `finishStreaming()` |
| 收尾 | `finally` 里重置 `streaming`、恢复输入框、派发 `paopao:conversations-changed` 事件触发侧边栏刷新 | `src/app/chat/view.js`、`src/main.js` |
| 兜底 | `AbortError` 不视为失败（用户主动停止）；回复为空时显示「（模型没有返回内容）」 | `src/app/chat/view.js` |

---

## 7. HTTP 接口清单

全部接口定义在 `apps/api/app/api/`，与代码逐条对应。

| 方法 | 路径 | 所在文件 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/health` | `system.py` | 健康状态：status、product、tagline、version、uptime_seconds、default_model、configured_models |
| GET | `/api/memory/stats` | `system.py` | 记忆统计：history_limit、conversations、messages、首末消息时间、数据库路径 |
| GET | `/api/models` | `models.py` | 模型目录：`default_model` + `models[]`（含 `configured` 标记，供模型切换器使用） |
| GET | `/api/meta` | `models.py` | 前端启动所需全部元信息：models、modes、tools、default_model、settings |
| GET | `/api/conversations` | `conversations.py` | 会话列表，按 `updated_at` 倒序，最多 100 条，含 `message_count` |
| POST | `/api/conversations` | `conversations.py` | 新建空会话；`model` 留空则用服务端默认模型；返回 201 |
| GET | `/api/conversations/{conversation_id}` | `conversations.py` | 会话详情 + 全部消息；不存在返回 404 |
| PATCH | `/api/conversations/{conversation_id}` | `conversations.py` | 重命名；不存在返回 404 |
| DELETE | `/api/conversations/{conversation_id}` | `conversations.py` | 删除会话（消息级联删除）；不存在返回 404 |
| POST | `/api/chat/stream` | `chat.py` | **流式对话（SSE）**，返回 `text/event-stream` |
| POST | `/api/chat` | `chat.py` | 非流式对话，返回 `ChatResponse`，便于在 `/docs` 里调试 |
| GET | `/` 及任意静态路径 | `main.py` | 托管 `apps/web` 静态前端（`html=True`），**最后挂载** |
| GET | `/docs`、`/redoc`、`/openapi.json` | FastAPI 内置 | 交互式接口文档，可直接测非流式接口 |

### 7.1 请求体

`POST /api/chat/stream` 与 `POST /api/chat` 共用 `ChatRequest`：

| 字段 | 类型 | 必填 | 约束 | 说明 |
| --- | --- | --- | --- | --- |
| `message` | string | ✅ | 至少 1 个字符 | 用户这一轮说的话 |
| `conversation_id` | string \| null | ❌ | — | 续聊时带上；为空则新建会话 |
| `model` | string \| null | ❌ | 必须是模型目录里的 id | 留空则用服务端默认模型 |
| `mode` | `"chat"` \| `"agent"` | ❌ | 默认 `chat` | chat=对话模式，agent=Agent 模式 |
| `temperature` | float | ❌ | 0.0 ~ 2.0，默认 0.7 | 推理模型（`deepseek-reasoner`）会自动忽略它 |

`ChatResponse`（非流式）：`ok`、`answer`、`error`、`partial`、`conversation_id`。

### 7.2 调用示例

```powershell
# 健康检查
curl.exe http://127.0.0.1:8000/api/health

# 看当前有哪些模型可用
curl.exe http://127.0.0.1:8000/api/models

# 非流式对话（无需 Key，用离线自检模型）
curl.exe -X POST http://127.0.0.1:8000/api/chat `
  -H "Content-Type: application/json" `
  -d "{\"message\":\"你好\",\"model\":\"paopao-mock\"}"

# 流式对话：-N 关闭缓冲，逐条看到 SSE 事件
curl.exe -N -X POST http://127.0.0.1:8000/api/chat/stream `
  -H "Content-Type: application/json" `
  -d "{\"message\":\"介绍一下你自己\"}"
```

---

## 8. 数据表结构

数据库文件：`apps/api/data/paopao.db`（路径可用 `PAOPAO_DATABASE` 覆盖）。建表语句在 `database/store.py` 的 `SCHEMA`，`CREATE TABLE IF NOT EXISTS` 幂等，首次启动自动创建。

### 8.1 `conversations`

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| `id` | TEXT | PRIMARY KEY | 12 位十六进制（`uuid4().hex[:12]`） |
| `title` | TEXT | NOT NULL | 会话标题；新建时取首条消息前 28 字，无内容则 `新对话` |
| `model` | TEXT | NOT NULL | 创建时选定的模型 id（仅作记录，续聊时以请求里的 `model` 为准） |
| `created_at` | TEXT | NOT NULL | UTC ISO 8601，精确到秒 |
| `updated_at` | TEXT | NOT NULL | 每次新增消息、重命名都会刷新；列表按它倒序 |

### 8.2 `messages`

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT | 全局自增，同时决定消息顺序 |
| `conversation_id` | TEXT | NOT NULL，`REFERENCES conversations(id) ON DELETE CASCADE` | 所属会话；删会话自动清消息 |
| `role` | TEXT | NOT NULL | `user` 或 `assistant`（`system` 人设不落库，运行时生成） |
| `content` | TEXT | NOT NULL | 消息正文。中断的回复会追加 `> ⚠️ 该回复因中断/报错而未完成。` |
| `model` | TEXT | 可空 | 助手消息记录实际使用的模型；用户消息为 NULL |
| `created_at` | TEXT | NOT NULL | UTC ISO 8601，精确到秒 |

### 8.3 索引

| 索引 | 字段 | 用途 |
| --- | --- | --- |
| `idx_messages_conversation` | `messages(conversation_id, id)` | 取某会话的消息、取最近 N 条历史 |
| `idx_conversations_updated` | `conversations(updated_at DESC)` | 会话列表倒序 |

### 8.4 连接与并发

| 项 | 值 | 理由 |
| --- | --- | --- |
| `check_same_thread=False` | 开启 | 流式响应可能在线程池线程中访问连接 |
| `PRAGMA journal_mode=WAL` | 开启 | 读写并发，为后续单机多进程读取留余地 |
| `PRAGMA foreign_keys=ON` | 开启 | 让 `ON DELETE CASCADE` 真正生效（SQLite 默认关闭） |
| `threading.RLock` | 所有读写加锁 | 单用户场景开销可忽略；可重入，允许嵌套调用 |

---

## 9. 如何新增一个模型供应商

以新增「GPT」为例，共 3 步，**不需要修改 `core.py`、`api/`、`memory/` 或前端**。

**第 1 步：在 `apps/api/app/services/llm/` 下新建文件**（例如 `openai_gpt.py`）。若供应商兼容 OpenAI 协议，直接继承 `OpenAICompatibleLLM`，通常只需声明 `models()`：

```python
from typing import Sequence
from .base import ModelSpec, OpenAICompatibleLLM

class GPTLLM(OpenAICompatibleLLM):
    provider = "openai"           # 唯一标识，会出现在 meta 事件与前端
    provider_label = "OpenAI"     # 给人看的名字

    def models(self) -> Sequence[ModelSpec]:
        return (
            ModelSpec(
                id="gpt-4o",
                label="GPT-4o",
                provider=self.provider,
                description="通用多模态对话",
                context_window=128_000,
            ),
        )
```

如果是**不兼容 OpenAI 协议**的供应商（自研 HTTP、本地进程、gRPC），则继承 `BaseLLM` 并实现两个抽象成员：

| 成员 | 类型 | 要求 |
| --- | --- | --- |
| `models()` | 方法 | 返回本供应商的 `ModelSpec` 序列 |
| `stream(messages, *, model, temperature=0.7, max_tokens=None)` | async generator | 逐块 `yield` **`StreamChunk`**（不是裸 `str`）：正文用 `StreamChunk("content", text)`，思考过程用 `StreamChunk("reasoning", text)` |
| `configured` | property（可覆盖） | 默认 `bool(self.api_key)`；本地模型可覆盖为恒 `True`（参考 `MockLLM`） |

`BaseLLM.complete()` 已经实现好：它只拼接 `chunk.is_content` 的片段，**忽略思考过程**，所以继承了 `OpenAICompatibleLLM` 的供应商只要正确处理 `delta.reasoning_content` 就自动拥有「思考 / 正文分流」能力。非 OpenAI 协议的实现若也要支持思考过程，只需按同样约定 `yield` 不同 `kind` 的 `StreamChunk`，上层（`core.stream_reply()`）与前端无需任何改动。

失败时请抛 `LLMError` 或其子类（`ProviderNotConfigured` / `UnknownModelError`），上层会自动转成 SSE `error` 事件。

**第 2 步：在 `apps/api/app/services/llm/__init__.py` 的 `build_router()` 里注册实例：**

```python
providers: list[BaseLLM] = [
    DeepSeekLLM(api_key=settings.deepseek_api_key, base_url=settings.deepseek_base_url, timeout=settings.request_timeout),
    QwenLLM(api_key=settings.qwen_api_key, base_url=settings.qwen_base_url, timeout=settings.request_timeout),
    GPTLLM(api_key=settings.openai_api_key, base_url=settings.openai_base_url, timeout=settings.request_timeout),  # 新增
]
```

**第 3 步：在 `apps/api/app/config.py` 的 `Settings` 与 `get_settings()`、以及 `.env.example` 里加上对应配置项。**

完成后：

- `GET /api/models` 会自动出现新模型及 `configured` 状态；
- 前端模型切换器无需改动即可选到它；
- `PAOPAO_DEFAULT_MODEL=gpt-4o` 可把它设为默认。

注意：`ModelRouter.__init__` 用 `{p.provider: p for p in providers}` 建表——**`provider` 字符串必须全局唯一**，重名会静默覆盖。

---

## 10. 当前实现状态与已知缺口

| 项 | 状态 |
| --- | --- |
| 后端全部接口 | ✅ 已实现 |
| SSE 流式 + 中断落库 | ✅ 已实现 |
| SSE `reasoning` 事件与思考过程折叠展示 | ✅ 已实现（`StreamChunk` + `<details class="reasoning">`） |
| SQLite 持久化 | ✅ 已实现 |
| DeepSeek / Qwen / Mock 供应商 | ✅ 已实现 |
| Windows `.js` MIME 修正 | ✅ 已实现（`main.py` 顶部 `mimetypes.add_type`） |
| 前端依赖树 MIME 自检脚本 | ✅ 已实现（`scripts/check-module-graph.mjs`，纯 Node 零依赖） |
| 前端启动健壮性（先渲染外壳 / 15 秒超时 / 状态栏三态 + 点击重试） | ✅ 已实现 |
| CSS `[hidden]` 兜底规则 | ✅ 已实现（`styles.css` 第 64 行） |
| 前端页面 `index.html` + `assets/styles.css` | ✅ 已实现 |
| 前端交互（`src/`：api / router / store / markdown / toast / components / 四个视图） | ✅ 已实现 |
| 界面内模型切换（侧边栏下拉框，偏好存 localStorage） | ✅ 已实现 |
| `assets/app-icon.ico`（设计稿 App 图标的多尺寸版） | ✅ 已落地，favicon / Electron 窗口 / 桌面快捷方式共用 |
| GPT 供应商 | ❌ 规划中（v0.2） |
| 本地模型供应商 | ❌ 规划中 |
| 工具注册表 | ✅ 已实现但为空（v0.1 刻意如此） |
| Agent 任务规划器 / 执行器 | ❌ 规划中（v0.4） |
| 文件上传 / 联网搜索 | ❌ 规划中（v0.3） |
| MCP | ❌ 规划中（v0.5） |

> 注：Qwen 供应商代码已具备，但「模型切换」作为 v0.2 的正式交付项验收，因此 v0.1 的文档口径仍是 DeepSeek 为默认大脑。

---

## 11. 中断与错误处理策略

### 11.1 为什么先解析模型再落库

`stream_reply()` 的第 2 步是 `router.resolve(model)`，第 3 步才是落库。原因：

- 模型未配置或模型名写错是**客户端可修复的输入问题**，不该产生副作用。
- 若先落库再解析，每次失败都会在数据库里留下「只有提问、没有回答」的僵尸会话，污染会话列表与统计。
- 解析失败时 SSE 只有一条 `error` 事件，**不带 `conversation_id`**——因为此时确实还没有会话。前端据此可知无需刷新列表。

### 11.2 为什么客户端断开也要把已生成内容落库

```python
except asyncio.CancelledError:
    # 用户关掉页面 / 点了停止：把已经生成的部分存下来，别丢
    self._persist_partial(conversation["id"], collected, spec.id)
    raise
```

理由是**用户体验与成本**：

1. **已经付过费了。** 流式生成是逐 token 计费的。模型已经吐出的 800 字如果被丢掉，用户付了钱却什么也没留下。
2. **刷新后不该凭空消失。** 用户误关标签页、手机切走、网络抖动都可能触发断开。重新打开发现回复全没了，会让人不敢信任这个产品。
3. **不掩盖正常语义。** 部分内容会被追加一行标记：`> ⚠️ 该回复因中断/报错而未完成。`——用户清楚知道它不完整，不会误当成完整答案。

实现上，`_persist_partial()` 做了两层保护：内容为空（`strip()` 后）就直接返回，不写空消息；落库本身用 `except Exception: pass` 包住——**落库失败不能掩盖原始错误**，原始异常会照常向上传播。

### 11.3 三层错误隔离

| 层 | 位置 | 处理方式 |
| --- | --- | --- |
| 供应商层 | `OpenAICompatibleLLM.stream()` | `except Exception → raise self._explain(exc)`，把 401/402/429/5xx 翻译成中文 `LLMError` |
| 核心层 | `core.stream_reply()` | 捕获 `LLMError` 与兜底 `Exception`，落库部分内容后 yield `error`（带 `partial`）；`CancelledError` 单独处理（它继承自 `BaseException`，不会被 `except Exception` 捕获） |
| 接口层 | `api/chat.py` | 包住整个事件生成器，任何漏网异常编码成 `error` 事件，避免连接以「无任何说明地中断」收场 |

`chat.py` 里有一条关键注释，说明了取消路径为什么**不**在接口层处理：

> `CancelledError` 继承自 `BaseException`，客户端断开不会走到这里，而是由 core 负责把已生成的部分落库。

### 11.4 供应商错误的用户可见文案

| HTTP 状态 | 提示 |
| --- | --- |
| 401 | `{供应商} 鉴权失败（401）：API Key 无效或已撤销。` |
| 402 | `{供应商} 账户余额不足（402）。` |
| 429 | `{供应商} 触发限流（429），请稍后重试。` |
| ≥500 | `{供应商} 服务端错误（{status}），请稍后重试。` |
| 其他 | `{供应商} 调用失败：{原始异常}` |

未配置密钥时，`resolve()` 会额外给出可行的替代模型列表：

> `Qwen Plus 所属的 Qwen 尚未配置密钥。可改用：deepseek-chat、deepseek-reasoner、paopao-mock`

模型名不存在时则列出全部已知模型：

> `未知模型 'gpt-4o'。当前可用：deepseek-chat, deepseek-reasoner, paopao-mock, qwen-max, qwen-plus`

### 11.5 模型选择与降级策略（`ModelRouter`）

| 方法 | 行为 |
| --- | --- |
| `preferred_model()` | 优先用配置的默认模型，但**仅当它已配置**；否则从可用模型里挑一个，并把 `paopao-mock` 排到最后（真实模型优先）；一个都没有时仍返回配置值 |
| `configured_models()` | 列出所有 `provider.configured` 为真的模型 id |
| `resolve(model_id)` | 空值走 `preferred_model()`；未知模型抛 `UnknownModelError`；未配置抛 `ProviderNotConfigured`（附替代方案） |

这解释了「首次克隆、没填任何 Key」时的体验：默认模型 `deepseek-chat` 不可用，路由自动降级到 `paopao-mock`，界面依然能跑通完整链路并给出明确提示。

---

## 12. 前端注意事项

零构建前端没有框架兜底，也没有构建期检查，所以下面几条属于「必须知道，否则会写出看起来对、实际失效的代码」。

### 12.1 CSS 陷阱：`display` 会覆盖 HTML 的 `hidden` 属性

`hidden` 属性靠 UA 样式表里的 `[hidden] { display: none }` 生效。这条规则的**优先级极低**：任何作者样式表里写了 `display` 的选择器都会把它覆盖掉。而本项目里 `.btn`、`.badge`、`.empty` 都设置了 `display`，于是 `el.hidden = true` **完全不起作用**。

已经踩过的三个具体表现：

| 表现 | 涉及元素 |
| --- | --- |
| 回复结束后「停止」按钮一直显示 | `.btn` |
| 已有对话时首页空状态仍然叠在消息流上 | `.empty` |
| 切到非对话页（记忆 / 设置）后「对话模式」徽标不消失 | `.badge` |

修复是在 `apps/web/assets/styles.css` 的**顶部**（第 64 行）加一条兜底规则，位置必须早于所有组件样式，靠 `!important` 才能真正压住组件里的 `display`：

```css
/* 关键：UA 样式表用 [hidden] { display: none } 实现 hidden 属性，
   而任何设置了 display 的规则都会把它覆盖掉（.btn / .badge / .empty
   都设了 display）。加 !important 才能让 hidden 属性真正生效。 */
[hidden] { display: none !important; }
```

> 写新组件时不要在 JS 里改用 `style.display = 'none'` 绕过它——那会让「显示 / 隐藏」出现两套写法。统一用 `element.hidden`。

### 12.2 启动顺序：先把外壳渲染出来，再去请求数据

旧写法是 `startRouter(show)` 排在 `await api.meta()` 之后。一旦 `/api/meta` 挂起（后端在跑但没响应、被防火墙吞掉、代理劫持），`await` 永不返回，路由也就永不启动——界面永远停在 `index.html` 里的静态「正在连接…」，既不报错也没有重试入口。

现行顺序（`src/main.js` 的 `bootstrap()`）：

```javascript
// 先把外壳渲染出来。无论后端是否可用，都不应该停在一个不动的静态页面上。
startRouter(show);

await loadMeta();
show(currentRoute());
await refreshConversations();
```

配合三层保护：

| 层 | 实现 | 位置 |
| --- | --- | --- |
| 超时 | `request()` 默认 15 秒 `AbortController` 超时，超时抛「请求超时：15 秒内没有响应（/api/meta）」 | `src/lib/api.js` |
| 状态 | `metaLoaded` / `metaError` 两个字段；失败时 `meta` 置 `null`、`metaError` 记原因，并弹一次 9 秒的 toast | `src/lib/store.js`、`src/main.js` 的 `loadMeta()` |
| 重试 | 状态栏显示「未连接 · 点击重试」，点击调用 `onRetry → retryConnection()`（重新 `loadMeta()` + `refreshConversations()` + 重绘） | `src/components/sidebar.js`、`src/main.js` |

状态栏的完整分档（`sidebar.js` 的 `renderStatus()`）见第 3.1 节。

### 12.3 SSE 消费：两条增量流不可合并

`reasoning` 与 `delta` 必须分别累加到 `message.reasoning` 和 `message.content`。合并成一个字符串的后果是：正文里会混进大段思考过程，并且 `message.js` 的 `<details>` 折叠逻辑失效。`done` 事件同时带 `content` 与 `reasoning` 两个完整字段，是最终的校正来源（见第 6 节）。

**已知的交互细节**：`updateMessageNode()` 是通过整体重写 `innerHTML` 实现的，`<details>` 元素每次都被重建。因此流式期间**用户手动展开/收起的状态会被下一帧覆盖**（流式时始终 `open`，`done` 之后始终收起）。当前接受这个代价——它保证了「正在深度思考… → 深度思考过程」的标题与展开状态始终与流的状态一致。如果以后要支持「用户手动收起后不再自动展开」，需要改成复用 `<details>` 节点、只更新内部内容，而不是整块重写。

### 12.4 修改前端后必须做的事

| 场景 | 动作 |
| --- | --- |
| 新增 / 删除 `import` | 跑 `node scripts/check-module-graph.mjs`，确认模块数与退出码 |
| 改了 `assets/` 或 `src/` | `Ctrl + F5` 强制刷新（静态文件没有版本号，会被浏览器缓存） |
| 只改了后端 | 重启 uvicorn（`.py` 不会被浏览器缓存，但配置与模型目录在启动时确定） |
| 判定「页面卡住」是否属于 MIME 问题 | 看 `curl.exe -I http://127.0.0.1:8000/src/main.js` 返回的 `Content-Type`；不是 JavaScript 类型就是第 4.6 节的坑 |
