$desktop = [Environment]::GetFolderPath("Desktop")
$shortcutPath = Join-Path $desktop "Life OS.lnk"
$wsh = New-Object -ComObject WScript.Shell
$shortcut = $wsh.CreateShortcut($shortcutPath)
$shortcut.TargetPath = "powershell.exe"
$shortcut.Arguments = "-WindowStyle Hidden -Command ""Set-Location 'C:\projects\life_os'; just serve-window"""
$shortcut.WorkingDirectory = "C:\projects\life_os"
$shortcut.IconLocation = "C:\projects\life_os\design\icons\life_os.ico,0"
$shortcut.Description = "Life OS - Personal Operating System"
$shortcut.Save()
Write-Output "Shortcut created successfully at $shortcutPath"
