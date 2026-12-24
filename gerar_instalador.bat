@echo off
chcp 65001 >nul
cd /d "%~dp0"

set "ISCC="
where ISCC.exe >nul 2>&1
if not errorlevel 1 (
    set "ISCC=ISCC.exe"
)
if not defined ISCC (
    for %%P in (
        "C:\Program Files (x86)\Inno Setup 6\ISCC.exe"
        "C:\Program Files\Inno Setup 6\ISCC.exe"
        "%LocalAppData%\Programs\Inno Setup 6\ISCC.exe"
    ) do (
        if not defined ISCC if exist "%%~P" set "ISCC=%%~P"
    )
)

if not defined ISCC (
    echo [AVISO] Inno Setup 6 nao encontrado neste PC.
    echo Instalando via winget...
    winget install --id JRSoftware.InnoSetup -e --accept-package-agreements --accept-source-agreements
    if exist "C:\Program Files (x86)\Inno Setup 6\ISCC.exe" (
        set "ISCC=C:\Program Files (x86)\Inno Setup 6\ISCC.exe"
    ) else if exist "C:\Program Files\Inno Setup 6\ISCC.exe" (
        set "ISCC=C:\Program Files\Inno Setup 6\ISCC.exe"
    ) else if exist "%LocalAppData%\Programs\Inno Setup 6\ISCC.exe" (
        set "ISCC=%LocalAppData%\Programs\Inno Setup 6\ISCC.exe"
    )
)

if not defined ISCC (
    echo [ERRO] Nao foi possivel encontrar o ISCC.exe do Inno Setup 6.
    echo Baixe em: https://jrsoftware.org/isdl.php
    pause
    exit /b 1
)

if not exist "dist" mkdir "dist"

echo Compilando Musique-Setup.exe...
"%ISCC%" "installer\Musique.iss"
if errorlevel 1 (
    echo [ERRO] Falha ao compilar o instalador.
    pause
    exit /b 1
)

echo.
echo [OK] Instalador gerado em: %CD%\dist\Musique-Setup.exe
start "" "%CD%\dist"
pause
