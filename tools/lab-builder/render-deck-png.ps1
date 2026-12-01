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
if (Get-Process POWERPNT -ErrorAction SilentlyContinue) { throw "PowerPoint is already running; not touching it. Close it and run again." }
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
  for ($i = 0; $i -lt 40 -and (Get-Process POWERPNT -ErrorAction SilentlyContinue); $i++) { Start-Sleep -Milliseconds 250 }
}
