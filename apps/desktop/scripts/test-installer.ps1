# Installs a published release, updates it with a new installer and checks the result, for
# .github/workflows/installer-test.yml (docs/37-renaming.md#installed-copies-windows).
#
# It installs, uninstalls and kills the app and writes into its data folder, so it only runs on a
# throwaway GitHub runner. Never remove that check to run it on your own computer.

param(
  [Parameter(Mandatory)][string]$Case,
  [Parameter(Mandatory)][string]$Installers
)

$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
  throw 'This only runs on a GitHub-hosted runner: it removes the installed app.'
}

$Old = 'Fretline'
$New = 'Testname'
$Exe = 'fretline.exe'
$NewVersion = '0.99.0'
$Repo = $env:GITHUB_REPOSITORY
$Data = "$env:APPDATA\fi.villejokinen.fretline"
$LocalData = "$env:LOCALAPPDATA\fi.villejokinen.fretline"
$UninstallKeys = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
  'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
  'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall'
$StartMenu = "$env:APPDATA\Microsoft\Windows\Start Menu\Programs"
# Not $Desktop: names ignore case, and a function sees its caller's $desktop parameter
$DesktopFolder = [Environment]::GetFolderPath('Desktop')

$script:failures = 0
function Check([string]$what, [bool]$ok, $detail = '') {
  if ($ok) { Write-Host "  ok    $what" }
  else {
    $script:failures++
    Write-Host "::error::$Case, ${what}: $detail"
  }
}
function Step([string]$what) { Write-Host "`n== $what" }

# --- installers ---

# The setup or MSI of a published release under the old name; 0 is the newest.
function Get-Published([int]$back, [string]$suffix) {
  $tags = gh release list --repo $Repo --exclude-drafts --exclude-pre-releases --limit 60 --json tagName --jq '.[].tagName'
  $seen = 0
  $pick = $null
  foreach ($tag in $tags | Where-Object { $_ -match '^v\d' }) {
    $asset = gh release view $tag --repo $Repo --json assets --jq '.assets[].name' |
      Where-Object { $_ -like "${Old}_*$suffix" } | Select-Object -First 1
    if (-not $asset) { continue }
    if ($seen++ -eq $back) { $pick = [pscustomobject]@{ Tag = $tag; Asset = $asset }; break }
  }
  if (-not $pick) { throw "No published $Old release $back versions back" }
  $dir = Join-Path $env:RUNNER_TEMP "published-$back"
  gh release download $pick.Tag --repo $Repo --pattern $pick.Asset --dir $dir --clobber
  if ($LASTEXITCODE) { throw "Could not download $($pick.Asset)" }
  Write-Host "Published: $($pick.Asset)"
  Join-Path $dir $pick.Asset
}

function Get-Built([string]$name, [string]$suffix) {
  $file = Get-ChildItem $Installers -Recurse -Filter "${name}_${NewVersion}*$suffix" | Select-Object -First 1
  if (-not $file) { throw "No built $name installer ($suffix)" }
  $file.FullName
}

# WaitForExit and not -Wait, which would also wait for the app the installer starts.
function Invoke-Installer([string]$file, [string]$arguments) {
  Write-Host "Running $(Split-Path $file -Leaf) $arguments"
  $p = Start-Process $file -ArgumentList $arguments -PassThru
  $null = $p.Handle
  if (-not $p.WaitForExit(300000)) { $p.Kill(); throw "$file did not finish" }
  if ($p.ExitCode -ne 0) { throw "$file ended with $($p.ExitCode)" }
}

# As the updater runs them (tauri-plugin-updater, passive mode)
$Update = '/P /UPDATE'
$UpdateAndRestart = '/P /R /UPDATE /ARGS'

function Invoke-Msi([string]$file, [string]$properties = '') {
  $log = Join-Path $env:RUNNER_TEMP 'msi.log'
  Write-Host "Installing $(Split-Path $file -Leaf)"
  $p = Start-Process msiexec -ArgumentList "/i `"$file`" /qn /norestart /l*v `"$log`" $properties" -PassThru -Wait
  if ($p.ExitCode -ne 0) { Get-Content $log -Tail 60; throw "msiexec ended with $($p.ExitCode)" }
}

