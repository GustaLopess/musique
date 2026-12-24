; Script do Inno Setup 6 para gerar o instalador Musique-Setup.exe
#define MyAppName "Musique"
#define MyAppVersion "4.4.2"
#define MyAppPublisher "Musique"
#define MyAppLauncher "Musique.exe"

[Setup]
AppId={{8F2E4A1B-6C9D-4F3A-9E2B-5A7D1C3E8F90}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} v{#MyAppVersion}
AppPublisher={#MyAppPublisher}
VersionInfoCompany=Musique
VersionInfoDescription=Instalador do Musique
VersionInfoProductName=Musique
VersionInfoProductVersion=4.4.2.0
VersionInfoVersion=4.4.2.0
DefaultDirName={localappdata}\Musique
DefaultGroupName=Musique
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir=..\dist
OutputBaseFilename=Musique-Setup
SetupIconFile=app_icon.ico
UninstallDisplayIcon={app}\app_icon.ico
WizardImageFile=wizard_large.bmp
WizardSmallImageFile=wizard_small.bmp
WizardImageStretch=no
LicenseFile=termos.txt
SetupLogging=yes
Compression=lzma
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible

[Languages]
Name: "brazilianportuguese"; MessagesFile: "compiler:Languages\BrazilianPortuguese.isl"

[Messages]
WelcomeLabel1=Bem-vindo ao instalador do Musique!
WelcomeLabel2=Este assistente vai instalar o Musique v{#MyAppVersion} no seu computador de forma rápida, leve e sem janelas técnicas.%n%nVocê poderá baixar vídeos e áudios do YouTube e Instagram (MP3/MP4) e, se quiser, ativar a separação de faixas por IA (CPU ou GPU, inclusive em outro disco) dentro do app.
FinishedHeadingLabel=Musique instalado com sucesso!
FinishedLabel=Tudo pronto! Clique em Concluir para começar a usar o Musique.

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Files]
Source: "..\Musique.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\run.py"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\requirements.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\requirements-ai.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\iniciar.bat"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\iniciar_silencioso.vbs"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\README.md"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\backend\*.py"; DestDir: "{app}\backend"; Flags: ignoreversion
Source: "..\frontend\*"; DestDir: "{app}\frontend"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "setup_env.ps1"; DestDir: "{app}\installer"; Flags: ignoreversion
Source: "app_icon.ico"; DestDir: "{app}"; Flags: ignoreversion

[Dirs]
Name: "{app}\downloads"
Name: "{app}\stems"
Name: "{app}\temp"

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppLauncher}"; WorkingDir: "{app}"; IconFilename: "{app}\app_icon.ico"
Name: "{group}\Atualizar yt-dlp e Reparar"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\installer\setup_env.ps1"" -UpdateOnly -Silent"; WorkingDir: "{app}"; IconFilename: "{app}\app_icon.ico"
Name: "{group}\Abrir Pasta Downloads"; Filename: "{app}\downloads"
Name: "{group}\Desinstalar {#MyAppName}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppLauncher}"; WorkingDir: "{app}"; IconFilename: "{app}\app_icon.ico"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppLauncher}"; Description: "Abrir {#MyAppName} agora"; Flags: postinstall nowait skipifsilent

[UninstallDelete]
Type: filesandordirs; Name: "{app}\.venv"
Type: filesandordirs; Name: "{app}\bin"
Type: filesandordirs; Name: "{app}\backend\__pycache__"
Type: filesandordirs; Name: "{app}\__pycache__"
Type: filesandordirs; Name: "{app}\temp"
Type: files; Name: "{app}\install.log"
Type: files; Name: "{app}\install_status.txt"
Type: files; Name: "{app}\install_done.txt"

[Code]
type
  TMsg = record
    hwnd: HWND;
    message: UINT;
    wParam: Longint;
    lParam: Longint;
    time: DWORD;
    pt: TPoint;
  end;

const
  PM_REMOVE = 1;

function PeekMessage(var lpMsg: TMsg; hWnd: HWND; wMsgFilterMin, wMsgFilterMax, wRemoveMsg: UINT): BOOL;
  external 'PeekMessageW@user32.dll stdcall';
function TranslateMessage(const lpMsg: TMsg): BOOL;
  external 'TranslateMessage@user32.dll stdcall';
function DispatchMessage(const lpMsg: TMsg): Longint;
  external 'DispatchMessageW@user32.dll stdcall';

procedure PumpMessages;
var
  Msg: TMsg;
begin
  while PeekMessage(Msg, 0, 0, 0, PM_REMOVE) do
  begin
    TranslateMessage(Msg);
    DispatchMessage(Msg);
  end;
end;

procedure SleepResponsive(const TotalMs: Integer);
var
  Waited: Integer;
begin
  Waited := 0;
  while Waited < TotalMs do
  begin
    PumpMessages;
    Sleep(40);
    Waited := Waited + 40;
  end;
end;

var
  EnvProgressPage: TOutputProgressWizardPage;
  UsagePage: TInputOptionWizardPage;
  PrefsPage: TInputOptionWizardPage;

function FindBestOtherDrive(const CurrentDrive: string; const MinFreeMB: Cardinal; var FoundFreeMB: Cardinal): string;
var
  I: Integer;
  Drive, BestDrive: string;
  FreeMB, TotalMB, BestFreeMB: Cardinal;
begin
  BestDrive := '';
  BestFreeMB := 0;
  for I := Ord('D') to Ord('Z') do
  begin
    Drive := Chr(I) + ':';
    if CompareText(Drive, CurrentDrive) = 0 then
      Continue;
    if DirExists(Drive + '\') and GetSpaceOnDisk(Drive + '\', True, FreeMB, TotalMB) then
    begin
      if (FreeMB >= MinFreeMB) and (FreeMB > BestFreeMB) then
      begin
        BestFreeMB := FreeMB;
        BestDrive := Drive;
      end;
    end;
  end;
  FoundFreeMB := BestFreeMB;
  Result := BestDrive;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  SelectedDrive, OtherDrive: string;
  FreeMB, TotalMB, OtherFreeMB: Cardinal;
  FreeGBText, OtherGBText, Msg: string;
begin
  Result := True;
  if CurPageID = wpSelectDir then
  begin
    SelectedDrive := ExtractFileDrive(WizardDirValue);
    if SelectedDrive = '' then
      SelectedDrive := 'C:';

    if GetSpaceOnDisk(SelectedDrive + '\', True, FreeMB, TotalMB) then
    begin
      if FreeMB < 1024 then
      begin
        FreeGBText := Format('%.1f', [FreeMB / 1024.0]);
        OtherDrive := FindBestOtherDrive(SelectedDrive, 2048, OtherFreeMB);
        if OtherDrive <> '' then
        begin
          OtherGBText := Format('%.1f', [OtherFreeMB / 1024.0]);
          Msg := 'O disco ' + SelectedDrive + ' tem pouco espaço livre (' + FreeGBText + ' GB).' + #13#10 + #13#10 +
                 'Deseja instalar o Musique em ' + OtherDrive + '\Musique (' + OtherGBText + ' GB livres)?';
          if MsgBox(Msg, mbConfirmation, MB_YESNO) = IDYES then
          begin
            WizardForm.DirEdit.Text := OtherDrive + '\Musique';
          end
          else if FreeMB < 400 then
          begin
            MsgBox('O disco ' + SelectedDrive + ' tem menos de 400 MB livres. ' +
                   'Escolha outro disco ou libere espaço antes de continuar.', mbError, MB_OK);
            Result := False;
          end;
        end
        else if FreeMB < 400 then
        begin
          MsgBox('O disco ' + SelectedDrive + ' tem apenas ' + FreeGBText + ' GB livres e não foi encontrado outro disco com espaço suficiente.' + #13#10 +
                 'Libere pelo menos 500 MB e tente novamente.', mbError, MB_OK);
          Result := False;
        end;
      end;
    end;
  end;
end;

procedure InitializeWizard;
begin
  { Styled subtle accent bar feel via bold header }
  WizardForm.WelcomeLabel1.Font.Color := $0063FF;
  WizardForm.FinishedHeadingLabel.Font.Color := $0063FF;

  UsagePage := CreateInputOptionPage(
    wpLicense,
    'Como você vai usar o Musique?',
    'Escolha o perfil que mais combina com você.',
    'O instalador é sempre leve e rápido — você pode mudar tudo depois dentro do app.',
    True,
    False
  );
  UsagePage.Add('Baixar músicas e vídeos (MP3 / MP4 — YouTube e Instagram)');
  UsagePage.Add('Músico / Produção (também vou separar faixas por IA na aba Versão)');
  UsagePage.Add('Karaokê / Canto / Estudo (tirar voz, loop A–B e mudar tom)');
  UsagePage.SelectedValueIndex := 0;

  PrefsPage := CreateInputOptionPage(
    UsagePage.ID,
    'Preferências iniciais',
    'Deixe o Musique do seu jeito antes de instalar.',
    'Marque as opções que deseja ativar por padrão:',
    False,
    False
  );
  PrefsPage.Add('Embutir capa e tags ID3 nos MP3s baixados');
  PrefsPage.Add('Mostrar o guia rápido de 3 passos na primeira abertura');
  PrefsPage.Values[0] := True;
  PrefsPage.Values[1] := True;

  EnvProgressPage := CreateOutputProgressPage(
    'Configurando o Musique',
    'Preparando os componentes necessários. Isso leva poucos segundos e não abre janelas extras.'
  );
end;

function ReadFirstLineUtf8(const FileName: string): string;
var
  Lines: TArrayOfString;
begin
  Result := '';
  if FileExists(FileName) and LoadStringsFromFile(FileName, Lines) then
  begin
    if GetArrayLength(Lines) > 0 then
      Result := Trim(Lines[0]);
  end;
end;

procedure RunHiddenSetup;
var
  PsExe, ScriptPath, StatusPath, DonePath, Params: string;
  ResultCode, SepPos, Pct, ElapsedMs, LastPct: Integer;
  StatusLine, Msg, DoneLine, LastMsg: string;
begin
  PsExe := ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe');
  ScriptPath := ExpandConstant('{app}\installer\setup_env.ps1');
  StatusPath := ExpandConstant('{app}\install_status.txt');
  DonePath := ExpandConstant('{app}\install_done.txt');
  Params := '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + ScriptPath + '" -Silent';

  DeleteFile(StatusPath);
  DeleteFile(DonePath);

  LastPct := -1;
  LastMsg := '';

  EnvProgressPage.SetText('Iniciando configuração em segundo plano...', 'Aguarde, nenhuma janela extra será aberta.');
  EnvProgressPage.SetProgress(2, 100);
  EnvProgressPage.Show;
  PumpMessages;
  try
    if not Exec(PsExe, Params, ExpandConstant('{app}'), SW_HIDE, ewNoWait, ResultCode) then
    begin
      MsgBox('Não foi possível iniciar a configuração automática.' + #13#10 +
             'Verifique o arquivo install.log na pasta do app.', mbError, MB_OK);
      Exit;
    end;

    ElapsedMs := 0;
    while (not FileExists(DonePath)) and (ElapsedMs < 1800000) do
    begin
      StatusLine := ReadFirstLineUtf8(StatusPath);
      if StatusLine <> '' then
      begin
        SepPos := Pos('|', StatusLine);
        if SepPos > 0 then
        begin
          Pct := StrToIntDef(Copy(StatusLine, 1, SepPos - 1), 5);
          Msg := Copy(StatusLine, SepPos + 1, Length(StatusLine));
          if Pct < 0 then Pct := 0;
          if Pct > 100 then Pct := 100;
          if (Pct <> LastPct) or (Msg <> LastMsg) then
          begin
            LastPct := Pct;
            LastMsg := Msg;
            EnvProgressPage.SetProgress(Pct, 100);
            EnvProgressPage.SetText('Configurando componentes...', Msg);
          end;
        end;
      end;
      SleepResponsive(240);
      ElapsedMs := ElapsedMs + 240;
    end;

    DoneLine := ReadFirstLineUtf8(DonePath);
    if Pos('ERR|', DoneLine) = 1 then
    begin
      MsgBox('A configuração encontrou um problema:' + #13#10 + #13#10 +
             Copy(DoneLine, 5, Length(DoneLine)) + #13#10 + #13#10 +
             'Detalhes foram salvos em: ' + ExpandConstant('{app}\install.log'),
             mbError, MB_OK);
    end
    else if DoneLine = 'OK' then
    begin
      EnvProgressPage.SetProgress(100, 100);
      EnvProgressPage.SetText('Concluído!', 'Tudo pronto para usar o Musique.');
      SleepResponsive(350);
    end;
  finally
    DeleteFile(StatusPath);
    DeleteFile(DonePath);
    EnvProgressPage.Hide;
  end;
end;

procedure CloseRunningMusique;
var
  PsExe, Cmd: string;
  ResultCode: Integer;
begin
  PsExe := ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe');
  Cmd := '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command "' +
         'foreach ($p in 8765,8766) { try { Invoke-RestMethod -Method Post -Uri http://127.0.0.1:$p/api/shutdown -TimeoutSec 1 | Out-Null } catch {} }; ' +
         'Start-Sleep -Milliseconds 350; ' +
         'Get-NetTCPConnection -LocalPort 8765,8766 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }; ' +
         'Get-CimInstance Win32_Process | Where-Object { $_.Name -eq ''Musique.exe'' -or $_.CommandLine -match ''(Musique|StudioMP3|Studio MP3|video-mp3).*run\.py'' } | ' +
         'ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }' +
         '"';
  Exec(PsExe, Cmd, '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  CloseRunningMusique;
  Result := '';
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  ResultCode: Integer;
begin
  if CurStep = ssPostInstall then
  begin
    RunHiddenSetup;
  end
  else if (CurStep = ssDone) and WizardSilent then
  begin
    ShellExec(
      'open',
      ExpandConstant('{app}\{#MyAppLauncher}'),
      '',
      ExpandConstant('{app}'),
      SW_SHOWNORMAL,
      ewNoWait,
      ResultCode
    );
  end;
end;
