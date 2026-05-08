@echo off
chcp 65001 >nul
title 验证真实链路
cd /d "%~dp0"

echo ========================================
echo   验证真实链路
echo ========================================
echo.

set /p DEEPSEEK_KEY=请输入 DeepSeek API Key，然后回车:

if "%DEEPSEEK_KEY%"=="" (
  echo 未输入 API Key，已取消。
  pause
  exit /b 1
)

echo 该脚本会自动启动临时中转服务进行测试，完成后自动关闭。
echo.

powershell -NoProfile -ExecutionPolicy Bypass -Command "& '%~dp0verify-real.ps1' -ApiKey $env:DEEPSEEK_KEY -Model 'deepseek-v4-pro'"

echo.
pause
