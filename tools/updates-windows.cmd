@echo off
setlocal
cd /d "%~dp0.."
where node >nul 2>nul
if errorlevel 1 goto missing
where pnpm >nul 2>nul
if errorlevel 1 goto missing
call pnpm updates
goto done
:missing
echo Install Node.js 22+ and pnpm 10.23.0, then run pnpm install.
:done
echo.
pause
