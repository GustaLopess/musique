param(
    [switch]$UpdateOnly,
    [switch]$Silent
)

$ErrorActionPreference = "Stop"

$AppDir = Split-Path -Parent $PSScriptRoot
Set-Location $AppDir
$LogFile = Join-Path $AppDir "install.log"
$StatusFile = Join-Path $AppDir "install_status.txt"
$DoneFile = Join-Path $AppDir "install_done.txt"
$BinDir = Join-Path $AppDir "bin"

# Ensure TLS 1.2 for HTTPS downloads on older Windows 10 systems
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Write-Status {
    param(
        [int]$Pct,
        [string]$Message
    )
    try {
        $text = "$Pct|$Message"
        [System.IO.File]::WriteAllText($StatusFile, $text, [System.Text.Encoding]::UTF8)
    } catch {
        # ignore transient file lock
    }
    if (-not $Silent) {
        Write-Host ""
        Write-Host "==> [$Pct%] $Message" -ForegroundColor Cyan
    }
}

function Write-Done {
    param([string]$Text)
    try {
        [System.IO.File]::WriteAllText($DoneFile, $Text, [System.Text.Encoding]::UTF8)
    } catch {
        # ignore
    }
}

function Refresh-Path {
    $machinePath = [System.Environment]::GetEnvironmentVariable("Path", "Machine")
    $userPath = [System.Environment]::GetEnvironmentVariable("Path", "User")
    $env:Path = "$machinePath;$userPath"
}

function Test-RealPython {
    param([string]$ExePath)
    if (-not $ExePath -or -not (Test-Path $ExePath)) { return $false }
    if ($ExePath -like "*\Microsoft\WindowsApps\*") { return $false }
    $prevEAP = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $verText = & $ExePath -c "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}')" 2>$null
        $ok = ($LASTEXITCODE -eq 0 -and ($verText -join '').Trim() -match '^3\.(10|11|12)$')
        return $ok
    } catch {
        return $false
    } finally {
        $ErrorActionPreference = $prevEAP
    }
}

function Find-Python {
    $searchDirs = @(
        "$env:LocalAppData\Programs\Python",
        "$env:ProgramFiles",
        "${env:ProgramFiles(x86)}"
    )
    foreach ($root in $searchDirs) {
        if (-not $root -or -not (Test-Path $root)) { continue }
        $pyDirs = Get-ChildItem -Path $root -Directory -Filter "Python3*" -ErrorAction SilentlyContinue |
            Sort-Object Name -Descending
        foreach ($d in $pyDirs) {
            $exe = Join-Path $d.FullName "python.exe"
            if (Test-RealPython $exe) { return $exe }
        }
    }

    $pyCmds = Get-Command python -All -ErrorAction SilentlyContinue
    foreach ($cmd in $pyCmds) {
        if (Test-RealPython $cmd.Source) { return $cmd.Source }
    }

    $pyLauncher = Get-Command py -ErrorAction SilentlyContinue
    if ($pyLauncher -and ($pyLauncher.Source -notlike "*\Microsoft\WindowsApps\*")) {
        $prevEAP = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        try {
            foreach ($ver in @("-3.11", "-3.12", "-3.10")) {
                $out = & $pyLauncher.Source $ver -c "import sys; print(sys.executable)" 2>$null
                $exe = ($out -join '').Trim()
                if ($LASTEXITCODE -eq 0 -and (Test-RealPython $exe)) {
                    return $exe
                }
            }
        } catch {
            # ignore launcher errors
        } finally {
            $ErrorActionPreference = $prevEAP
        }
    }

    return $null
}

function Install-PythonDirect {
    $pyVersion = "3.11.9"
    $pyUrl = "https://www.python.org/ftp/python/$pyVersion/python-$pyVersion-amd64.exe"
    $pyInstaller = Join-Path $env:TEMP "python-$pyVersion-amd64.exe"
    $targetDir = Join-Path $env:LocalAppData "Programs\Python\Python311"

    Write-Status 12 "Baixando Python $pyVersion oficial..."
    Invoke-WebRequest -Uri $pyUrl -OutFile $pyInstaller -UseBasicParsing

    Write-Status 20 "Instalando Python $pyVersion..."
    $argsList = @(
        "/quiet",
        "InstallAllUsers=0",
        "TargetDir=$targetDir",
        "PrependPath=0",
        "Include_pip=1",
        "Include_test=0",
        "Shortcuts=0"
    )
    $proc = Start-Process -FilePath $pyInstaller -ArgumentList $argsList -Wait -PassThru -WindowStyle Hidden
    Remove-Item $pyInstaller -Force -ErrorAction SilentlyContinue

    if ($proc.ExitCode -ne 0) {
        Write-Host "[AVISO] Instalador do Python retornou codigo $($proc.ExitCode)." -ForegroundColor Yellow
    }
    Refresh-Path
    return (Join-Path $targetDir "python.exe")
}

