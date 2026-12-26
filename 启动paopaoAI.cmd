@echo off
rem ============================================================
rem  paopaoAI launcher
rem
rem  Kept pure ASCII on purpose: cmd.exe reads .cmd files byte by
rem  byte using the system ANSI codepage, so non-ASCII text here
rem  gets mis-parsed and commands are silently mangled.
rem  The Chinese messages come from the Python server banner,
rem  which writes straight to the console API and is unaffected.
rem ============================================================
setlocal
title paopaoAI
cd /d "%~dp0apps\api"

if not exist ".venv\Scripts\python.exe" goto :novenv

if not exist ".env" (
  copy /y "..\..\.env.example" ".env" >nul
  echo.
  echo   [SETUP] Created apps\api\.env from the template.
  echo   [SETUP] Fill in DEEPSEEK_API_KEY, save, then run this file again.
  echo.
  notepad ".env"
  pause
  exit /b 0
)

set "PAOPAO_OPEN_BROWSER=1"
if defined PAOPAO_OPEN_BROWSER_OVERRIDE set "PAOPAO_OPEN_BROWSER=%PAOPAO_OPEN_BROWSER_OVERRIDE%"

echo.
echo   Starting paopaoAI ...
echo   The browser will open automatically once the server is ready.
echo.
echo   Close this window to stop the server.
echo.

".venv\Scripts\python.exe" run.py

echo.
echo   paopaoAI has stopped.
pause >nul
exit /b 0

:novenv
echo.
echo   [ERROR] Virtual environment not found: apps\api\.venv
echo.
echo   See README.md, section "Quick Start", to create it.
echo.
echo   If the "python" command is not found either, install Python 3.11+
echo   from https://www.python.org/downloads/ and tick
echo   "Add python.exe to PATH" during setup.
echo.
pause
exit /b 1
