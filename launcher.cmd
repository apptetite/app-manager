@echo off
rem Opens the Launcher dashboard; starts its hidden local server first if it is not running.
cd /d "%~dp0"
powershell -NoProfile -Command "try{Invoke-WebRequest http://localhost:4174/ping -UseBasicParsing -TimeoutSec 1 | Out-Null}catch{Start-Process node -ArgumentList 'launcher\server.mjs' -WindowStyle Hidden; Start-Sleep -Milliseconds 900}"
start "" http://localhost:4174
