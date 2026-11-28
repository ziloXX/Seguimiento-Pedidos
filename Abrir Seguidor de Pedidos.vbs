Set fso = CreateObject("Scripting.FileSystemObject")
Set WshShell = CreateObject("WScript.Shell")

appDir = fso.GetParentFolderName(WScript.ScriptFullName)
electronExe = fso.BuildPath(appDir, "node_modules\electron\dist\electron.exe")
distHtml = fso.BuildPath(appDir, "dist\index.html")
mainMjs = fso.BuildPath(appDir, "dist-electron\main.mjs")

If Not fso.FileExists(electronExe) Then
  MsgBox "No se encontró Electron en: " & electronExe & vbCrLf & "Ejecute 'npm.cmd install' y 'npm.cmd run build' primero.", vbExclamation, "Seguidor de Pedidos"
  WScript.Quit 1
End If

If Not fso.FileExists(distHtml) Or Not fso.FileExists(mainMjs) Then
  MsgBox "Faltan archivos compilados (dist\index.html o dist-electron\main.mjs)." & vbCrLf & "Ejecute 'npm.cmd run build' antes de abrir la aplicación.", vbExclamation, "Seguidor de Pedidos"
  WScript.Quit 1
End If

On Error Resume Next
WshShell.Environment("PROCESS").Remove "ELECTRON_RUN_AS_NODE"
On Error GoTo 0

cmd = """" & electronExe & """ """ & appDir & """"
WshShell.CurrentDirectory = appDir
WshShell.Run cmd, 0, False
