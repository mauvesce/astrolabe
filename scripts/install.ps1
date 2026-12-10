[CmdletBinding()]
param(
    [string]$Tag = "",
    [string]$Repo = "mauvesce/astrolabe",
    [switch]$Silent
)

$ErrorActionPreference = "Stop"
$AppName = "Astrolabe"

$apiUrl = if ($Tag) {
    "https://api.github.com/repos/$Repo/releases/tags/$Tag"
} else {
    "https://api.github.com/repos/$Repo/releases/latest"
}

Write-Host "Fetching release metadata for $Repo..."
$headers = @{ "User-Agent" = "Astrolabe-Installer" }
$release = Invoke-RestMethod -Uri $apiUrl -Headers $headers

if (-not $release.tag_name) {
    throw "Could not determine release tag. Pass it manually, e.g.: -Tag v0.1.8"
}

$resolvedTag = $release.tag_name
$asset = $release.assets | Where-Object { $_.name -match '-setup\.exe$' } | Select-Object -First 1
if (-not $asset) {
    $asset = $release.assets | Where-Object { $_.name -match '\.msi$' } | Select-Object -First 1
}
if (-not $asset) {
    throw "No Windows installer (.exe or .msi) found in release $resolvedTag."
}

$tmpPath = Join-Path $env:TEMP $asset.name
Write-Host "Downloading $($asset.name) ($resolvedTag)..."
Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $tmpPath -UseBasicParsing

# Stop running instances before updating
foreach ($proc in @($AppName, "astrolabe-server")) {
    Get-Process -Name $proc -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
}

Write-Host "Running installer..."
try {
    if ($asset.name -match '\.msi$') {
        $msiArgs = if ($Silent) { @("/i", $tmpPath, "/qn", "/norestart") } else { @("/i", $tmpPath) }
        Start-Process -FilePath "msiexec.exe" -ArgumentList $msiArgs -Wait
    } else {
        $exeArgs = if ($Silent) { @("/S") } else { @() }
        if ($exeArgs.Count -gt 0) {
            Start-Process -FilePath $tmpPath -ArgumentList $exeArgs -Wait
        } else {
            Start-Process -FilePath $tmpPath -Wait
        }
    }
    Write-Host "$AppName $resolvedTag installation complete."
} finally {
    Remove-Item -Path $tmpPath -Force -ErrorAction SilentlyContinue
}
