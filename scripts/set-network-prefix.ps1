<#
.SYNOPSIS
    Atualiza o prefixo de rede /24 em todos os arquivos do projeto para adaptar os IPs Bridge ao laboratorio.

.EXAMPLE
    .\scripts\set-network-prefix.ps1 -NewPrefix "192.168.1"
    .\scripts\set-network-prefix.ps1 -NewPrefix "10.0.50" -OldPrefix "192.168.1"
#>

param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^\d{1,3}\.\d{1,3}\.\d{1,3}$')]
    [string]$NewPrefix,

    [Parameter(Mandatory = $false)]
    [ValidatePattern('^$|^\d{1,3}\.\d{1,3}\.\d{1,3}$')]
    [string]$OldPrefix = ""
)

$ErrorActionPreference = "Stop"

foreach ($octet in $NewPrefix.Split('.')) {
    $val = [int]$octet
    if ($val -lt 0 -or $val -gt 255) {
        throw "Octeto invalido em NewPrefix: $octet (deve estar entre 0 e 255)."
    }
}

$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")

if ([string]::IsNullOrWhiteSpace($OldPrefix)) {
    $vagrantPath = Join-Path $RepoRoot "infra\Vagrantfile"
    $vagrantRaw = Get-Content -Path $vagrantPath -Raw -Encoding UTF8
    if ($vagrantRaw -match 'ip:\s*"(\d{1,3}\.\d{1,3}\.\d{1,3})\.201"') {
        $OldPrefix = $Matches[1]
    }
    else {
        throw "Nao foi possivel detectar automaticamente o prefixo atual em '$vagrantPath'. Informe -OldPrefix manualmente."
    }
}

if ($NewPrefix -eq $OldPrefix) {
    Write-Host "O prefixo informado ($NewPrefix) ja e igual ao atual ($OldPrefix). Nenhuma alteracao necessaria."
    exit 0
}

$TargetFiles = @(
    "README.md",
    "infra\Vagrantfile",
    "infra\provision-k3s.sh",
    "k8s\02-backend-deployment.yaml",
    "k8s\04-metallb.yaml",
    "k8s\05-ingress.yaml",
    "loadtest\stress.js"
)

$UpdatedCount = 0
foreach ($relPath in $TargetFiles) {
    $fullPath = Join-Path $RepoRoot $relPath
    if (-not (Test-Path $fullPath)) {
        Write-Warning "Arquivo nao encontrado (ignorado): $relPath"
        continue
    }

    $content = Get-Content -Path $fullPath -Raw -Encoding UTF8
    if ($content.Contains($OldPrefix)) {
        $newContent = $content.Replace($OldPrefix, $NewPrefix)
        $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::WriteAllText($fullPath, $newContent, $utf8NoBom)
        Write-Host "[OK] Atualizado: $relPath ($OldPrefix -> $NewPrefix)"
        $UpdatedCount++
    }
    else {
        Write-Host "[--] Sem ocorrencias de '$OldPrefix': $relPath"
    }
}

Write-Host ""
Write-Host "Resumo: $UpdatedCount arquivo(s) atualizado(s)."
Write-Host "Novos enderecos configurados:"
Write-Host "  - API Kubernetes Keepalived VIP : $NewPrefix.200"
Write-Host "  - vm-node-1                     : $NewPrefix.201"
Write-Host "  - vm-node-2                     : $NewPrefix.202"
Write-Host "  - vm-node-3                     : $NewPrefix.203"
Write-Host "  - MetalLB App LoadBalancer VIP  : $NewPrefix.210 (pool $NewPrefix.210-$NewPrefix.215)"
