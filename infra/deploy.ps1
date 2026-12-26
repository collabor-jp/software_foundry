# 利用企業の PC から、社内の環境にソフトウェアファウンドリをデプロイする（infra/README.md の「7.」。B-158）
# GitHub への接続（CodeConnections）を作れない企業のためのやり方。GitHub の push で出すやり方（.github/workflows/deploy.yml）と同じ手順
# （infra/deploy-build.sh）を、利用企業の AWS の CodeBuild（infra/deploy-pipeline.yaml の Source=s3）で流す
#   1. main にいて、コミットしていない変更がなく、HEAD が origin の main と同じで、AWS にログインしていて（B-161）、ビルドが動いていないことを確かめる（でなければ何もしない）
#   2. HEAD を zip にして、「7.0.」のバケットの deploy/ に置く
#   3. zip の SHA-256 とコミットを渡してビルドを始め、終わるまで段階を出し、最後にログの終わりと結果を出す
#   4. zip を消す
# 使い方（リポジトリの直下。Windows PowerShell 5.1 でも動く）: powershell -ExecutionPolicy Bypass -File infra\deploy.ps1 [-Project factory-deploy] [-Region ap-northeast-1]
# 終わり方: デプロイが通れば 0、断ったときと失敗したときは 1
param(
  [string]$Project = 'factory-deploy',
  [string]$Region = $(if ($env:AWS_REGION) { $env:AWS_REGION } else { 'ap-northeast-1' })
)
$ErrorActionPreference = 'Stop'
# aws と git の出力（日本語のログを含む）を UTF-8 で読む
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
# AWS CLI（Python）は、これがないと Windows の既定の文字コード（Shift_JIS）で書き、ログの日本語が化ける
$env:PYTHONUTF8 = '1'
Set-Location (Split-Path -Parent $PSScriptRoot)

function Stop-Deploy([string]$Reason) {
  Write-Host "デプロイしません: $Reason" -ForegroundColor Red
  exit 1
}

# ネイティブのコマンドを流し、失敗したら止める（PowerShell 5.1 は終了コードで止まらないため）
function Invoke-Tool([string]$Exe, [string[]]$ToolArgs) {
  $out = & $Exe @ToolArgs
  if ($LASTEXITCODE -ne 0) { throw "$Exe $($ToolArgs[0]) $($ToolArgs[1]) が失敗しました（$LASTEXITCODE）" }
  return $out
}
function Invoke-Aws([string[]]$AwsArgs) { return Invoke-Tool 'aws' ($AwsArgs + @('--region', $Region)) }

# ===== 1. 出してよい状態かを確かめる（AC-226） =====
$branch = (Invoke-Tool 'git' @('branch', '--show-current')) -join ''
if ($branch -ne 'main') { Stop-Deploy "main にいません（いまは '$branch'）。git switch main で main にしてから流してください" }
$dirty = Invoke-Tool 'git' @('status', '--porcelain')
if ($dirty) { Stop-Deploy 'コミットしていない変更があります。コミットして origin に push するか、変更を戻してから流してください' }
Write-Host '== origin の main を取り直す'
Invoke-Tool 'git' @('fetch', '-q', 'origin', 'main') | Out-Null
$commit = (Invoke-Tool 'git' @('rev-parse', 'HEAD')) -join ''
$remote = (Invoke-Tool 'git' @('rev-parse', 'origin/main')) -join ''
if ($commit -ne $remote) { Stop-Deploy "HEAD（$($commit.Substring(0, 7))）が origin の main（$($remote.Substring(0, 7))）と違います。git push か git pull で揃えてから流してください（動いている版が、いつも利用企業の GitHub に残るように）" }

# B-161 AWS にログインしているかを、AWS に何かを問い合わせる前に確かめる（切れていると、この先の aws が「失敗しました（253）」とだけ出して止まるため）
# PowerShell 5.1 は、ErrorActionPreference が Stop のままだと、ネイティブのコマンドの標準エラーを捨てるだけで止まるので、ここだけ Continue にする
$ErrorActionPreference = 'Continue'
& aws sts get-caller-identity --region $Region --query Account --output text 2>$null | Out-Null
$signedIn = $LASTEXITCODE -eq 0
$ErrorActionPreference = 'Stop'
if (-not $signedIn) {
  $prof = if ($env:AWS_PROFILE) { $env:AWS_PROFILE } else { '（プロファイル名）' }
  Stop-Deploy "AWS にログインしていません（認証が切れています）。aws sso login --profile $prof でログインし、`$env:AWS_PROFILE = '$prof' を入れてから流してください"
}

