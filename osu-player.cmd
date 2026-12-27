@echo off
setlocal DisableDelayedExpansion
cd /d "%~dp0"
for %%P in (".venv\Scripts\pythonw.exe" ".venv-desktop\Scripts\pythonw.exe") do (
  if exist "%%~P" (
    start "" "%%~P" -m backend.video_bridge
    exit /b
  )
)
start "" pythonw.exe -m backend.video_bridge
