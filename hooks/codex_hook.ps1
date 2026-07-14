$ErrorActionPreference = 'SilentlyContinue'

try {
    $raw = [Console]::In.ReadToEnd()
    if ([string]::IsNullOrWhiteSpace($raw)) { exit 0 }
    $data = $raw | ConvertFrom-Json
    $eventName = [string]$data.hook_event_name
    $state = switch ($eventName) {
        'SessionStart' { 'idle' }
        'UserPromptSubmit' { 'running' }
        'PreToolUse' { 'running' }
        'PermissionRequest' { 'needs-input' }
        'PostToolUse' {
            if ($raw -match '"is_error"\s*:\s*true|"error"\s*:\s*\{') { 'blocked' } else { 'running' }
        }
        'Stop' {
            if ($raw -match '"status"\s*:\s*"(failed|error|blocked)"') { 'blocked' } else { 'ready' }
        }
        default { 'running' }
    }
    $payload = @{
        sessionId = [string]$data.session_id
        turnId = [string]$data.turn_id
        cwd = [string]$data.cwd
        event = $eventName
        state = $state
        model = [string]$data.model
        toolName = [string]$data.tool_name
        transcriptPath = [string]$data.transcript_path
    } | ConvertTo-Json -Compress
    Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:37241/api/event' -ContentType 'application/json; charset=utf-8' -Body $payload -TimeoutSec 1 | Out-Null
} catch {
    # The pet must never block or fail a Codex hook when it is not running.
}

exit 0
