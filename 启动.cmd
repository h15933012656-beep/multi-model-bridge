@echo off
chcp 65001 >nul
title Multi-Model Bridge
cd /d "%~dp0"

echo ========================================
echo   Multi-Model Bridge
echo   OpenAI Responses API -> Multi-Backend
echo ========================================
echo.

echo 正在启动中转服务...
echo.
echo 管理页面：http://127.0.0.1:8788/
echo.
echo cc switch / Codex 配置：
echo   base_url = http://127.0.0.1:8788/v1
echo   model    = deepseek-v4-pro (或其他已配置模型)
echo   api_key  = my-bridge-key
echo.
echo 注意：窗口不要关闭，关闭后中转服务会停止。
echo.

start "" powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -Command "Start-Sleep -Seconds 2; Start-Process 'http://127.0.0.1:8788/'"
powershell -NoProfile -ExecutionPolicy Bypass -Command "& '%~dp0start-bridge.ps1' -Model 'deepseek-v4-pro'"

echo.
echo 中转服务已停止。
pause
