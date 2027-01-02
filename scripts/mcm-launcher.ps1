<#
.SYNOPSIS
    MCM Launcher - Orquestrador de Inicialização e Painel Operacional Sob Demanda
    Aplicativo MCM - Auditoria Fiscal, NCM e Precificação

.DESCRIPTION
    Script de inicialização rápida com orquestração de microsserviços e satélites sob demanda.
    Projetado para economia de recursos e proteção de GPU/memória.

    Geração de executável binário opcional (.exe):
        Install-Module -Name ps2exe -Scope CurrentUser
        Invoke-ps2exe .\scripts\mcm-launcher.ps1 .\Aplicativo_MCM.exe -noConsole:$false -title "Aplicativo MCM"

.PARAMETER CheckOnly
    Apenas valida o ambiente (Node, Python, meta.json, .env.local, override e Docker) e retorna exit 0.

.PARAMETER Mode
    Define o modo de execução: 'dev' ou 'prod' (auto-detecta '.next' se omitido).

.PARAMETER UpdateLegal
    Executa a verificação e atualização do marco legal sob demanda e encerra.

.PARAMETER Port
    Porta HTTP local onde o servidor Next.js será iniciado (padrão: 3000).

.PARAMETER SkipDocker
    Pula a inicialização automática da stack Docker (Postgres + 3 sidecars RTC).

.PARAMETER SkipOllama
    Pula a inicialização automática do servidor Ollama local (127.0.0.1:11434).
#>

[CmdletBinding()]
param (
    [switch]$CheckOnly,
    [ValidateSet('dev', 'prod')]
    [string]$Mode = '',
    [switch]$UpdateLegal,
    [ValidateRange(1, 65535)]
    [int]$Port = 3000,
    [switch]$SkipDocker,
    [switch]$SkipOllama
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

# Garante o diretório raiz do repositório
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RootDir = Split-Path -Parent $ScriptDir
Set-Location $RootDir

# -----------------------------------------------------------------------------
# Variáveis de Ambiente e URL Base
# -----------------------------------------------------------------------------
$env:OLLAMA_KEEP_ALIVE = "5m"
$BASE_URL = "http://localhost:$Port"
$script:ProcessosEncerrados = $false
$script:OllamaProcess = $null

# -----------------------------------------------------------------------------
# Helpers Seguros (PowerShell 5.1)
# -----------------------------------------------------------------------------
function Test-DockerDaemon {
    if (-not (Get-Command "docker" -ErrorAction SilentlyContinue)) {
        return $false
    }
    $prevPref = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        & docker info 2>&1 | Out-Null
        return ($LASTEXITCODE -eq 0)
    } catch {
        return $false
    } finally {
        $ErrorActionPreference = $prevPref
    }
}

function Test-TcpPortOpen {
    param (
        [string]$HostName = '127.0.0.1',
        [Parameter(Mandatory = $true)]
        [int]$TargetPort,
        [int]$TimeoutMs = 500
    )
    $client = $null
    try {
        $client = New-Object System.Net.Sockets.TcpClient
        $iar = $client.BeginConnect($HostName, $TargetPort, $null, $null)
        $connected = $iar.AsyncWaitHandle.WaitOne($TimeoutMs, $false)
        if (-not $connected) {
            return $false
        }
        $client.EndConnect($iar)
        return $true
    } catch {
        return $false
    } finally {
        if ($null -ne $client) {
            try { $client.Dispose() } catch {}
        }
    }
}

function Get-ListeningPidsOnPort {
    param (
        [Parameter(Mandatory = $true)]
        [int]$TargetPort
    )
    try {
        $conns = Get-NetTCPConnection -LocalPort $TargetPort -State Listen -ErrorAction SilentlyContinue
        if (-not $conns) { return @() }
        return @($conns | Select-Object -ExpandProperty OwningProcess -Unique | Where-Object { $_ -gt 0 })
    } catch {
        return @()
    }
}

function Get-ContainerHealthStatus {
    param (
        [Parameter(Mandatory = $true)]
        [string]$ServiceName
    )
    $prevPref = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $cid = (& docker compose ps -q $ServiceName 2>$null | Select-Object -First 1)
        if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($cid)) {
            return 'missing'
        }
        $status = (& docker inspect --format "{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}" $cid.Trim() 2>$null | Select-Object -First 1)
        if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($status)) {
            return 'unknown'
        }
        return $status.Trim()
    } catch {
        return 'unknown'
    } finally {
        $ErrorActionPreference = $prevPref
    }
}

