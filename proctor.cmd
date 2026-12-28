@echo off
rem Proctor: "proctor" opens the web screen, "proctor chat" opens the terminal chat.
setlocal
rem A terminal opened before Node.js was installed does not have it on PATH yet.
set "NODE=node"
where node >nul 2>nul || set "NODE=%ProgramFiles%\nodejs\node.exe"
if not "%NODE%"=="node" if not exist "%NODE%" (echo Node.js was not found. Install it from https://nodejs.org and try again. & exit /b 1)
rem The failing goto ends this batch file first, so Ctrl+C does not ask "Terminate batch job (Y/N)?" (npm does the same).
endlocal & goto #end_batch# 2>nul || "%NODE%" "%~dp0packages\proctor\start.mjs" %*
