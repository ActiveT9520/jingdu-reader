@echo off
chcp 936 >nul
title 静读 - 本地 PDF 书房
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 goto NONODE

echo.
echo   正在启动 静读 ...
echo.
chcp 65001 >nul
node server.js 8788
set "CODE=%errorlevel%"
chcp 936 >nul

if "%CODE%"=="2" goto ALREADY
if "%CODE%"=="0" goto STOPPED
goto FAILED

:ALREADY
echo.
echo   静读已经在运行了，浏览器应该已经自动打开。
echo   如果没有打开，请手动在浏览器输入：localhost:8788
echo   想重启服务：先关掉之前那个黑色窗口，再双击本文件。
echo.
pause >nul
exit /b 0

:STOPPED
echo.
echo   服务已停止。按任意键关闭窗口。
pause >nul
exit /b 0

:FAILED
echo.
echo   启动失败。请把上面的错误信息截图反馈。
echo.
pause
exit /b 1

:NONODE
echo.
echo   没有找到 Node.js，无法启动本地服务。
echo   请先安装 Node.js（LTS 版即可）: https://nodejs.org
echo.
pause
exit /b 1