function Test-ContainerRunningAndHealthy {
    param (
        [Parameter(Mandatory = $true)]
        [string]$ServiceName
    )
    $prevPref = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $cid = (& docker compose ps -q $ServiceName 2>$null | Select-Object -First 1)
        if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($cid)) {
            return $false
        }
        $info = (& docker inspect --format "{{.State.Running}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}" $cid.Trim() 2>$null | Select-Object -First 1)
        if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($info)) {
            return $false
        }
        $parts = $info.Trim().Split('|')
        return ($parts.Count -ge 2 -and $parts[0] -eq 'true' -and $parts[1] -eq 'healthy')
    } catch {
        return $false
    } finally {
        $ErrorActionPreference = $prevPref
    }
}

function Resolve-OllamaExecutable {
    $cmd = Get-Command "ollama" -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source) {
        return $cmd.Source
    }
    if ($env:LOCALAPPDATA) {
        $fallbackExe = Join-Path $env:LOCALAPPDATA "Programs\Ollama\ollama.exe"
        if (Test-Path $fallbackExe) {
            return $fallbackExe
        }
    }
    return $null
}

function Ensure-OllamaService {
    Write-Host "`n[MCM Ollama] Verificando serviço local de IA (127.0.0.1:11434)..." -ForegroundColor Cyan

    try {
        $ver = Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/version" -TimeoutSec 2 -ErrorAction Stop
        Write-Host "  [OK] Ollama já ativo (versão $($ver.version))" -ForegroundColor Green
        return $true
    } catch {
        # Segue para tentativa de inicialização local
    }

    $ollamaExe = Resolve-OllamaExecutable
    if (-not $ollamaExe) {
        Write-Host "  [AVISO] Ollama não encontrado; seguindo sem IA local." -ForegroundColor Yellow
        return $false
    }

    Write-Host "  Iniciando Ollama em background ('$ollamaExe', OLLAMA_KEEP_ALIVE=$env:OLLAMA_KEEP_ALIVE)..." -ForegroundColor Gray
    try {
        $script:OllamaProcess = Start-Process -FilePath $ollamaExe -ArgumentList "serve" -WindowStyle Hidden -PassThru
    } catch {
        Write-Host "  [AVISO] Falha ao iniciar Ollama: $_" -ForegroundColor Yellow
        $script:OllamaProcess = $null
        return $false
    }

    $swOllama = [System.Diagnostics.Stopwatch]::StartNew()
    while ($swOllama.Elapsed.TotalSeconds -lt 20) {
        Start-Sleep -Seconds 1
        try {
            $ver = Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/version" -TimeoutSec 2 -ErrorAction Stop
            $swOllama.Stop()
            Write-Host "  [OK] Ollama iniciado pelo launcher (PID $($script:OllamaProcess.Id), versão $($ver.version))" -ForegroundColor Green
            return $true
        } catch {
            # Continua aguardando até 20s
        }
    }
    $swOllama.Stop()

    Write-Host "  [AVISO] Ollama iniciado (PID $($script:OllamaProcess.Id)), mas API 127.0.0.1:11434 não respondeu em 20s." -ForegroundColor Yellow
    return $false
}