# Reads a property without installing anything
function Get-MsiProperty([string]$file, [string]$name) {
  $msi = New-Object -ComObject WindowsInstaller.Installer
  $db = $msi.OpenDatabase((Resolve-Path $file).Path, 0)
  $view = $db.OpenView("SELECT Value FROM Property WHERE Property = '$name'")
  $null = $view.Execute()
  $record = $view.Fetch()
  $record.GetType().InvokeMember('StringData', 'GetProperty', $null, $record, @(1))
}

# --- the library ---

function New-Library {
  $song = Join-Path $Data 'library\01TESTSONG0000000000000000'
  New-Item -ItemType Directory -Force $song, "$song\takes", "$Data\stats", "$LocalData\mcp" | Out-Null
  Copy-Item "$PSScriptRoot\..\..\..\packages\fixtures\valid\minimal.json" "$song\song.json"
  $bytes = [byte[]]::new(300000); [Random]::new(1).NextBytes($bytes)
  [IO.File]::WriteAllBytes("$song\takes\take.bin", $bytes)
  Set-Content "$Data\stats\marker.txt" 'practice stats'
  Set-Content "$Data\marker.txt" 'marker'
  Set-Content "$LocalData\mcp\marker.txt" 'marker'
  $script:library = @{}
  foreach ($f in "$song\song.json", "$song\takes\take.bin", "$Data\stats\marker.txt", "$Data\marker.txt", "$LocalData\mcp\marker.txt") {
    $script:library[$f] = (Get-FileHash $f).Hash
  }
}

function Check-Library {
  foreach ($f in $script:library.Keys) {
    $same = (Test-Path $f) -and (Get-FileHash $f).Hash -eq $script:library[$f]
    Check "data untouched: $(Split-Path $f -Leaf)" $same "$f is gone or changed"
  }
}

# --- what is installed ---

function Get-Entries {
  foreach ($root in $UninstallKeys) {
    if (-not (Test-Path $root)) { continue }
    Get-ChildItem $root | ForEach-Object { Get-ItemProperty $_.PSPath } | Where-Object { $_.PSObject.Properties['DisplayName'] -and $_.DisplayName -in $Old, $New }
  }
}

function Get-Shortcuts {
  $shell = New-Object -ComObject WScript.Shell
  $dirs = $StartMenu, "$env:ProgramData\Microsoft\Windows\Start Menu\Programs", $DesktopFolder, "$env:PUBLIC\Desktop"
  Get-ChildItem $dirs -Recurse -Filter *.lnk -ErrorAction SilentlyContinue | ForEach-Object {
    $target = $shell.CreateShortcut($_.FullName).TargetPath
    if ($_.BaseName -in $Old, $New -or $target -like "*\$Exe") {
      [pscustomobject]@{ Name = $_.BaseName; Path = $_.FullName; Target = $target }
    }
  }
}

function Check-Entries([string[]]$names) {
  $have = @(Get-Entries | ForEach-Object DisplayName | Sort-Object)
  Check "entries in Apps: $($names -join ', ')" (($have -join ',') -eq (($names | Sort-Object) -join ',')) "found: $($have -join ', ')"
}

function Check-Shortcuts([string]$name, [bool]$desktop) {
  $all = @(Get-Shortcuts)
  $dead = @($all | Where-Object { -not $_.Target -or -not (Test-Path $_.Target) })
  Check 'no dead shortcuts' ($dead.Count -eq 0) ($dead | Format-List | Out-String)
  $start = @($all | Where-Object { $_.Name -eq $name -and $_.Path -like '*\Start Menu\*' })
  Check "$name is in the Start menu once" ($start.Count -eq 1) ($all | Format-List | Out-String)
  $onDesktop = @($all | Where-Object { $_.Name -eq $name -and $_.Path -notlike '*\Start Menu\*' })
  Check "$name on the desktop: $desktop" (($onDesktop.Count -eq 1) -eq $desktop) ($all | Format-List | Out-String)
}

# HKEY_CLASSES_ROOT is what Explorer uses: the user's and the computer's entries together.
function Check-FileType([string]$folder) {
  $class = (Get-Item 'Registry::HKEY_CLASSES_ROOT\.fretline').GetValue('')
  $command = (Get-Item "Registry::HKEY_CLASSES_ROOT\$class\shell\open\command" -ErrorAction SilentlyContinue)?.GetValue('')
  Check ".fretline opens $folder\$Exe" ("$command" -like "*$folder\$Exe*" -and (Test-Path "$folder\$Exe")) "class '$class', command '$command'"
}

