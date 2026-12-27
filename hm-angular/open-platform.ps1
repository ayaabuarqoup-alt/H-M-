param([switch]$NoBrowser, [switch]$Watch, [string]$NodePath)

$ErrorActionPreference = 'Stop'
$frontend = 'http://127.0.0.1:8770'
$apiPath = '/api/production-preview'
$logDirectory = Join-Path $PSScriptRoot 'data'
$errorLog = Join-Path $logDirectory 'angular-preview-errors.log'

function Test-Platform([string]$BaseUrl) {
    try {
        $snapshot = Invoke-RestMethod -Uri "$BaseUrl$apiPath" -TimeoutSec 2
        return ($null -ne $snapshot.catalog -and $null -ne $snapshot.machines)
    } catch {
        return $false
    }
}

function Start-PlatformProcess {
    $node = $NodePath
    if (-not $node -or -not (Test-Path -LiteralPath $node)) {
        $node = (Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
    }
    if (-not $node) {
        $runtime = Get-AppxPackage -Name OpenAI.CodexPrimaryRuntime | Sort-Object Version -Descending | Select-Object -First 1
        if ($runtime) { $node = Join-Path $runtime.InstallLocation 'dependencies\node\bin\node.exe' }
    }
    if (-not $node -or -not (Test-Path -LiteralPath $node)) {
        throw 'Node.js could not be found. Launch from Codex or install Node.js on this computer.'
    }
    New-Item -ItemType Directory -Force -Path $logDirectory | Out-Null
    Start-Process -FilePath $node -ArgumentList 'start-preview.mjs' -WorkingDirectory $PSScriptRoot -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $logDirectory 'angular-preview.log') -RedirectStandardError $errorLog -PassThru
}

if ($Watch) {
    New-Item -ItemType Directory -Force -Path $logDirectory | Out-Null
    $watchLog = Join-Path $logDirectory 'angular-watch.log'
    $process = $null
    # Keep the existing instance if the launcher was used before this task started.
    while ($true) {
        try {
            if ($process -and $process.HasExited) {
                Add-Content -LiteralPath $watchLog -Value "$(Get-Date -Format o) Angular exited with code $($process.ExitCode)."
                $process.Dispose()
                $process = $null
            }
            if (-not $process -and -not (Test-Platform $frontend) -and -not (Test-Platform 'http://127.0.0.1:8771')) {
                $process = Start-PlatformProcess
                Add-Content -LiteralPath $watchLog -Value "$(Get-Date -Format o) Started Angular preview process $($process.Id)."
            }
        } catch {
            Add-Content -LiteralPath $watchLog -Value "$(Get-Date -Format o) $($_.Exception.Message)"
        }
        Start-Sleep -Seconds 3
    }
}

if (-not (Test-Platform $frontend)) {
    # An existing backend can already be waiting for Angular's first build.
    if (-not (Test-Platform 'http://127.0.0.1:8771')) {
        $process = Start-PlatformProcess
    }

    $deadline = (Get-Date).AddSeconds(45)
    do {
        if (Test-Platform $frontend) { break }
        if ($process -and $process.HasExited) { break }
        Start-Sleep -Milliseconds 700
    } while ((Get-Date) -lt $deadline)

    if (-not (Test-Platform $frontend)) {
        if (Test-Path -LiteralPath $errorLog) { Get-Content -LiteralPath $errorLog -Tail 8 }
        throw 'H&M did not finish starting. See the preview log in the data folder.'
    }
}

if (-not $NoBrowser) { Start-Process -FilePath "$frontend/#welcome" }