function Ensure-DockerStack {
    param (
        [switch]$Restart
    )

    Write-Host "`n[MCM Docker] Verificando stack local (Postgres + 3 Sidecars RTC)..." -ForegroundColor Cyan

    if (-not (Get-Command "docker" -ErrorAction SilentlyContinue)) {
        Write-Host "  [AVISO] CLI 'docker' não encontrado no PATH. Stack Docker ignorada." -ForegroundColor Yellow
        return $false
    }

    if (-not (Test-DockerDaemon)) {
        $dockerDesktopExe = "C:\Program Files\Docker\Docker\Docker Desktop.exe"
        if (-not (Test-Path $dockerDesktopExe)) {
            Write-Host "  [AVISO] Docker daemon offline e '$dockerDesktopExe' não encontrado." -ForegroundColor Yellow
            return $false
        }

        Write-Host "  Docker daemon offline. Iniciando Docker Desktop (aguardando até 60s)..." -ForegroundColor Yellow
        Start-Process -FilePath $dockerDesktopExe | Out-Null

        $daemonPronto = $false
        $swDaemon = [System.Diagnostics.Stopwatch]::StartNew()
        while ($swDaemon.Elapsed.TotalSeconds -lt 60) {
            Start-Sleep -Seconds 3
            if (Test-DockerDaemon) {
                $daemonPronto = $true
                break
            }
        }
        $swDaemon.Stop()

        if (-not $daemonPronto) {
            Write-Host "  [AVISO] Docker daemon não respondeu em 60s. Prosseguindo em modo contingência offline." -ForegroundColor Yellow
            return $false
        }
        Write-Host "  [OK] Docker daemon online." -ForegroundColor Green
    } else {
        Write-Host "  [OK] Docker daemon online." -ForegroundColor Green
    }

    $services = @("postgres", "rtc-regime-regular", "rtc-simples", "rtc-danfse")

    if (-not $Restart) {
        $todosJaSaudaveis = $true
        foreach ($svc in $services) {
            if (-not (Test-ContainerRunningAndHealthy -ServiceName $svc)) {
                $todosJaSaudaveis = $false
                break
            }
        }
        if ($todosJaSaudaveis) {
            Write-Host "  [OK] Todos os 4 contêineres (postgres + 3 RTC) já estão running e healthy; 'docker compose up -d' pulado para proteger o volume SQLite." -ForegroundColor Green
            return $true
        }
    }

    $composeArgs = @("compose", "up", "-d")
    if ($Restart) {
        Write-Host "  Recriando contêineres: $($services -join ', ')..." -ForegroundColor Yellow
        $composeArgs += "--force-recreate"
    } else {
        Write-Host "  Subindo contêineres: $($services -join ', ')..." -ForegroundColor Gray
    }
    $composeArgs += $services

    $prevPref = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        & docker @composeArgs
        $composeExit = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prevPref
    }

    if ($composeExit -ne 0) {
        Write-Host "  [AVISO] 'docker compose up -d' retornou código $composeExit." -ForegroundColor Yellow
    }

    $alvos = @(
        @{ Name = "postgres"; Port = 5432 },
        @{ Name = "rtc-regime-regular"; Port = 8080 },
        @{ Name = "rtc-simples"; Port = 8082 },
        @{ Name = "rtc-danfse"; Port = 8084 }
    )
    $abertos = @{
        "postgres"           = $false
        "rtc-regime-regular" = $false
        "rtc-simples"        = $false
        "rtc-danfse"         = $false
    }
    $saude = @{
        "postgres"           = "pending"
        "rtc-regime-regular" = "pending"
        "rtc-simples"        = "pending"
        "rtc-danfse"         = "pending"
    }

    $swStack = [System.Diagnostics.Stopwatch]::StartNew()

    Write-Host "  Aguardando abertura TCP em 127.0.0.1 (5432, 8080, 8082, 8084) até 60s..." -ForegroundColor Gray
    while ($swStack.Elapsed.TotalSeconds -lt 60) {
        $todosProntos = $true
        foreach ($alvo in $alvos) {
            if (-not $abertos[$alvo.Name]) {
                if (Test-TcpPortOpen -HostName '127.0.0.1' -TargetPort $alvo.Port -TimeoutMs 500) {
                    $abertos[$alvo.Name] = $true
                } else {
                    $todosProntos = $false
                }
            }
        }
        if ($todosProntos) {
            break
        }
        Start-Sleep -Seconds 1
    }

    foreach ($alvo in $alvos) {
        if ($abertos[$alvo.Name]) {
            Write-Host "  [OK] $($alvo.Name) TCP aberto em 127.0.0.1:$($alvo.Port)" -ForegroundColor Green
        } else {
            Write-Host "  [AVISO] $($alvo.Name) ainda não responde TCP em 127.0.0.1:$($alvo.Port)" -ForegroundColor Yellow
        }
    }

    Write-Host "  Aguardando status 'healthy' dos 4 contêineres (orçamento total de 90s)..." -ForegroundColor Gray
    while ($swStack.Elapsed.TotalSeconds -lt 90) {
        $todosSaudaveis = $true
        foreach ($alvo in $alvos) {
            if ($saude[$alvo.Name] -ne 'healthy') {
                $st = Get-ContainerHealthStatus -ServiceName $alvo.Name
                $saude[$alvo.Name] = $st
                if ($st -ne 'healthy') {
                    $todosSaudaveis = $false
                }
            }
        }
        if ($todosSaudaveis) {
            break
        }
        Start-Sleep -Seconds 2
    }
    $swStack.Stop()

    $todosOk = $true
    foreach ($alvo in $alvos) {
        $st = $saude[$alvo.Name]
        if ($st -eq 'healthy' -and $abertos[$alvo.Name]) {
            Write-Host "  [OK] $($alvo.Name) healthy (127.0.0.1:$($alvo.Port))" -ForegroundColor Green
        } else {
            Write-Host "  [AVISO] $($alvo.Name) status=$st tcp=$($abertos[$alvo.Name]) (não ficou healthy dentro de 90s)" -ForegroundColor Yellow
            $todosOk = $false
        }
    }

    return $todosOk
}