$bucket = (Invoke-Aws @('codebuild', 'batch-get-projects', '--names', $Project,
  '--query', "projects[0].environment.environmentVariables[?name=='SOURCE_BUCKET'].value | [0]", '--output', 'text')) -join ''
if (-not $bucket -or $bucket -eq 'None') { Stop-Deploy "CodeBuild のプロジェクト $Project が無いか、Source=s3 で作られていません（infra/README.md の「7.2.B」）" }

$recent = @(Invoke-Aws @('codebuild', 'list-builds-for-project', '--project-name', $Project, '--max-items', '5', '--query', 'ids', '--output', 'text') | ForEach-Object { $_ -split '\s+' } | Where-Object { $_ -and $_ -ne 'None' })
if ($recent.Count -gt 0) {
  $running = (Invoke-Aws (@('codebuild', 'batch-get-builds', '--ids') + $recent + @('--query', "builds[?buildStatus=='IN_PROGRESS'].id", '--output', 'text'))) -join ''
  if ($running) { Stop-Deploy "デプロイのビルドがもう動いています（$running）。終わってから流してください" }
}

# ===== 2. HEAD を zip にして S3 に置く =====
# 改行を CRLF に変えない（core.autocrlf のままだと、シェルのスクリプトが CodeBuild で動かない）
$short = $commit.Substring(0, 7)
$key = "deploy/$short-$(Get-Date -Format 'yyyyMMdd-HHmmss').zip"
$zip = Join-Path ([System.IO.Path]::GetTempPath()) "factory-deploy-$short.zip"
Invoke-Tool 'git' @('-c', 'core.autocrlf=false', '-c', 'core.eol=lf', 'archive', '--format=zip', '-o', $zip, 'HEAD') | Out-Null
$sha = (Get-FileHash -Algorithm SHA256 -Path $zip).Hash.ToLowerInvariant()
Write-Host "== ソースを置く: s3://$bucket/$key（コミット $short）"
try {
  Invoke-Aws @('s3', 'cp', '--no-progress', '--only-show-errors', $zip, "s3://$bucket/$key") | Out-Null

  # ===== 3. ビルドを始めて、終わるまで待つ =====
  $buildId = (Invoke-Aws @('codebuild', 'start-build', '--project-name', $Project, '--environment-variables-override',
    "name=SOURCE_KEY,value=$key,type=PLAINTEXT", "name=SOURCE_SHA256,value=$sha,type=PLAINTEXT", "name=SOURCE_COMMIT,value=$commit,type=PLAINTEXT",
    '--query', 'build.id', '--output', 'text')) -join ''
  Write-Host "== ビルドを始めました: $buildId（イメージを作って入れ替えるまで 20〜40 分ほど）"
  $last = ''
  while ($true) {
    Start-Sleep -Seconds 10
    $state = (Invoke-Aws @('codebuild', 'batch-get-builds', '--ids', $buildId, '--query', 'builds[0].[buildStatus,currentPhase]', '--output', 'text')) -join ' '
    if ($state -ne $last) { Write-Host "   $(Get-Date -Format 'HH:mm:ss') $state"; $last = $state }
    if (-not $state.StartsWith('IN_PROGRESS')) { break }
  }
  $status = ($state -split '\s+')[0]

  # ログの終わりを出す（全体は CloudWatch Logs に 30 日残る）
  $log = Invoke-Aws @('codebuild', 'batch-get-builds', '--ids', $buildId, '--query', 'builds[0].logs.[groupName,streamName]', '--output', 'text')
  $group, $stream = ($log -join ' ') -split '\s+'
  if ($stream -and $stream -ne 'None') {
    Write-Host "== ログの終わり（全体は CloudWatch Logs の $group / $stream）"
    # PowerShell 5.1 の ConvertFrom-Json は配列を 1 つのまとまりで渡すので、foreach で 1 行ずつ出す
    $events = Invoke-Aws @('logs', 'get-log-events', '--log-group-name', $group, '--log-stream-name', $stream, '--limit', '200',
      '--query', 'events[].message', '--output', 'json') | Out-String | ConvertFrom-Json
    foreach ($m in $events) { Write-Host $m.TrimEnd() }
  }
}
finally {
  # ===== 4. zip を消す =====
  Remove-Item -Force -ErrorAction SilentlyContinue $zip
  & aws s3 rm --only-show-errors --region $Region "s3://$bucket/$key" | Out-Null
}

if ($status -eq 'SUCCEEDED') {
  Write-Host "デプロイしました（コミット $short）。ソフトウェアファウンドリの URL でログインして確かめてください" -ForegroundColor Green
  exit 0
}
Write-Host "デプロイが失敗しました（$status）。上のログで理由を確かめてください。前の版に戻すときは infra/README.md の「8.」" -ForegroundColor Red
exit 1
