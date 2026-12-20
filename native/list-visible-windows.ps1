[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = "Continue"

$items = New-Object System.Collections.Generic.List[object]
$seen = @{}

foreach ($process in @(Get-Process -ErrorAction SilentlyContinue)) {
  if ($process.MainWindowHandle -eq 0) { continue }
  $title = $process.MainWindowTitle
  if ([string]::IsNullOrWhiteSpace($title)) { continue }
  $processName = $process.ProcessName + ".exe"
  $key = $processName.ToLowerInvariant()
  if ($seen.ContainsKey($key)) { continue }
  $seen[$key] = $true
  $items.Add([pscustomobject]@{
    pid = $process.Id
    processName = $processName
    title = $title.Trim()
  })
}

if ($items.Count -eq 0) {
  "[]"
} else {
  $items | ConvertTo-Json -Compress -Depth 3
}