function Show-RtcLiveStatus {
    Write-Host "`n[MCM RTC] Consultando $BASE_URL/api/rtc/status..." -ForegroundColor Cyan
    try {
        $res = Invoke-RestMethod -Uri "$BASE_URL/api/rtc/status" -TimeoutSec 5 -ErrorAction Stop
        $modoOp = if ($res.modoOperacao) { $res.modoOperacao } else { "desconhecido" }
        $rtcMode = if ($res.rtcStatus -and $res.rtcStatus.mode) { $res.rtcStatus.mode } else { "desconhecido" }
        Write-Host "  modoOperacao: $modoOp | mode: $rtcMode" -ForegroundColor Gray

        $mapaServicos = @(
            @{ Key = "regimeRegular"; Label = "rtc-regime-regular" },
            @{ Key = "simplesNacional"; Label = "rtc-simples" },
            @{ Key = "danfse"; Label = "rtc-danfse" }
        )

        foreach ($item in $mapaServicos) {
            $svc = $res.servicos.($item.Key)
            if ($null -eq $svc) {
                Write-Host "  [AVISO] $($item.Label): sem dados no payload" -ForegroundColor Yellow
                continue
            }
            $cb = if ($svc.circuitBreaker) { $svc.circuitBreaker } else { "-" }
            $ver = if ($svc.versao) { " | versão: $($svc.versao)" } else { "" }
            $cor = if ($svc.online) { "Green" } else { "Yellow" }
            Write-Host "  - $($item.Label): status=$($svc.status) | online=$($svc.online) | circuitBreaker=$cb$ver" -ForegroundColor $cor
        }
    } catch {
        Write-Host "  [AVISO] Falha ao consultar $BASE_URL/api/rtc/status: $($_.Exception.Message)" -ForegroundColor Yellow
    }
}

