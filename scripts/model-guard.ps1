# paopaoAI 本地模型守卫
# 开机静默自检：权重缺失就自动补下，不缺就直接退出（不到 1 秒）。
# 由计划任务 paopaoAI-ModelGuard 调用，也可以手动运行。

$ErrorActionPreference = 'Stop'

$root = Join-Path (Split-Path $PSScriptRoot -Parent) 'local-ai'
$exe      = Join-Path $root 'ollama.exe'
$models   = Join-Path $root 'models'
$blobs    = Join-Path $models 'blobs'
$manifest = Join-Path $models 'manifests\registry.ollama.ai\library\qwen3.5\4b'
$logDir   = Join-Path $root 'logs'
$log      = Join-Path $logDir 'model-guard.log'
$pullLog  = Join-Path $logDir 'model-guard-pull.log'
$port     = 11436
$model    = 'qwen3.5:4b'

function Write-Log([string]$msg) {
    if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }
    $line = '[{0}] {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg
    Add-Content -Path $log -Value $line -Encoding UTF8
}

function Get-ModelSizes {
    $need = 0.0
    $have = 0.0
    $bad  = 0
    if (-not (Test-Path $manifest)) { return @{ Need = 0; Have = 0; Bad = -1 } }
    $man = Get-Content $manifest -Raw | ConvertFrom-Json
    $layers = @($man.config) + @($man.layers)
    foreach ($l in $layers) {
        if ($l.mediaType -notmatch 'image\.(model|projector)') { continue }
        $need += [double]$l.size
        $f = Join-Path $blobs ($l.digest -replace ':', '-')
        if (Test-Path $f) {
            $len = (Get-Item $f).Length
            $have += $len
            if ($len -ne [double]$l.size) { $bad++ }
        }
        else { $bad++ }
    }
    return @{ Need = $need; Have = $have; Bad = $bad }
}

$server = $null

try {
    if (-not (Test-Path $exe)) { Write-Log '找不到 ollama.exe，跳过'; exit 0 }

    $s = Get-ModelSizes
    if ($s.Bad -lt 0) { Write-Log '找不到模型清单，跳过'; exit 0 }
    if ($s.Bad -eq 0 -and $s.Have -ge $s.Need * 0.999) {
        # 健康：静默退出，不留日志噪音
        exit 0
    }

    Write-Log ('检测到模型不完整：应有 {0:N0} MB，实有 {1:N0} MB，缺 {2} 层，开始补下' -f ($s.Need / 1MB), ($s.Have / 1MB), $s.Bad)

    # 清代理：不清的话 manifest 请求会 EOF
    $env:HTTP_PROXY = ''
    $env:HTTPS_PROXY = ''
    $env:ALL_PROXY = ''
    $env:NO_PROXY = '*'
    $env:OLLAMA_MODELS = $models
    $env:OLLAMA_NO_CLOUD = '1'
    $env:OLLAMA_HOST = "127.0.0.1:$port"

    $server = Start-Process -FilePath $exe -ArgumentList 'serve' -PassThru -WindowStyle Hidden `
        -RedirectStandardError (Join-Path $env:TEMP 'paopao-guard.err.log') `
        -RedirectStandardOutput (Join-Path $env:TEMP 'paopao-guard.out.log')

    $ready = $false
    for ($i = 0; $i -lt 40; $i++) {
        Start-Sleep -Milliseconds 500
        try {
            Invoke-WebRequest "http://127.0.0.1:$port/api/version" -TimeoutSec 2 -UseBasicParsing | Out-Null
            $ready = $true
            break
        }
        catch { }
    }

    if (-not $ready) {
        Write-Log '下载服务启动失败，本次放弃'
        exit 1
    }

    for ($attempt = 1; $attempt -le 6; $attempt++) {
        & $exe pull $model *>> $pullLog
        $s2 = Get-ModelSizes
        if ($s2.Bad -eq 0 -and $s2.Have -ge $s2.Need * 0.999) {
            Write-Log '补下完成，权重已恢复'
            break
        }
        Write-Log ('第 {0} 次未完成（{1:N0}/{2:N0} MB），重试' -f $attempt, ($s2.Have / 1MB), ($s2.Need / 1MB))
        Start-Sleep -Seconds 5
    }

    $s3 = Get-ModelSizes
    if ($s3.Bad -ne 0) { Write-Log '本次未补齐，下次开机再试' }
}
catch {
    Write-Log ('异常：' + $_.Exception.Message)
}
finally {
    if ($server -and -not $server.HasExited) {
        Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue
    }
}
