<#
.SYNOPSIS
  Renders .pptx files to PNG pictures with Microsoft PowerPoint (through COM, with no window), for a visual check of a deck.

.DESCRIPTION
  Writes one folder per deck under OutDir, with Slide1.PNG, Slide2.PNG, and so on. It refuses to run when PowerPoint is
  already open, so it can never touch anyone's open documents; it opens each file read-only and closes it, and it quits the
  PowerPoint it started. Needs Windows with desktop PowerPoint. Nothing in the portal depends on this script (the portal
  builds decks in pure Node); it is a QA aid. The structural checks run without it: node tools/lab-builder/check-deck-design.mjs.

.EXAMPLE
  powershell -File tools/lab-builder/render-deck-png.ps1 -InDir .\decks -OutDir .\png
  powershell -File tools/lab-builder/render-deck-png.ps1 -InDir .\decks -OutDir .\png -Files "Training deck - Complete.pptx" -Width 1920
#>
param(
  [Parameter(Mandatory = $true)][string]$InDir,
  [Parameter(Mandatory = $true)][string]$OutDir,
  [string[]]$Files = @(),
  [int]$Width = 1600
)

$ErrorActionPreference = "Stop"
# Several sessions can ask for a render at once. A machine-wide lock makes them take turns, so one run never sees
# the PowerPoint another run started and refuses.
$renderLock = New-Object System.Threading.Mutex($false, "Global\CopilotStudioLabs.PowerPointRender")
$haveLock = $false
try { $haveLock = $renderLock.WaitOne([TimeSpan]::FromMinutes(20)) } catch [System.Threading.AbandonedMutexException] { $haveLock = $true }
if (-not $haveLock) { throw "Another render has held the PowerPoint lock for 20 minutes. Try again later." }
# A PowerPoint the previous render just quit can take a while to exit; only one that stays up is someone else's.
for ($i = 0; $i -lt 160 -and (Get-Process POWERPNT -ErrorAction SilentlyContinue); $i++) { Start-Sleep -Milliseconds 250 }
if (Get-Process POWERPNT -ErrorAction SilentlyContinue) { $renderLock.ReleaseMutex(); throw "PowerPoint is already running; not touching it. Close it and run again." }
New-Item -ItemType Directory -Force $OutDir | Out-Null
$ppt = New-Object -ComObject PowerPoint.Application
try {
  $names = if ($Files.Count) { $Files } else { Get-ChildItem $InDir -Filter *.pptx | Select-Object -ExpandProperty Name }
  foreach ($n in $names) {
    $source = Join-Path (Resolve-Path $InDir) $n
    $dest = Join-Path (Resolve-Path $OutDir) ([IO.Path]::GetFileNameWithoutExtension($n))
    New-Item -ItemType Directory -Force $dest | Out-Null
    # ReadOnly, Untitled, WithWindow = false
    $presentation = $ppt.Presentations.Open($source, -1, -1, 0)
    try {
      $presentation.Export($dest, "PNG", $Width, [int]($Width * 9 / 16))
      "{0}: {1} slides" -f $n, $presentation.Slides.Count
    } finally {
      $presentation.Close()
    }
  }
} finally {
  $ppt.Quit()
  [void][Runtime.InteropServices.Marshal]::ReleaseComObject($ppt)
  [GC]::Collect(); [GC]::WaitForPendingFinalizers()
  for ($i = 0; $i -lt 160 -and (Get-Process POWERPNT -ErrorAction SilentlyContinue); $i++) { Start-Sleep -Milliseconds 250 }
  $renderLock.ReleaseMutex()
}