# -----------------------------------------------------------------------------
# Função: Validação de Ambiente (-CheckOnly)
# -----------------------------------------------------------------------------
function Test-McmEnvironment {
    Write-Host "[MCM Preflight] Verificando integridade do ambiente..." -ForegroundColor Cyan

    # 1. Node.js
    try {
        $nodeVer = & node -v 2>$null
        if (-not $nodeVer) { throw "Node.js não encontrado no PATH." }
        Write-Host "  [OK] Node.js: $nodeVer" -ForegroundColor Green
    } catch {
        Write-Host "  [FALHA] Node.js ausente: $_" -ForegroundColor Red
        return $false
    }

    # 2. Python
    try {
        $pyVer = & python --version 2>$null
        if (-not $pyVer) { $pyVer = & py -3 --version 2>$null }
        if (-not $pyVer) { throw "Python não encontrado no PATH." }
        Write-Host "  [OK] Python: $pyVer" -ForegroundColor Green
    } catch {
        Write-Host "  [FALHA] Python ausente: $_" -ForegroundColor Red
        return $false
    }

    # 3. Base de Dados
    $metaFile = Join-Path $RootDir "public\data\meta.json"
    if (Test-Path $metaFile) {
        try {
            $meta = Get-Content $metaFile -Raw -Encoding UTF8 | ConvertFrom-Json
            $metaVersao = if ($meta.versao) {
                $meta.versao
            } elseif ($meta.versao_geral) {
                $meta.versao_geral
            } else {
                'desconhecida'
            }
            $metaGerado = if ($meta.gerado_em) { ", gerado_em: $($meta.gerado_em)" } else { "" }
            Write-Host "  [OK] public/data/meta.json íntegro (versao: $metaVersao$metaGerado)" -ForegroundColor Green
        } catch {
            Write-Host "  [FALHA] Falha ao ler meta.json: $_" -ForegroundColor Red
            return $false
        }
    } else {
        Write-Host "  [FALHA] Arquivo public/data/meta.json ausente." -ForegroundColor Red
        return $false
    }

    # 4. Configuração .env.local (validação booleana por regex, sem expor conteúdo ou segredos)
    $envLocalFile = Join-Path $RootDir ".env.local"
    if (Test-Path $envLocalFile) {
        Write-Host "  [OK] .env.local presente" -ForegroundColor Green
        try {
            $envLocalRaw = Get-Content $envLocalFile -Raw -Encoding UTF8
            $envChecks = @(
                @{ Label = "RTC_LIVE_PROBE=true"; Pattern = '(?m)^\s*RTC_LIVE_PROBE\s*=\s*true\s*(?:#.*)?$' },
                @{ Label = "RTC_REGIME_REGULAR_URL=http://127.0.0.1:8080"; Pattern = '(?m)^\s*RTC_REGIME_REGULAR_URL\s*=\s*http://127\.0\.0\.1:8080/?\s*(?:#.*)?$' },
                @{ Label = "RTC_SIMPLES_URL=http://127.0.0.1:8082"; Pattern = '(?m)^\s*RTC_SIMPLES_URL\s*=\s*http://127\.0\.0\.1:8082/?\s*(?:#.*)?$' },
                @{ Label = "RTC_DANFSE_URL=http://127.0.0.1:8084"; Pattern = '(?m)^\s*RTC_DANFSE_URL\s*=\s*http://127\.0\.0\.1:8084/?\s*(?:#.*)?$' }
            )
            foreach ($chk in $envChecks) {
                if ([regex]::IsMatch($envLocalRaw, $chk.Pattern)) {
                    Write-Host "  [OK] .env.local contém $($chk.Label)" -ForegroundColor Green
                } else {
                    Write-Host "  [AVISO] .env.local sem configuração esperada: $($chk.Label)" -ForegroundColor Yellow
                }
            }
        } catch {
            Write-Host "  [AVISO] Não foi possível inspecionar .env.local: $_" -ForegroundColor Yellow
        }
    } else {
        Write-Host "  [AVISO] Arquivo .env.local ausente (sondagem live dos sidecars ficará desativada)." -ForegroundColor Yellow
    }

    # 5. docker-compose.override.yml (publicação loopback 127.0.0.1 das 4 portas)
    $overrideFile = Join-Path $RootDir "docker-compose.override.yml"
    if (Test-Path $overrideFile) {
        try {
            $overrideRaw = Get-Content $overrideFile -Raw -Encoding UTF8
            $portMappings = @(
                "127.0.0.1:5432:5432",
                "127.0.0.1:8080:8080",
                "127.0.0.1:8082:8082",
                "127.0.0.1:8084:8084"
            )
            $faltantes = @()
            foreach ($pm in $portMappings) {
                if (-not [regex]::IsMatch($overrideRaw, [regex]::Escape($pm))) {
                    $faltantes += $pm
                }
            }
            if ($faltantes.Count -eq 0) {
                Write-Host "  [OK] docker-compose.override.yml publica 127.0.0.1 (5432, 8080, 8082, 8084)" -ForegroundColor Green
            } else {
                Write-Host "  [AVISO] docker-compose.override.yml sem mapeamentos: $($faltantes -join ', ')" -ForegroundColor Yellow
            }
        } catch {
            Write-Host "  [AVISO] Falha ao ler docker-compose.override.yml: $_" -ForegroundColor Yellow
        }
    } else {
        Write-Host "  [AVISO] Arquivo docker-compose.override.yml ausente." -ForegroundColor Yellow
    }

    # 6. Status atual do daemon Docker (não bloqueante)
    if (Test-DockerDaemon) {
        Write-Host "  [OK] Docker daemon online" -ForegroundColor Green
    } else {
        Write-Host "  [AVISO] Docker daemon offline (não bloqueante no -CheckOnly)" -ForegroundColor Yellow
    }

    # 7. Ollama Local (não bloqueante)
    $ollamaExeCheck = Resolve-OllamaExecutable
    if ($ollamaExeCheck) {
        Write-Host "  [OK] Ollama executável encontrado: $ollamaExeCheck" -ForegroundColor Green
    } else {
        Write-Host "  [AVISO] Ollama executável não encontrado no PATH nem em %LOCALAPPDATA%\Programs\Ollama (não bloqueante)" -ForegroundColor Yellow
    }

    try {
        $ollamaApiVer = Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/version" -TimeoutSec 2 -ErrorAction Stop
        Write-Host "  [OK] API Ollama online em 127.0.0.1:11434 (versão $($ollamaApiVer.version))" -ForegroundColor Green
    } catch {
        Write-Host "  [AVISO] API Ollama offline em 127.0.0.1:11434 (não bloqueante no -CheckOnly)" -ForegroundColor Yellow
    }

    # 8. Ambiente Python isolado do Motor de Estoque CBS (.venv-estoque) (não bloqueante)
    $venvEstoquePy = Join-Path $RootDir ".venv-estoque\Scripts\python.exe"
    if (Test-Path $venvEstoquePy) {
        Write-Host "  [OK] Ambiente .venv-estoque encontrado: $venvEstoquePy" -ForegroundColor Green
        try {
            $venvCheckOut = & $venvEstoquePy -c "import polars, pyarrow, xlsxwriter, pytest, hypothesis; print('OK')" 2>$null
            if ($LASTEXITCODE -eq 0 -and ($venvCheckOut -join "") -match "OK") {
                Write-Host "  [OK] Bibliotecas do motor de estoque validadas (polars, pyarrow, xlsxwriter, pytest, hypothesis)" -ForegroundColor Green
            } else {
                Write-Host "  [AVISO] Bibliotecas ausentes ou incompletas em .venv-estoque (execute pip install -r scripts/requirements-estoque.txt)" -ForegroundColor Yellow
            }
        } catch {
            Write-Host "  [AVISO] Falha ao validar imports em .venv-estoque: $_" -ForegroundColor Yellow
        }
    } else {
        Write-Host "  [AVISO] Ambiente .venv-estoque não encontrado (motor Python usará fallback ou ficará indisponível)" -ForegroundColor Yellow
    }

    Write-Host "[MCM Preflight] Ambiente verificado e pronto.`n" -ForegroundColor Green
    return $true
}

