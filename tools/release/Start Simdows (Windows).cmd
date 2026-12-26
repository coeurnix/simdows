@echo off
rem Serves the "app" folder to this computer only and opens it in your browser. Nothing is installed.
title Simdows - close this window to stop
powershell -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0app-server.ps1"
if errorlevel 1 pause
