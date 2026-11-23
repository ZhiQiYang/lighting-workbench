# 自動駕駛：讓 Codex 一輪做一個任務，測試通過就存檔並推上 GitHub，接著做下一輪。
#
# 開始：在專案資料夾執行
#   powershell -ExecutionPolicy Bypass -File tools\autopilot.ps1
# 想停：在專案根目錄建立一個叫 STOP 的空檔案（目前這一輪做完就停），或直接關掉視窗。
#
# 會自己停下來的情況：
#   - Codex 建立了 AUTOPILOT-STOP.md（需要使用者決定、需要照片、或全部完成）
#   - 連續 3 輪測試沒過，或連續 2 輪 Codex 執行失敗
#   - 做滿 MaxRounds 輪
param(
  [int]$MaxRounds = 60,
  [string]$Model = ''
)

$ErrorActionPreference = 'Stop'
# 傳給 Codex 的中文提示一律用 UTF-8，避免亂碼。
$OutputEncoding = [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$logDir = Join-Path $root 'reports\autopilot'
New-Item -ItemType Directory -Force $logDir | Out-Null
$log = Join-Path $logDir 'autopilot.log'
function Write-Log([string]$text) {
  $line = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $text
  Write-Host $line
  Add-Content -Path $log -Value $line -Encoding utf8
}

$prompt = Get-Content (Join-Path $PSScriptRoot 'autopilot-prompt.md') -Raw -Encoding utf8
$testFails = 0
$codexFails = 0
Write-Log "自動駕駛開始（最多 $MaxRounds 輪）"

for ($round = 1; $round -le $MaxRounds; $round++) {
  if (Test-Path (Join-Path $root 'STOP')) { Write-Log '看到 STOP 檔，停止。'; break }
  if (Test-Path (Join-Path $root 'AUTOPILOT-STOP.md')) { Write-Log 'Codex 要求停下，原因見 AUTOPILOT-STOP.md。'; break }

  $roundPrompt = $prompt
  if ($testFails -gt 0) { $roundPrompt += "`n注意：上一輪結束時 npm test 沒有通過。這一輪先讓測試通過，再做別的。`n" }

  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $lastMessage = Join-Path $logDir "round-$stamp.md"
  Write-Log "第 $round 輪開始"
  # 完全存取、不逐步確認（D23，使用者決定）：Windows 沙盒不讓 Codex 啟動瀏覽器，測試無法在沙盒裡跑。
  # 略過使用者設定檔（桌面版寫入的欄位，這版 CLI 讀不懂），需要的設定直接帶入。
  $codexArgs = @('exec', '--ignore-user-config', '--sandbox', 'danger-full-access', '-c', 'approval_policy="never"', '-C', $root, '-o', $lastMessage)
  if ($Model) { $codexArgs += @('-m', $Model) }
  $roundPrompt | & codex @codexArgs - 2>&1 | Out-File -FilePath (Join-Path $logDir "round-$stamp.log") -Encoding utf8
  if ($LASTEXITCODE -ne 0) {
    $codexFails++
    Write-Log "Codex 執行失敗（結束碼 $LASTEXITCODE），細節見 round-$stamp.log"
    if ($codexFails -ge 2) { Write-Log '連續 2 輪 Codex 執行失敗，停止。'; break }
    continue
  }
  $codexFails = 0
  if (Test-Path $lastMessage) { Write-Log ('Codex：' + ((Get-Content $lastMessage -Raw -Encoding utf8) -replace '\s+', ' ')) }

  npm test *> (Join-Path $logDir "test-$stamp.log")
  $passed = ($LASTEXITCODE -eq 0)
  git add -A
  $changed = (git status --porcelain).Length -gt 0
  if ($passed) {
    $testFails = 0
    if ($changed) {
      git commit -q -m "自動駕駛第 $round 輪（測試通過）"
      git push -q
      Write-Log '測試通過，已存檔並推上 GitHub。'
    } else {
      Write-Log '測試通過，這一輪沒有改動。'
    }
  } else {
    $testFails++
    git reset -q
    Write-Log "測試沒過（連續第 $testFails 輪），改動先保留不存檔，下一輪修。"
    if ($testFails -ge 3) { Write-Log '連續 3 輪測試沒過，停止。'; break }
  }
}

if (Test-Path (Join-Path $root 'AUTOPILOT-STOP.md')) {
  git add -A
  if ((git status --porcelain).Length -gt 0) { git commit -q -m '自動駕駛停下（見 AUTOPILOT-STOP.md）'; git push -q }
}
Write-Log '自動駕駛結束。'
