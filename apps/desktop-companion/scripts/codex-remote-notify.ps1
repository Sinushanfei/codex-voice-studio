param(
  [Parameter(Position = 0)]
  [string]$NotificationJson
)

$ErrorActionPreference = "Stop"

function Get-UserSetting([string]$Name) {
  $processValue = [Environment]::GetEnvironmentVariable($Name, "Process")
  if ($processValue) { return $processValue }
  return [Environment]::GetEnvironmentVariable($Name, "User")
}

function Write-RelayLog([string]$Message) {
  try {
    $directory = Join-Path $env:LOCALAPPDATA "Codex Voice Studio\logs"
    New-Item -ItemType Directory -Force -Path $directory | Out-Null
    Add-Content -Encoding UTF8 -Path (Join-Path $directory "remote-notify.log") -Value "$(Get-Date -Format o) $Message"
  } catch {
    # Notification hooks must not interfere with the Codex turn that completed.
  }
}

try {
  if (-not $NotificationJson) { exit 0 }
  $notification = $NotificationJson | ConvertFrom-Json
  if ($notification.type -ne "agent-turn-complete") { exit 0 }

  $text = [string]$notification.'last-assistant-message'
  if ([string]::IsNullOrWhiteSpace($text)) { exit 0 }

  $relayUrl = Get-UserSetting "VOICE_STUDIO_REMOTE_LOG_URL"
  if ([string]::IsNullOrWhiteSpace($relayUrl)) {
    Write-RelayLog "Skipped completed turn: VOICE_STUDIO_REMOTE_LOG_URL is not configured."
    exit 0
  }

  $hostId = Get-UserSetting "VOICE_STUDIO_REMOTE_HOST_ID"
  if ([string]::IsNullOrWhiteSpace($hostId)) { $hostId = $env:COMPUTERNAME }

  $threadId = [string]$notification.'thread-id'
  $turnId = [string]$notification.'turn-id'
  $workingDirectory = [string]$notification.cwd
  $sessionTitle = if ($workingDirectory) { Split-Path -Leaf $workingDirectory } else { $hostId }
  $sessionKey = if ($threadId) { "$hostId`:$threadId" } else { $hostId }

  $payload = @{
    hostId = $hostId
    sessionId = $threadId
    sessionKey = $sessionKey
    sessionTitle = $sessionTitle
    turnId = $turnId
    timestamp = (Get-Date).ToUniversalTime().ToString("o")
    text = $text
  } | ConvertTo-Json -Compress -Depth 4

  $headers = @{ "Content-Type" = "application/json" }
  $relayToken = Get-UserSetting "VOICE_STUDIO_REMOTE_LOG_TOKEN"
  if (-not [string]::IsNullOrWhiteSpace($relayToken)) {
    $headers.Authorization = "Bearer $relayToken"
  }

  $response = Invoke-RestMethod -Method Post -Uri $relayUrl -Headers $headers -Body $payload -TimeoutSec 10
  if ($response.ok -ne $true) {
    Write-RelayLog "Relay rejected completed turn: $($response.error)"
  }
} catch {
  Write-RelayLog "Failed to forward completed turn: $($_.Exception.Message)"
}

exit 0
