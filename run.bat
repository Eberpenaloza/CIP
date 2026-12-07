@echo off
cd /d %~dp0
if not exist node_modules ( call npm install )
node app.js
pause
