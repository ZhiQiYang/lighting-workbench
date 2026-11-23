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
$lastTask = $null
$sameTask = 0
# 路線圖上第一個沒打勾的任務。
function Current-Task {
  $match = Select-String -Path (Join-Path $root 'docs\路線圖.md') -Pattern '^- \[ \] (\d+\.\d+)' -Encoding utf8 | Select-Object -First 1
  if ($match) { $match.Matches[0].Groups[1].Value } else { $null }
}
Write-Log "自動駕駛開始（最多 $MaxRounds 輪）"

for ($round = 1; $round -le $MaxRounds; $round++) {
  if (Test-Path (Join-Path $root 'STOP')) { Write-Log '看到 STOP 檔，停止。'; break }
  if (Test-Path (Join-Path $root 'AUTOPILOT-STOP.md')) { Write-Log 'Codex 要求停下，原因見 AUTOPILOT-STOP.md。'; break }

  $roundPrompt = $prompt
  if ($testFails -gt 0) { $roundPrompt += "`n注意：上一輪結束時 npm test 回報「弄壞了」（結束碼 1）。這一輪先修好，再做別的。`n" }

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

  # npm test 結束碼：0＝全部通過、2＝只有目前任務還沒完成（進行中，照樣存檔）、1＝弄壞了（不存檔）。
  # 直接呼叫 node，結束碼才不會被 npm 改寫。
  node tests/run-all.js *> (Join-Path $logDir "test-$stamp.log")
  $result = $LASTEXITCODE
  $task = Current-Task
  git add -A
  $changed = (git status --porcelain).Length -gt 0
  if ($result -eq 0 -or $result -eq 2) {
    $testFails = 0
    $state = if ($result -eq 0) { '測試通過' } else { "進行中，目前任務 $task" }
    if ($changed) {
      git commit -q -m "自動駕駛第 $round 輪（$state）"
      git push -q 2>&1 | Out-Null
      if ($LASTEXITCODE -eq 0) { Write-Log "$state，已存檔並推上 GitHub。" }
      else { Write-Log "$state，已存檔；推上 GitHub 失敗（多半是網路），下一輪會一起補推。" }
    } else {
      Write-Log "$state，這一輪沒有改動。"
    }
  } else {
    $testFails++
    git reset -q
    Write-Log "弄壞了既有功能（連續第 $testFails 輪），改動先保留不存檔，下一輪修。"
    if ($testFails -ge 3) { Write-Log '連續 3 輪都有東西壞掉，停止。'; break }
  }
  # 同一個任務做太久就停下，不要空轉耗用量。
  if ($task -and $task -eq $lastTask) { $sameTask++ } else { $sameTask = 1; $lastTask = $task }
  if ($sameTask -ge 8) { Write-Log "任務 $task 已經連續 8 輪沒有完成，停止。請看進度日誌。"; break }
}

if (Test-Path (Join-Path $root 'AUTOPILOT-STOP.md')) {
  git add -A
  if ((git status --porcelain).Length -gt 0) { git commit -q -m '自動駕駛停下（見 AUTOPILOT-STOP.md）'; git push -q }
}
Write-Log '自動駕駛結束。'
