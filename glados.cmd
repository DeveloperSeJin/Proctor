@echo off
rem GLaDOS: "glados" opens the web screen, "glados chat" opens the terminal chat.
setlocal
rem A terminal opened before Node.js was installed does not have it on PATH yet.
where node >nul 2>nul || set "PATH=%ProgramFiles%\nodejs;%PATH%"
where node >nul 2>nul || (echo Node.js was not found. Install it from https://nodejs.org and try again. & exit /b 1)
node "%~dp0packages\glados\start.mjs" %*