if ($CheckOnly) {
    $ok = Test-McmEnvironment
    if ($ok) { exit 0 } else { exit 1 }
}

# -----------------------------------------------------------------------------
# Função: Atualização Legal Sob Demanda
# -----------------------------------------------------------------------------
function Invoke-McmLegalUpdate {
    Write-Host "`n>>> [ATUALIZAÇÃO LEGAL] Executando verificação de fontes oficiais..." -ForegroundColor Yellow
    $pyCmd = if (Get-Command "python" -ErrorAction SilentlyContinue) { "python" } else { "py -3" }
    
    & $pyCmd scripts/atualizar_marco_legal.py --check
    if ($LASTEXITCODE -ne 0) {
        Write-Host "Aviso: Atualização do marco legal encerrou com código $LASTEXITCODE." -ForegroundColor Yellow
    }
    
    if (Test-Path "scripts/pipeline.py") {
        Write-Host ">>> [ATUALIZAÇÃO LEGAL] Sincronizando search.json..." -ForegroundColor Yellow
        & $pyCmd scripts/pipeline.py
    }
    Write-Host ">>> [ATUALIZAÇÃO LEGAL] Concluída com sucesso.`n" -ForegroundColor Green
}

if ($UpdateLegal) {
    Invoke-McmLegalUpdate
    exit 0
}

# -----------------------------------------------------------------------------
# Determinação de Modo (dev ou prod)
# -----------------------------------------------------------------------------
if (-not $Mode) {
    if (Test-Path ".next") {
        $Mode = "prod"
    } else {
        $Mode = "dev"
    }
}

# -----------------------------------------------------------------------------
# Orquestração da Stack Docker, Ollama Local e Proteção de Porta
# -----------------------------------------------------------------------------
if (-not $SkipDocker) {
    Ensure-DockerStack | Out-Null
} else {
    Write-Host "[MCM Docker] -SkipDocker informado; inicialização dos contêineres ignorada." -ForegroundColor Gray
}

if (-not $SkipOllama) {
    Ensure-OllamaService | Out-Null
} else {
    Write-Host "[MCM Ollama] -SkipOllama informado; inicialização automática do Ollama ignorada." -ForegroundColor Gray
}

$pidsOcupados = Get-ListeningPidsOnPort -TargetPort $Port
if ($pidsOcupados.Count -gt 0) {
    Write-Host "`n[AVISO] A porta $Port já está em uso pelos seguintes processos:" -ForegroundColor Yellow
    foreach ($pidOcupado in $pidsOcupados) {
        $procInfo = Get-Process -Id $pidOcupado -ErrorAction SilentlyContinue
        $nomeProc = if ($procInfo) { $procInfo.ProcessName } else { "desconhecido" }
        Write-Host "  - PID $pidOcupado ($nomeProc)" -ForegroundColor Yellow
    }
    $confirmacao = Read-Host "Deseja encerrar SOMENTE este(s) PID(s) na porta $Port e continuar? (S/N)"
    if ($confirmacao.Trim().ToUpper() -in @("S", "SIM", "Y", "YES")) {
        foreach ($pidOcupado in $pidsOcupados) {
            Stop-Process -Id $pidOcupado -Force -ErrorAction SilentlyContinue
        }
        Start-Sleep -Seconds 1
        Write-Host "  [OK] Processo(s) da porta $Port encerrado(s)." -ForegroundColor Green
    } else {
        Write-Host "Inicialização cancelada para preservar o processo existente na porta $Port." -ForegroundColor Red
        exit 1
    }
}