function Find-FFmpeg {
    $localFfmpeg = Join-Path $BinDir "ffmpeg.exe"
    if (Test-Path $localFfmpeg) { return $localFfmpeg }

    $cmd = Get-Command ffmpeg -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }

    $wingetLink = Join-Path $env:LocalAppData "Microsoft\WinGet\Links\ffmpeg.exe"
    if (Test-Path $wingetLink) { return $wingetLink }

    $wingetPkgs = Join-Path $env:LocalAppData "Microsoft\WinGet\Packages"
    if (Test-Path $wingetPkgs) {
        $match = Get-ChildItem -Path $wingetPkgs -Recurse -Filter "ffmpeg.exe" -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($match) { return $match.FullName }
    }

    foreach ($p in @(
        "C:\ffmpeg\bin\ffmpeg.exe",
        "$env:ProgramFiles\ffmpeg\bin\ffmpeg.exe",
        "$env:ProgramData\chocolatey\bin\ffmpeg.exe",
        "$env:UserProfile\scoop\shims\ffmpeg.exe"
    )) {
        if ($p -and (Test-Path $p)) { return $p }
    }
    return $null
}

function Copy-FFmpegToBin {
    param([string]$FfmpegExe)
    if (-not $FfmpegExe -or -not (Test-Path $FfmpegExe)) { return }
    if (-not (Test-Path $BinDir)) {
        New-Item -ItemType Directory -Path $BinDir -Force | Out-Null
    }
    $targetFfmpeg = Join-Path $BinDir "ffmpeg.exe"
    if ($FfmpegExe -ne $targetFfmpeg) {
        Copy-Item $FfmpegExe -Destination $targetFfmpeg -Force -ErrorAction SilentlyContinue
    }
    $srcDir = Split-Path -Parent $FfmpegExe
    $srcProbe = Join-Path $srcDir "ffprobe.exe"
    $targetProbe = Join-Path $BinDir "ffprobe.exe"
    if ((Test-Path $srcProbe) -and ($srcProbe -ne $targetProbe)) {
        Copy-Item $srcProbe -Destination $targetProbe -Force -ErrorAction SilentlyContinue
    }
}

function Install-FFmpegDirect {
    if (-not (Test-Path $BinDir)) {
        New-Item -ItemType Directory -Path $BinDir -Force | Out-Null
    }
    $ffUrl = "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip"
    $ffZip = Join-Path $env:TEMP "ffmpeg-essentials.zip"
    $ffExtract = Join-Path $env:TEMP "ffmpeg-extract"

    Write-Status 36 "Baixando conversor de áudio e vídeo (FFmpeg)..."
    Invoke-WebRequest -Uri $ffUrl -OutFile $ffZip -UseBasicParsing

    Write-Status 44 "Extraindo FFmpeg..."
    if (Test-Path $ffExtract) { Remove-Item $ffExtract -Recurse -Force -ErrorAction SilentlyContinue }
    Expand-Archive -Path $ffZip -DestinationPath $ffExtract -Force

    $ffmpegFound = Get-ChildItem -Path $ffExtract -Recurse -Filter "ffmpeg.exe" | Select-Object -First 1
    $ffprobeFound = Get-ChildItem -Path $ffExtract -Recurse -Filter "ffprobe.exe" | Select-Object -First 1
    if ($ffmpegFound) {
        Copy-Item $ffmpegFound.FullName -Destination (Join-Path $BinDir "ffmpeg.exe") -Force
    }
    if ($ffprobeFound) {
        Copy-Item $ffprobeFound.FullName -Destination (Join-Path $BinDir "ffprobe.exe") -Force
    }

    Remove-Item $ffZip -Force -ErrorAction SilentlyContinue
    Remove-Item $ffExtract -Recurse -Force -ErrorAction SilentlyContinue
}

