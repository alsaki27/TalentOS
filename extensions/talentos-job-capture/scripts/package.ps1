$ErrorActionPreference = 'Stop'
$sourceRoot = Split-Path -Parent $PSScriptRoot
$repoRoot = Resolve-Path (Join-Path $sourceRoot '..\..')
$stageRoot = Join-Path $env:TEMP "talentos-job-capture-package-$([guid]::NewGuid().ToString('N'))"
$sourceUri = [System.Uri]($sourceRoot.TrimEnd('\') + '\')
$outputPath = Join-Path $repoRoot 'outputs\talentos-job-capture-1.4.10-2026-12-28.zip'

New-Item -ItemType Directory -Path $stageRoot | Out-Null
try {
  Get-ChildItem -LiteralPath $sourceRoot -File -Recurse |
    Where-Object { $_.FullName -notmatch '\\(?:tests|scripts)\\' -and $_.Name -ne 'package.json' } |
    ForEach-Object {
      $relative = [System.Uri]::UnescapeDataString($sourceUri.MakeRelativeUri([System.Uri]$_.FullName).ToString()).Replace('/', '\')
      $target = Join-Path $stageRoot $relative
      New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
      Copy-Item -LiteralPath $_.FullName -Destination $target
    }

  Compress-Archive -Path (Join-Path $stageRoot '*') -DestinationPath $outputPath -CompressionLevel Optimal -Force
  Write-Output "Packaged $outputPath"
}
finally {
  $tempRoot = [System.IO.Path]::GetFullPath($env:TEMP).TrimEnd([System.IO.Path]::DirectorySeparatorChar) + [System.IO.Path]::DirectorySeparatorChar
  $resolvedStage = [System.IO.Path]::GetFullPath($stageRoot)
  if ($resolvedStage.StartsWith($tempRoot, [System.StringComparison]::OrdinalIgnoreCase) -and
      (Split-Path -Leaf $resolvedStage).StartsWith('talentos-job-capture-package-', [System.StringComparison]::Ordinal)) {
    Remove-Item -LiteralPath $resolvedStage -Recurse -Force
  }
}