function Check-Gone([string]$folder) { Check "folder is gone: $folder" (-not (Test-Path $folder)) (Get-ChildItem $folder -ErrorAction SilentlyContinue | Out-String) }

function Check-Installed([string]$name, [string]$folder, [bool]$desktop) {
  $entry = @(Get-Entries | Where-Object DisplayName -eq $name)[0]
  Check "$name is version $NewVersion" ($entry.DisplayVersion -eq $NewVersion) $entry.DisplayVersion
  Check-Shortcuts $name $desktop
  Check-FileType $folder
  Check-Library
}

function Get-App { Get-Process fretline -ErrorAction SilentlyContinue }
function Stop-App { Get-App | Stop-Process -Force; Start-Sleep 2 }
function Wait-App([string]$folder) {
  for ($i = 0; $i -lt 60; $i++) {
    $app = Get-App | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
    if ($app) { break }
    Start-Sleep 1
  }
  Check "the app runs from $folder" ($app -and $app.Path -eq "$folder\$Exe") "running: $($app.Path)"
}

function Install-Old([int]$back = 0, [string]$arguments = '/S', [string]$folder = "$env:LOCALAPPDATA\$Old") {
  Step 'Install the published release'
  Invoke-Installer (Get-Published $back '_x64-setup.exe') $arguments
  Check 'the old app is installed' (Test-Path "$folder\$Exe") $folder
  Check-Entries $Old
  New-Library
}

# --- the cases ---

$OldFolder = "$env:LOCALAPPDATA\$Old"
$NewFolder = "$env:LOCALAPPDATA\$New"

