@echo off
chcp 65001 >nul
cd /d "%~dp0"

set "PY_EXE="
if exist "D:\video-mp3-env\.venv\Scripts\python.exe" (
    set "PY_EXE=D:\video-mp3-env\.venv\Scripts\python.exe"
) else if exist ".venv\Scripts\python.exe" (
    set "PY_EXE=.venv\Scripts\python.exe"
)

if "%PY_EXE%"=="" (
    echo [ERRO] Ambiente virtual nao encontrado.
    echo Esperado em D:\video-mp3-env\.venv ou .\.venv
    pause
    exit /b 1
)

echo Iniciando Musique...
"%PY_EXE%" run.py
pause
