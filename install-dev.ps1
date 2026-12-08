$ErrorActionPreference = "Stop"

$source = Split-Path -Parent $MyInvocation.MyCommand.Path
$extensionsRoot = Join-Path $env:APPDATA "Adobe\CEP\extensions"
$target = Join-Path $extensionsRoot "com.sakugabridge.ae"

if ((Resolve-Path $source).Path.TrimEnd('\') -ieq $target.TrimEnd('\')) {
  Write-Host "SakugaBridge is already running from its install folder. Nothing to copy."
} else {
  New-Item -ItemType Directory -Force -Path $target | Out-Null
  # Mirror instead of copy-over: a plain recursive copy onto an older install
  # nests folders (css\css, host\host) and leaves removed files behind.
  & robocopy $source $target /MIR /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) {
    throw "Copy failed (robocopy exit code $LASTEXITCODE)."
  }
}

# Unsigned panels only load when CEP debug mode is on for the host's CSXS version.
foreach ($version in 9, 10, 11, 12) {
  $key = "HKCU:\Software\Adobe\CSXS.$version"
  New-Item -Path $key -Force | Out-Null
  New-ItemProperty -Path $key -Name "PlayerDebugMode" -Value "1" `
    -PropertyType String -Force | Out-Null
}

Write-Host ""
Write-Host "SakugaBridge installed to:"
Write-Host $target
Write-Host ""
Write-Host "Restart After Effects, then open Window > Extensions > SakugaBridge."