switch ($Case) {
  # An ordinary update must never remove itself. The uninstaller deletes this registry key and the
  # shortcuts, so a value and a missing desktop shortcut that survive prove it did not run.
  'same-name' {
    Install-Old
    $key = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$Old"
    Set-ItemProperty $key 'InstallerTest' 'still here'
    Remove-Item "$DesktopFolder\$Old.lnk"
    $shortcut = (Get-Item "$StartMenu\$Old.lnk").CreationTimeUtc
    Step 'Update to a build with the same name'
    Invoke-Installer (Get-Built $Old '_x64-setup.exe') $UpdateAndRestart
    Wait-App $OldFolder
    Stop-App
    Check 'the uninstaller did not run' ((Get-ItemProperty $key).PSObject.Properties['InstallerTest'].Value -eq 'still here') 'the uninstall entry was recreated'
    Check 'the Start menu shortcut is the same file' ((Get-Item "$StartMenu\$Old.lnk").CreationTimeUtc -eq $shortcut) 'recreated'
    Check-Entries $Old
    Check-Installed $Old $OldFolder $false
  }

  'rename' {
    Install-Old
    Step 'Update to the renamed build, as the updater does'
    Invoke-Installer (Get-Built $New '_x64-setup.exe') $UpdateAndRestart
    Wait-App $NewFolder
    Stop-App
    Check-Entries $New
    Check-Gone $OldFolder
    Check-Installed $New $NewFolder $true

    Step 'The next update after the rename'
    Remove-Item "$DesktopFolder\$New.lnk"
    Invoke-Installer (Get-Built $New '_x64-setup.exe') $Update
    Check-Entries $New
    Check-Installed $New $NewFolder $false

    Step 'Uninstall, and install again'
    Invoke-Installer "$NewFolder\uninstall.exe" "/S _?=$NewFolder"
    Check-Entries @()
    Check-Library
    Invoke-Installer (Get-Built $New '_x64-setup.exe') '/S'
    Check-Entries $New
    Check-Installed $New $NewFolder $true
  }

  # A folder with a space, holding a file that isn't ours. The desktop shortcut was removed.
  'custom-folder' {
    $folder = 'C:\Music Apps\My Player'
    Install-Old 0 "/S /D=$folder" $folder
    Set-Content "$folder\notes.txt" 'mine'
    Remove-Item "$DesktopFolder\$Old.lnk"
    Step 'Update to the renamed build'
    Invoke-Installer (Get-Built $New '_x64-setup.exe') $Update
    Check-Entries $New
    $left = @(Get-ChildItem $folder | ForEach-Object Name)
    Check "only the user's own file is left in the old folder" (($left -join ',') -eq 'notes.txt') ($left -join ', ')
    Check-Installed $New $NewFolder $false
  }

  'app-running' {
    Install-Old
    Start-Process "$OldFolder\$Exe"
    Wait-App $OldFolder
    Step 'Update to the renamed build while the old app is open'
    Invoke-Installer (Get-Built $New '_x64-setup.exe') $UpdateAndRestart
    Wait-App $NewFolder
    Check 'only one copy runs' (@(Get-App).Count -eq 1) (Get-App | Out-String)
    Stop-App
    Check-Entries $New
    Check-Gone $OldFolder
    Check-Installed $New $NewFolder $true
  }

  'uninstaller-fails' {
    Install-Old
    Move-Item "$OldFolder\uninstall.exe" "$env:RUNNER_TEMP\uninstall.exe"
    foreach ($broken in 'ends with an error', 'is missing') {
      Step "Update to the renamed build when the old uninstaller $broken"
      if ($broken -eq 'is missing') { Remove-Item "$OldFolder\uninstall.exe" }
      else { Copy-Item "$env:SystemRoot\System32\where.exe" "$OldFolder\uninstall.exe" }
      Invoke-Installer (Get-Built $New '_x64-setup.exe') $Update
      Check-Entries $Old, $New
      Check 'the old copy is still whole' (Test-Path "$OldFolder\$Exe") $OldFolder
      Check-Installed $New $NewFolder $true
    }
    Step 'The next update tries again'
    Move-Item "$env:RUNNER_TEMP\uninstall.exe" "$OldFolder\uninstall.exe"
    Invoke-Installer (Get-Built $New '_x64-setup.exe') $Update
    Check-Entries $New
    Check-Gone $OldFolder
    Check-Installed $New $NewFolder $true
  }

  # By hand and silently, which also creates the shortcuts of a normal install
  'two-versions-back' {
    Install-Old 2
    Step 'Install the renamed build over it'
    Invoke-Installer (Get-Built $New '_x64-setup.exe') '/S'
    Check-Entries $New
    Check-Gone $OldFolder
    Check-Installed $New $NewFolder $true
  }

  { $_ -in 'msi-same-name', 'msi-rename' } {
    $name = if ($Case -eq 'msi-rename') { $New } else { $Old }
    $published = Get-Published 0 '.msi'
    $built = Get-Built $name '.msi'
    Step 'Compare the upgrade codes'
    $codes = $published, (Get-Published 2 '.msi'), $built | ForEach-Object { Get-MsiProperty $_ 'UpgradeCode' }
    Check "one upgrade code in all: $($codes[0])" ("$($codes[0])" -match '^\{[0-9A-F-]{36}\}$' -and @($codes | Sort-Object -Unique).Count -eq 1) ($codes -join ', ')
    Step 'Install the published release'
    Invoke-Msi $published
    Check-Entries $Old
    New-Library
    $folder = "$env:ProgramFiles\$name"
    Step "Update to $name"
    Invoke-Msi $built
    Check-Entries $name
    if ($name -ne $Old) { Check-Gone "$env:ProgramFiles\$Old" }
    Check-Installed $name $folder $true
  }

  # The desktop shortcut was removed, and so must stay away
  'msi-custom-folder' {
    $folder = 'C:\Music Apps\My Player'
    Step 'Install the published release'
    Invoke-Msi (Get-Published 0 '.msi') "INSTALLDIR=`"$folder`""
    Check 'the old app is installed' (Test-Path "$folder\$Exe") $folder
    Check-Entries $Old
    Remove-Item "$env:PUBLIC\Desktop\$Old.lnk"
    New-Library
    Step "Update to $New"
    Invoke-Msi (Get-Built $New '.msi')
    Check-Entries $New
    Check-Gone $folder
    Check-Installed $New "$env:ProgramFiles\$New" $false
  }

  default { throw "Unknown case $Case" }
}

if ($script:failures) { throw "$script:failures checks failed" }
Write-Host "`nAll checks passed"
