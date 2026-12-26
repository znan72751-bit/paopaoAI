@echo off
rem ============================================================
rem  paopaoAI 桌面版启动器
rem
rem  纯 ASCII：cmd.exe 按系统代码页逐字节读取批处理文件，
rem  中文会导致命令被撕碎（这个坑踩过一次）。
rem  中文界面信息由 Electron / Python 自己输出。
rem ============================================================
setlocal
title paopaoAI
cd /d "%~dp0"

rem 关键：如果这个变量存在，Electron 会退化成普通 Node，
rem require('electron') 只返回二进制路径，app 就是 undefined。
rem 从某些 Electron 应用（如某些 AI 客户端）的终端里启动时会带上它。
set "ELECTRON_RUN_AS_NODE="

set "ELECTRON=%~dp0desktop\node_modules\electron\dist\electron.exe"

if not exist "%ELECTRON%" (
  echo.
  echo   [ERROR] Electron runtime not found.
  echo.
  echo   Install it once with:
  echo       cd desktop
  echo       pnpm install
  echo.
  echo   Then run this file again.
  echo.
  pause
  exit /b 1
)

start "" "%ELECTRON%" "%~dp0desktop"
exit /b 0