function Get-NvidiaComputeCap {
    $smi = Get-Command nvidia-smi -ErrorAction SilentlyContinue
    if (-not $smi) { return $null }
    $prevEAP = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $out = & $smi.Source --query-gpu=compute_cap --format=csv,noheader 2>$null
        if ($LASTEXITCODE -eq 0 -and $out) {
            $first = ($out | Select-Object -First 1).ToString().Trim()
            if ($first -match '^\d+(\.\d+)?$') {
                return [double]$first
            }
        }
        return $null
    } catch {
        return $null
    } finally {
        $ErrorActionPreference = $prevEAP
    }
}

function Get-DriveFreeGB {
    param([string]$Path)
    try {
        $root = [System.IO.Path]::GetPathRoot($Path)
        $drive = New-Object System.IO.DriveInfo($root)
        return [math]::Round($drive.AvailableFreeSpace / 1GB, 2)
    } catch {
        return $null
    }
}

function Has-NvidiaGpu {
    $smi = Get-Command nvidia-smi -ErrorAction SilentlyContinue
    if (-not $smi) { return $false }
    try {
        $out = & $smi.Source --query-gpu=name --format=csv,noheader 2>$null
        return ($LASTEXITCODE -eq 0 -and $out)
    } catch {
        return $false
    }
}

# Remove stale done flag before starting
Remove-Item $DoneFile -Force -ErrorAction SilentlyContinue

try {
    Start-Transcript -Path $LogFile -Append | Out-Null
    Write-Status 5 "Verificando componentes do sistema..."

    # 1. Python
    $PythonExe = Find-Python
    if (-not $PythonExe) {
        $directExe = Install-PythonDirect
        if (Test-RealPython $directExe) {
            $PythonExe = $directExe
        } else {
            $PythonExe = Find-Python
        }
    }
    if (-not $PythonExe) {
        throw "Não foi possível preparar o Python 3.11 automaticamente. Verifique sua conexão com a internet."
    }

    # 2. FFmpeg
    Write-Status 28 "Verificando conversor de áudio e vídeo (FFmpeg)..."
    $FFmpegExe = Find-FFmpeg
    if (-not $FFmpegExe) {
        Install-FFmpegDirect
        $FFmpegExe = Find-FFmpeg
    }
    if ($FFmpegExe) {
        Copy-FFmpegToBin $FFmpegExe
    }

    # 3. Virtual environment
    $VenvDir = Join-Path $AppDir ".venv"
    $VenvPy = Join-Path $VenvDir "Scripts\python.exe"
    if (-not (Test-Path $VenvPy)) {
        Write-Status 52 "Criando ambiente do aplicativo..."
        & $PythonExe -m venv $VenvDir
        if ($LASTEXITCODE -ne 0) {
            throw "Falha ao criar o ambiente virtual do aplicativo."
        }
    }

    # 4. Pip
    Write-Status 60 "Preparando gerenciador de pacotes..."
    $prevEAP = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    & $VenvPy -m pip install --upgrade pip --no-cache-dir --quiet 2>&1 | Out-Null
    $ErrorActionPreference = $prevEAP

    # 5. Core requirements only (AI/PyTorch/Demucs is now installed on-demand inside the app!)
    Write-Status 78 "Instalando componentes do Musique..."
    & $VenvPy -m pip install --no-cache-dir -U yt-dlp --quiet
    & $VenvPy -m pip install --no-cache-dir -r (Join-Path $AppDir "requirements.txt") --quiet
    if ($LASTEXITCODE -ne 0) {
        throw "Falha ao instalar as dependências do aplicativo."
    }

    Write-Status 100 "Tudo pronto!"
    Write-Done "OK"
    Stop-Transcript | Out-Null
    exit 0
}
catch {
    $errMsg = $_.Exception.Message
    Write-Done "ERR|$errMsg"
    Write-Host ""
    Write-Host "[ERRO] $errMsg" -ForegroundColor Red
    Write-Host "Detalhes salvos em: $LogFile" -ForegroundColor Yellow
    Stop-Transcript | Out-Null
    if (-not $Silent) {
        Read-Host "Pressione Enter para fechar"
    }
    exit 1
}
