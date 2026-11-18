@echo off
cd /d "%~dp0"
if exist ".venv\Scripts\python.exe" (
    ".venv\Scripts\python.exe" run_all.py %*
) else (
    python run_all.py %*
)
if errorlevel 1 (
    echo.
    echo De-Insure could not start. Read the error above.
    pause
)
