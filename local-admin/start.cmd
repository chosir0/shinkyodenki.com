@echo off
where node.exe >nul 2>nul
if errorlevel 1 (
  set "SHELF_ADMIN_NODE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
) else (
  set "SHELF_ADMIN_NODE=node.exe"
)
"%SHELF_ADMIN_NODE%" "%~dp0launch.cjs"
if errorlevel 1 pause
