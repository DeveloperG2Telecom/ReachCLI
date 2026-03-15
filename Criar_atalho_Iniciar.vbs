' Cria atalho "Iniciar ReachCLI" com ícone da logo.
' Execute este script uma vez; o atalho será criado na pasta do projeto.
' Use o atalho para iniciar o sistema (em vez de iniciar.vbs) para ter o ícone da logo.
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
pasta = fso.GetParentFolderName(WScript.ScriptFullName)
pathLnk = fso.BuildPath(pasta, "Iniciar ReachCLI.lnk")
pathVbs = fso.BuildPath(pasta, "iniciar.vbs")
pathIcon = fso.BuildPath(pasta, "static")
pathIcon = fso.BuildPath(pathIcon, "Logo.ico")
If Not fso.FileExists(pathIcon) Then
  pathIcon = fso.BuildPath(pasta, "static")
  pathIcon = fso.BuildPath(pathIcon, "Logo.png")
End If

Set sc = sh.CreateShortcut(pathLnk)
sc.TargetPath = sh.ExpandEnvironmentStrings("%SystemRoot%\System32\wscript.exe")
sc.Arguments = """" & pathVbs & """"
sc.WorkingDirectory = pasta
sc.Description = "ReachCLI - Sistema de Monitoramento"
If fso.FileExists(pathIcon) Then sc.IconLocation = pathIcon & ",0"
sc.Save()

MsgBox "Atalho criado: " & pathLnk & vbCrLf & vbCrLf & "Use ""Iniciar ReachCLI"" para abrir o sistema com o ícone da logo.", 64, "ReachCLI"
