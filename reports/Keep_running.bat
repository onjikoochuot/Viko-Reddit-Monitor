@echo off
title Make reports - keep running
rem Copy of the file in your reports_local folder. It updates the report maker from your website each time it starts,
rem so your computer always runs the same version as GitHub.
cd /d "%~dp0"
set LOCAL=1
set PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
where node >nul 2>&1 || (echo Node.js is not installed. Install the LTS version from https://nodejs.org then run this again. & pause & exit /b)
if not exist node_modules\playwright (
  echo Installing, one time only...
  call npm install --no-audit --no-fund
)
echo Getting the newest report maker from the website...
if not exist _update mkdir _update
set OK=1
for %%F in (report.mjs rules.js pdf.js) do (
  curl -fsSL --max-time 60 -o "_update\%%F" "https://monitor.vikoredditexperts.com/reports/%%F" || set OK=0
)
if "%OK%"=="1" (
  findstr /c:"Viko" "_update\report.mjs" >nul && findstr /c:"truthOf" "_update\rules.js" >nul && findstr /c:"reportHtml" "_update\pdf.js" >nul && (
    for %%F in (report.mjs rules.js pdf.js) do copy /y "_update\%%F" "%%F" >nul
    echo Up to date.
  ) || echo The download looked wrong, so the copy already here is used.
) else (
  echo Could not reach the website, so the copy already here is used.
)
echo Leave this window open (you can minimise it). It finishes any report GitHub could not.
node report.mjs --watch
pause