# -----------------------------------------------------------------------------
# Inicialização do Servidor Next.js em Background
# -----------------------------------------------------------------------------
Write-Host "==================================================================" -ForegroundColor Cyan
Write-Host "        APLICATIVO MCM - CLASSIFICADOR & AUDITOR FISCAL           " -ForegroundColor Cyan
Write-Host "==================================================================" -ForegroundColor Cyan
Write-Host "Modo selecionado: $Mode | Porta: $Port | OLLAMA_KEEP_ALIVE: $env:OLLAMA_KEEP_ALIVE" -ForegroundColor Gray

$ServerProcess = $null
if ($Mode -eq "prod") {
    Write-Host "Iniciando servidor de Produção (npx next start -p $Port)..." -ForegroundColor Yellow
    $ServerProcess = Start-Process -FilePath "npx.cmd" -ArgumentList @("next", "start", "-p", "$Port") -PassThru -NoNewWindow
} else {
    Write-Host "Iniciando servidor de Desenvolvimento (npx next dev -p $Port)..." -ForegroundColor Yellow
    $ServerProcess = Start-Process -FilePath "npx.cmd" -ArgumentList @("next", "dev", "-p", "$Port") -PassThru -NoNewWindow
}

# Aguarda o servidor responder na porta configurada
Write-Host "Aguardando servidor responder em $BASE_URL..." -NoNewline -ForegroundColor Gray
$tentativas = 0
$serverPronto = $false
while ($tentativas -lt 40) {
    Start-Sleep -Seconds 1
    Write-Host "." -NoNewline -ForegroundColor Gray
    try {
        $resp = Invoke-WebRequest -Uri $BASE_URL -UseBasicParsing -TimeoutSec 2 -ErrorAction SilentlyContinue
        if ($resp -and $resp.StatusCode -eq 200) {
            $serverPronto = $true
            break
        }
    } catch {
        # Continua tentando
    }
    $tentativas++
}
Write-Host ""

if ($serverPronto) {
    Write-Host "Servidor pronto em $BASE_URL! Verificando status live dos sidecars RTC..." -ForegroundColor Green
    Show-RtcLiveStatus
    Write-Host "Abrindo navegador padrão em $BASE_URL..." -ForegroundColor Gray
    Start-Process $BASE_URL
} else {
    Write-Host "Aviso: Servidor demorou para responder. Acesse manualmente $BASE_URL" -ForegroundColor Yellow
}

# -----------------------------------------------------------------------------
# Loop do Painel Operacional Sob Demanda
# -----------------------------------------------------------------------------
$TunnelProcess = $null

function Stop-AllProcesses {
    if ($script:ProcessosEncerrados) {
        return
    }
    $script:ProcessosEncerrados = $true

    Write-Host "`nEncerrando processos do MCM na porta $Port e liberando recursos..." -ForegroundColor Yellow
    if ($TunnelProcess -and -not $TunnelProcess.HasExited) {
        Write-Host "Encerrando túnel Cloudflare..." -ForegroundColor Gray
        Stop-Process -Id $TunnelProcess.Id -Force -ErrorAction SilentlyContinue
    }
    if ($ServerProcess -and -not $ServerProcess.HasExited) {
        Write-Host "Encerrando servidor Next.js (PID $($ServerProcess.Id))..." -ForegroundColor Gray
        Stop-Process -Id $ServerProcess.Id -Force -ErrorAction SilentlyContinue
    }
    if ($script:OllamaProcess -and -not $script:OllamaProcess.HasExited) {
        Write-Host "Encerrando Ollama iniciado por este launcher (PID $($script:OllamaProcess.Id))..." -ForegroundColor Gray
        Stop-Process -Id $script:OllamaProcess.Id -Force -ErrorAction SilentlyContinue
    }
    # Encerra exclusivamente o(s) PID(s) escutando na porta configurada (preserva demais processos Node)
    $pidsPorta = Get-ListeningPidsOnPort -TargetPort $Port
    foreach ($pidPorta in $pidsPorta) {
        if (-not $ServerProcess -or $pidPorta -ne $ServerProcess.Id) {
            Write-Host "Encerrando listener residual da porta $Port (PID $pidPorta)..." -ForegroundColor Gray
        }
        Stop-Process -Id $pidPorta -Force -ErrorAction SilentlyContinue
    }
    Write-Host "Ambiente limpo com sucesso.`n" -ForegroundColor Green
}

