# paopaoAI 桌面版外壳

把 web 版包装成**双击即启的桌面应用**。这个目录只负责「外壳」，
界面与逻辑仍然在 `apps/web`，后端仍然在 `apps/api` —— 三者互不侵入。

## 它做了什么

1. 用 `apps/api/.venv` 里的 Python 启动 FastAPI 后端（固定端口 `8731`）
2. 显示启动画面，等端口真的能连上再切入界面（**不会白屏或显示「无法连接」**）
3. 退出时用 `taskkill /T` 回收后端进程树，不留孤儿
4. 记住窗口尺寸与位置（存在 Electron 的 userData 目录）
5. 外部链接交给系统浏览器打开
6. 单实例：重复启动只会聚焦已有窗口，不会再起一个后端

## 安装

```powershell
cd desktop
pnpm install
```

> **注意**：pnpm 默认会拦截 `postinstall` 脚本（供应链保护），
> Electron 的二进制就不会被下载。如果 `node_modules\electron\dist\electron.exe`
> 不存在，手动跑一次：
>
> ```powershell
> $env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
> node node_modules\electron\install.js
> ```

## 运行

双击项目根目录的 `启动paopaoAI桌面版.cmd`，或者：

```powershell
cd desktop
pnpm start
```

## 端口约定

| 端口 | 用途 |
| --- | --- |
| `8731` | 桌面应用内嵌的后端（可用 `PAOPAO_PORT` 覆盖） |
| `8000` | 手动 `python run.py` 起的开发服务 |

如果 `8731` 上已经有后端在跑（比如你自己起了一个），桌面版**会复用它**而不再启动第二个。

## 打包成安装包

```powershell
cd desktop
pnpm dist          # 出 NSIS 安装包 → dist\paopaoAI Setup 0.1.0.exe
pnpm dist:dir      # 只出免安装目录 → dist\win-unpacked
```

产物约 123 MB（含 47.7 MB 的自包含 Python 运行时）。

### 为什么要用 build-installer.mjs 而不是直接调 electron-builder

electron-builder 26 与 pnpm 11 不兼容：它在「收集 node_modules」时会按检测到的
包管理器跑 `<pm> list --json`，而 pnpm 11 的输出混了额外内容，解析直接抛
`No JSON content found in output`。

**但那一步对本应用毫无意义** —— 运行时不依赖任何 node 包（electron、
electron-builder、jsdom 全在 devDependencies），收集的结果本来就是「没有」。

脚本做的两件事：
1. 临时移开 `pnpm-lock.yaml` / `pnpm-workspace.yaml`，不走 PnpmNodeModulesCollector
2. 保证 npm 能被找到（desktop 里装了 npm 包，并把 `node_modules/.bin` 加进 PATH）。
   npm 那次尝试也会失败，但失败后 electron-builder 会**回退到手工遍历**，
   这时它正确发现「没有运行时依赖」，然后正常打包。

实测日志里能看到这个回退：
```
• searching for node modules  pm=npm
• searching for node modules  pm=traversal
• using manual traversal of node_modules to build dependency tree
```

脚本在 `finally` 里恢复标记文件，无论成败。

## 已知限制

- 目前是「源码目录 + Electron 运行时」的形态，还没有打成单文件安装包。
  要发给别人需要额外做 `electron-builder` 打包（尚未实现）。
- 未设置 `app.setAppUserModelId`，Windows 任务栏图标的归类可能不理想。
