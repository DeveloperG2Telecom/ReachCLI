' ReachCLI - Launcher: executa o sistema sem CMD visivel
' - Sobe backend (Django) e frontend (Vite) em segundo plano
' - Depois inicia o Electron (loading/tela principal)
' Usa COMSPEC para garantir o mesmo CMD do usuario (ambiente correto)
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
pasta = fso.GetParentFolderName(WScript.ScriptFullName)
comspec = sh.ExpandEnvironmentStrings("%COMSPEC%")
If comspec = "" Then comspec = "cmd.exe"

' Executa iniciar.bat --hidden via CMD (igual ao CMD manual)
sh.Run comspec & " /c cd /d """ & pasta & """ && iniciar.bat --hidden", 0, False
