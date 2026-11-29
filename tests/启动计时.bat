@echo off
chcp 65001 >nul
title DSH Startup Timer
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0measure-startup.ps1"
if errorlevel 1 pause
