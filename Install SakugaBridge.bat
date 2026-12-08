@echo off
rem Double-click installer: copies the panel into your CEP extensions folder
rem and switches on CEP debug mode so After Effects loads an unsigned panel.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-dev.ps1"
echo.
pause
