@echo off
rem Starts the App Manager repo dashboard without opening a browser (used by the Launcher).
cd /d "%~dp0.."
node local\server.mjs
