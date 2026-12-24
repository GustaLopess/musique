' Inicia o Musique sem abrir janela preta do terminal.
Option Explicit

Dim fso, shell, appDir, pyExe
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

appDir = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = appDir

pyExe = ""
If fso.FileExists("D:\video-mp3-env\.venv\Scripts\pythonw.exe") Then
    pyExe = "D:\video-mp3-env\.venv\Scripts\pythonw.exe"
ElseIf fso.FileExists(appDir & "\.venv\Scripts\pythonw.exe") Then
    pyExe = appDir & "\.venv\Scripts\pythonw.exe"
ElseIf fso.FileExists("D:\video-mp3-env\.venv\Scripts\python.exe") Then
    pyExe = "D:\video-mp3-env\.venv\Scripts\python.exe"
ElseIf fso.FileExists(appDir & "\.venv\Scripts\python.exe") Then
    pyExe = appDir & "\.venv\Scripts\python.exe"
End If

If pyExe = "" Then
    MsgBox "Ambiente virtual (.venv) nao encontrado." & vbCrLf & _
           "Execute o instalador ou 'installer\setup_env.ps1' primeiro.", _
           vbExclamation, "Musique"
    WScript.Quit 1
End If

shell.Run """" & pyExe & """ """ & appDir & "\run.py""", 0, False
