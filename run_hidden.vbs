' Executa um comando em janela oculta (sem CMD visivel)
' Uso: cscript run_hidden.vbs "pasta_trabalho" "comando"
' Usa COMSPEC para garantir o mesmo CMD do ambiente do usuario
Set sh = CreateObject("WScript.Shell")
dir_ = Replace(WScript.Arguments(0), "/", "\")
cmd_ = WScript.Arguments(1)
comspec = sh.ExpandEnvironmentStrings("%COMSPEC%")
If comspec = "" Then comspec = "cmd.exe"
sh.Run comspec & " /c cd /d """ & dir_ & """ && " & cmd_, 0, False