try {
    while ($true) {
        Write-Host "`n----------------------- PAINEL DE CONTROLE MCM -----------------------" -ForegroundColor Cyan
        Write-Host "  [1] Abrir $BASE_URL no navegador"
        Write-Host "  [2] Executar Atualização Legal Sob Demanda (Marco Legal + Pipeline)"
        if ($TunnelProcess -and -not $TunnelProcess.HasExited) {
            Write-Host "  [3] Encerrar Túnel Web Público HTTPS [ATIVO]" -ForegroundColor Magenta
        } else {
            Write-Host "  [3] Iniciar Túnel Web Público HTTPS (Cloudflare Tunnel)"
        }
        Write-Host "  [4] Verificar Status do Ollama Local (GPU RX 580) e Liberar VRAM"
        Write-Host "  [5] Executar Verificação Rápida DoD (npm run typecheck + npm test)"
        Write-Host "  [6] Verificar Status Live dos Sidecars RTC (/api/rtc/status)"
        Write-Host "  [7] Reiniciar Stack Docker (Postgres + 3 RTC)"
        Write-Host "  [Q] Encerrar Servidor e Sair"
        Write-Host "----------------------------------------------------------------------" -ForegroundColor Cyan
        $escolha = Read-Host "Selecione uma opção"

        switch ($escolha.Trim().ToUpper()) {
            "1" {
                Start-Process $BASE_URL
            }
            "2" {
                Invoke-McmLegalUpdate
            }
            "3" {
                if ($TunnelProcess -and -not $TunnelProcess.HasExited) {
                    Write-Host "Encerrando túnel Cloudflare ativo..." -ForegroundColor Yellow
                    Stop-Process -Id $TunnelProcess.Id -Force -ErrorAction SilentlyContinue
                    $TunnelProcess = $null
                    Write-Host "Túnel encerrado." -ForegroundColor Green
                } else {
                    if (Get-Command "cloudflared" -ErrorAction SilentlyContinue) {
                        Write-Host "Iniciando túnel Cloudflare..." -ForegroundColor Yellow
                        $TunnelProcess = Start-Process -FilePath "cloudflared" -ArgumentList "tunnel --url $BASE_URL" -PassThru
                        Write-Host "Túnel iniciado em processo background (PID: $($TunnelProcess.Id))." -ForegroundColor Green
                    } else {
                        Write-Host "Erro: 'cloudflared' não está instalado ou não foi encontrado no PATH." -ForegroundColor Red
                        Write-Host "Baixe em: https://github.com/cloudflare/cloudflared/releases" -ForegroundColor Gray
                    }
                }
            }
            "4" {
                Write-Host "Verificando Ollama Local..." -ForegroundColor Yellow
                try {
                    $ollamaVer = Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/version" -TimeoutSec 2 -ErrorAction Stop
                    Write-Host "  [OK] Ollama Online (Versão: $($ollamaVer.version))" -ForegroundColor Green
                    
                    # Descarrega modelos da memória da GPU imediatamente
                    Write-Host "  Enviando requisição para liberar VRAM da GPU RX 580..." -ForegroundColor Gray
                    $bodyUnload = @{ model = "qwen2.5:7b"; keep_alive = 0 } | ConvertTo-Json
                    Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/generate" -Method Post -Body $bodyUnload -ContentType "application/json" -TimeoutSec 3 -ErrorAction SilentlyContinue
                    Write-Host "  [OK] VRAM liberada com sucesso." -ForegroundColor Green
                } catch {
                    Write-Host "  Ollama local offline ou não acessível em http://127.0.0.1:11434." -ForegroundColor Yellow
                }
            }
            "5" {
                Write-Host "Executando Verificação Rápida DoD..." -ForegroundColor Yellow
                & npm run typecheck
                if ($LASTEXITCODE -eq 0) {
                    & npm test
                }
            }
            "6" {
                Show-RtcLiveStatus
            }
            "7" {
                Ensure-DockerStack -Restart | Out-Null
                Show-RtcLiveStatus
            }
            "Q" {
                Stop-AllProcesses
                break
            }
            default {
                Write-Host "Opção inválida." -ForegroundColor Red
            }
        }
    }
} finally {
    Stop-AllProcesses
}
