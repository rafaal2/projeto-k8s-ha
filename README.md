# Projeto K8s HA — *Fome de Quê?* (Cluster K3s HA 3 Camadas — IFPE)

Projeto acadêmico da disciplina de **Orquestração de Contêineres / Sistemas Distribuídos (IFPE)** implementando alta disponibilidade completa sobre um cluster **Kubernetes K3s v1.30.6** com **3 nós (`control-plane,etcd,worker`) em 3 máquinas físicas** (via rede Bridge), arquitetura separada em **3 camadas distintas** (**Frontend + Backend + Banco de Dados**), **3 réplicas por componente (1 em cada nó)**, tolerância a queda abrupta com recuperação automática em **<= 60 segundos**, persistência replicada com **CloudNativePG** e acesso transparente via **IP Virtual (vIP) MetalLB L2**.

---

## Arquitetura de 3 Camadas e 3 Nós (`control-plane,etcd,worker`)

### 1. Fluxo de Tráfego HTTP, Balanceamento e Replicação (3 Camadas)

```mermaid
flowchart LR
    User(["Navegador / curl / k6"]) -->|"HTTP :80"| AppVIP["MetalLB vIP\n172.19.158.210:80"]

    subgraph Entrada["Ingress: Traefik + retry-ha"]
        direction TB
        T1["Traefik (node-1)"]
        T2["Traefik (node-2)"]
        T3["Traefik (node-3)"]
    end

    AppVIP -->|"ARP Lider"| T1
    AppVIP -.->|"Failover"| T2
    AppVIP -.->|"Failover"| T3

    T1 & T2 & T3 --> FrontSvc(["frontend-svc :80"])

    subgraph Camada1["1a Camada: Frontend Nginx"]
        direction TB
        F1["frontend (node-1)"]
        F2["frontend (node-2)"]
        F3["frontend (node-3)"]
    end

    FrontSvc --> F1 & F2 & F3
    F1 & F2 & F3 --> BackSvc(["backend-svc :80"])

    subgraph Camada2["2a Camada: Backend Django"]
        direction TB
        B1["backend (node-1)"]
        B2["backend (node-2)"]
        B3["backend (node-3)"]
    end

    BackSvc --> B1 & B2 & B3
    B1 & B2 & B3 --> DbSvc(["postgres-ha-rw :5432"])

    subgraph Camada3["3a Camada: PostgreSQL 16.4 (CNPG)"]
        direction TB
        P1["postgres-ha-1 (Primary)"]
        P2["postgres-ha-2 (Replica)"]
        P3["postgres-ha-3 (Replica)"]
    end

    DbSvc -->|"R/W"| P1
    P1 -.->|"WAL"| P2
    P1 -.->|"WAL"| P3
```

### 2. Topologia Física nos 3 Nós (Control-Plane, Quorum etcd e Anti-Afinidade)

```mermaid
flowchart TB
    Admin(["kubectl / Operador (kubeconfig)"]) -->|"HTTPS :6443"| ApiVIP["Keepalived VRRP vIP: 172.19.158.200:6443"]

    subgraph N1["Maquina 1 - vm-node-1 (172.19.158.201)"]
        direction TB
        K1["K3s Server: control-plane, etcd, worker"]
        W1["Pods: Traefik + frontend + backend + postgres"]
        K1 --- W1
    end

    subgraph N2["Maquina 2 - vm-node-2 (172.19.158.202)"]
        direction TB
        K2["K3s Server: control-plane, etcd, worker"]
        W2["Pods: Traefik + frontend + backend + postgres"]
        K2 --- W2
    end

    subgraph N3["Maquina 3 - vm-node-3 (172.19.158.203)"]
        direction TB
        K3["K3s Server: control-plane, etcd, worker"]
        W3["Pods: Traefik + frontend + backend + postgres"]
        K3 --- W3
    end

    ApiVIP -->|"MASTER (prio 150)"| N1
    ApiVIP -.->|"BACKUP (prio 120)"| N2
    ApiVIP -.->|"BACKUP (prio 100)"| N3

    Etcd(["Quorum Raft etcd (minimo 2 de 3 nos ativos)"])
    N1 --- Etcd
    N2 --- Etcd
    N3 --- Etcd
```

---

## Como Cada Requisito do Projeto Foi Atendido (Réplicas, Banco e Endereço vIP)

| Critério do Projeto | Implementação Adotada | Como Validar ao Vivo |
| :--- | :--- | :--- |
| **Cluster K3s com 3 nós (`control-plane, etcd e worker`) em 3 máquinas físicas** | Provisionamento via [Vagrantfile](infra/Vagrantfile) + [provision-k3s.sh](infra/provision-k3s.sh) em `public_network` (Bridge, com detecção automática da interface ativa ou override via `VAGRANT_BRIDGE`). Os 3 nós iniciam com K3s `server` (`--cluster-init` no nó 1 e `--server` nos nós 2 e 3), recebem o rótulo `node-role.kubernetes.io/worker=true` via `kubectl label node` e removem o rótulo `master`, exibindo `control-plane,etcd,worker` na coluna `ROLES`. | `kubectl get nodes -o wide` |
| **Mínimo de 3 componentes distintos com 3 réplicas cada (1 por nó garantida)** | Aplicação dividida em 3 componentes independentes no namespace `restaurante-ha`:<br>1. **`frontend`** ([03-frontend-deployment.yaml](k8s/03-frontend-deployment.yaml)): `nginx:1.27-alpine` + `initContainer` copiando `/app/staticfiles`, entrega `/static/` diretamente e faz proxy reverso para `backend-svc` exibindo `Frontend`, `Backend` e `VM/Node` no topo.<br>2. **`backend`** ([02-backend-deployment.yaml](k8s/02-backend-deployment.yaml)): API/SSR Django + Gunicorn (`docker.io/rafaal2/site-restaurante:latest`) com `PGCONNECT_TIMEOUT=2` para failover sem travar workers.<br>3. **`postgres-ha`** ([01-postgres-ha.yaml](k8s/01-postgres-ha.yaml)): CloudNativePG `PostgreSQL 16.4` (`instances: 3`).<br>Todos os 3 utilizam **`podAntiAffinity` estrita** (`requiredDuringSchedulingIgnoredDuringExecution` / `podAntiAffinityType: required` sobre `kubernetes.io/hostname`), garantindo exatamente **1 pod de cada camada por nó** (9 Pods da aplicação no total). | `kubectl get deployments,cluster,pods -n restaurante-ha -o wide` |
| **Banco de dados replicado preservando registros e aceitando escrita com 1 nó fora** | **CloudNativePG** (`instances: 3` -> 1 `Primary` + 2 `Replicas`) com replicação contínua WAL entre os 3 nós físicos e persistência em PVC `local-path` (`2Gi` por instância). O operador recebe o patch HA ([cnpg-operator-ha.yaml](k8s/patches/cnpg-operator-ha.yaml)) com `replicas: 2` + `tolerationSeconds: 10`, `failoverDelay: 0` e `DB_CONN_MAX_AGE: "0"`. Ao cair o nó do `Primary`, uma réplica assume como `Primary`, `postgres-ha-rw` aponta para o novo líder e o app segue lendo os pedidos anteriores e gravando novos (`POST /api/pedido/`). | Gravar pedido antes, desligar VM/nó do `Primary`, ler histórico e gravar novo pedido em `/pedido/` |
| **Indisponibilidade máxima <= 60 segundos após desligamento abrupto** | Soma de mecanismos coordenados:<br>- **K3s Control Plane / Kubelet** ([provision-k3s.sh](infra/provision-k3s.sh)): `node-monitor-period=2s`, `node-monitor-grace-period=16s`, `node-status-update-frequency=5s`, `serialize-image-pulls=true`.<br>- **Evicção rápida dos Pods**: `tolerationSeconds: 10` em `backend`, `frontend` e operador CNPG + probes ajustadas.<br>- **Ingress & Proxy**: Traefik como `DaemonSet` nos 3 nós com `dialTimeout=800ms` + `Middleware` `retry-ha` (4 tentativas), somado ao Nginx do `frontend` com `proxy_connect_timeout 700ms` e `proxy_next_upstream_tries 4`.<br>- **Failover L2 e VRRP**: MetalLB realoca o vIP `172.19.158.210` via ARP gratuito; Keepalived move o vIP `172.19.158.200` da API K8s. | Monitorar com loop `curl -m 2 http://172.19.158.210` durante o `poweroff` abrupto de 1 VM |
| **Endereço vIP único e documentação clara** | **Dois vIPs dedicados na rede Bridge:**<br>- **`172.19.158.210` (MetalLB L2):** IP virtual da aplicação HTTP entregue pelo `Service` `LoadBalancer` do Traefik + `Ingress` sem hostname fixo (`HOSTS: *`), permitindo acesso direto via `http://172.19.158.210` de qualquer máquina.<br>- **`172.19.158.200` (Keepalived VRRP):** IP virtual da API Kubernetes (`:6443`), usado pelo `kubeconfig.yaml` mesmo se o `vm-node-1` cair. | `kubectl get svc -n kube-system traefik` e `http://172.19.158.210` |

---

## Mapa de IPs e Arquivos do Projeto

| Recurso / Arquivo | Endereço / Função |
| :--- | :--- |
| [infra/Vagrantfile](infra/Vagrantfile) | Define `vm-node-1` (`.201`), `vm-node-2` (`.202`) e `vm-node-3` (`.203`) no VirtualBox como `vm-node-*-ifpe` (`1792 MB` RAM / `1 vCPU` padrão compatível com Hyper-V/VBS, ajustáveis via `VM_MEMORY` / `VM_CPUS`) e rede Bridge |
| [infra/provision-k3s.sh](infra/provision-k3s.sh) | Instala Keepalived (`.200`), ajusta `/etc/hosts`, configura DNS TCP estático, instala K3s HA com quorum `etcd`, rótulo `worker` e timers rápidos |
| [scripts/set-network-prefix.ps1](scripts/set-network-prefix.ps1) | Detecta automaticamente o prefixo atual e atualiza todos os arquivos do projeto para a sub-rede `/24` do laboratório |
| [k8s/00-namespace.yaml](k8s/00-namespace.yaml) | Namespace `restaurante-ha` |
| [k8s/patches/cnpg-operator-ha.yaml](k8s/patches/cnpg-operator-ha.yaml) | Patch de alta disponibilidade para o operador CloudNativePG (`replicas: 2`, antiafinidade e `tolerationSeconds: 10`) |
| [k8s/01-postgres-ha.yaml](k8s/01-postgres-ha.yaml) | Cluster PostgreSQL CloudNativePG (`instances: 3`, `podAntiAffinityType: required`, `failoverDelay: 0`) |
| [k8s/02-backend-deployment.yaml](k8s/02-backend-deployment.yaml) | Camada Backend (`backend`, `replicas: 3`, `podAntiAffinity` required, `tolerationSeconds: 10`, `backend-svc`, `backend-pdb`) |
| [k8s/03-frontend-deployment.yaml](k8s/03-frontend-deployment.yaml) | Camada Frontend (`frontend`, `nginx:1.27-alpine` + `initContainer`, `replicas: 3`, `podAntiAffinity` required, `frontend-svc`, `frontend-pdb`) |
| [k8s/04-metallb.yaml](k8s/04-metallb.yaml) | Pool MetalLB `172.19.158.210-172.19.158.215` e `L2Advertisement` na interface Bridge `eth1` |
| [k8s/05-ingress.yaml](k8s/05-ingress.yaml) | Traefik `DaemonSet` no vIP `172.19.158.210`, `Middleware` `retry-ha` e `Ingress` encaminhando `/` -> `frontend-svc:80` |
| [k8s/opcional-hpa/hpa-backend.yaml](k8s/opcional-hpa/hpa-backend.yaml) | Bônus opcional de HPA (`minReplicas: 3`, `maxReplicas: 10`) — **não aplicar antes da demonstração padrão de 3 réplicas fixas** |
| [app/](app/) | Código Django 4.2 + DRF + [entrypoint.sh](app/entrypoint.sh) (com `pg_advisory_lock`) + [docker-compose.yml](app/docker-compose.yml) (3 serviços: `db`, `backend`, `frontend`) |
| [loadtest/stress.js](loadtest/stress.js) | Script **k6** apontando por padrão para `http://172.19.158.210` (sobrescrevível com `-e BASE_URL=...`) |
| [guia.pdf](guia.pdf) | Guia prático passo a passo de bolso para execução e apresentação no laboratório (Lab 02) |

---

## Passo 0 (Opcional): Adaptar a Sub-Rede para o Wi-Fi / Cabo do Laboratório

Por padrão, o projeto utiliza o prefixo `172.19.158` (`.200` vIP API, `.201..203` nós, `.210..215` vIP MetalLB).  
Se a rede do laboratório no dia da apresentação usar outro bloco `/24` (por exemplo `192.168.10.0/24` ou `10.10.20.0/24`), execute **na raiz do repositório antes de subir as VMs**:

```powershell
.\scripts\set-network-prefix.ps1 -NewPrefix "192.168.10"
```

---

## Como Subir o Cluster (3 Notebooks em Rede Bridge — Padrão IFPE)

> **Pré-requisitos em cada notebook físico:**
> - Conectar todos os 3 notebooks na **mesma rede local/Wi-Fi** e verificar a sub-rede escolhida.
> - Abrir o **PowerShell como Administrador** dentro da pasta `infra\` do projeto.
> - Se usar **VirtualBox 7.2.x**, liberar a versão no driver do Vagrant antes do primeiro `vagrant up`:
> ```powershell
> $vpath = "C:\Program Files\Vagrant\embedded\gems\gems"
> if (-not (Test-Path $vpath)) { $vpath = "C:\HashiCorp\Vagrant\embedded\gems\gems" }
> Get-ChildItem -Path $vpath -Recurse -Filter "meta.rb" | Where-Object { $_.FullName -match "virtualbox" } | ForEach-Object {
>     (Get-Content $_.FullName) -replace '"7\.1" => Version_7_1,', '"7.1" => Version_7_1, "7.2" => Version_7_1,' | Set-Content $_.FullName
> }
> ```

### 1. Subir o Nó 1 (`vm-node-1` — Notebook 1)

```powershell
cd infra
vagrant up vm-node-1
& "C:\Program Files\Oracle\VirtualBox\VBoxManage.exe" controlvm "vm-node-1-ifpe" nicpromisc2 allow-all
```
*(O `Vagrantfile` seleciona automaticamente a placa de rede ativa em `public_network`; caso tenha mais de uma placa `Up`, defina `$env:VAGRANT_BRIDGE="Nome da Placa"` ou selecione manualmente quando solicitado).*

### 2. Subir o Nó 2 (`vm-node-2` — Notebook 2) e o Nó 3 (`vm-node-3` — Notebook 3)

No **Notebook 2**:
```powershell
cd infra
vagrant up vm-node-2
& "C:\Program Files\Oracle\VirtualBox\VBoxManage.exe" controlvm "vm-node-2-ifpe" nicpromisc2 allow-all
```

No **Notebook 3**:
```powershell
cd infra
vagrant up vm-node-3
& "C:\Program Files\Oracle\VirtualBox\VBoxManage.exe" controlvm "vm-node-3-ifpe" nicpromisc2 allow-all
```

Verifique no Notebook 1 se os 3 nós estão `Ready` com as funções corretas:
```powershell
vagrant ssh vm-node-1 -c "sudo kubectl get nodes -o wide"
```
Saída esperada: `vm-node-1`, `vm-node-2` e `vm-node-3` com `STATUS = Ready` e `ROLES = control-plane,etcd,worker`.

> **Teste em uma única máquina potente?** Se quiser testar as 3 VMs localmente em um único computador (`>= 12 GB RAM` recomendados), basta executar `vagrant up` dentro de `infra\` e liberar `nicpromisc2 allow-all` em `vm-node-1-ifpe`, `vm-node-2-ifpe` e `vm-node-3-ifpe`.

### 3. Implantar Banco Replicado, Backend, Frontend, MetalLB e Ingress (a partir do Notebook 1)

> **Ordem importante:** aguarde o `postgres-ha` (`3/3`) ficar `Ready` antes de aplicar o `backend`, evitando `CrashLoopBackOff` durante o download inicial da imagem do PostgreSQL.

Na pasta `infra\` do Notebook 1:
```powershell
# 1. Namespace e Operador CloudNativePG + Patch HA (2 replicas + tolerationSeconds=10)
Get-Content ..\k8s\00-namespace.yaml -Raw | vagrant ssh vm-node-1 -c "sudo kubectl apply -f -"
vagrant ssh vm-node-1 -c "sudo kubectl apply --server-side -f https://raw.githubusercontent.com/cloudnative-pg/cloudnative-pg/release-1.24/releases/cnpg-1.24.1.yaml"
vagrant ssh vm-node-1 -c "sudo kubectl rollout status deployment/cnpg-controller-manager -n cnpg-system --timeout=180s"
Get-Content ..\k8s\patches\cnpg-operator-ha.yaml -Raw | vagrant ssh vm-node-1 -c "cat > /tmp/cnpg-patch.yaml && sudo kubectl patch deployment cnpg-controller-manager -n cnpg-system --patch-file /tmp/cnpg-patch.yaml"
vagrant ssh vm-node-1 -c "sudo kubectl rollout status deployment/cnpg-controller-manager -n cnpg-system --timeout=180s"

# 2. Cluster PostgreSQL HA (3 instancias) — aguardar ficar Ready antes do backend (pode levar ~10-11 min no 1o pull)
Get-Content ..\k8s\01-postgres-ha.yaml -Raw | vagrant ssh vm-node-1 -c "sudo kubectl apply -f -"
vagrant ssh vm-node-1 -c "sudo kubectl wait --for=condition=Ready cluster/postgres-ha -n restaurante-ha --timeout=720s"

# 3. Camadas Backend (3 replicas) e Frontend Nginx (3 replicas)
Get-Content ..\k8s\02-backend-deployment.yaml -Raw | vagrant ssh vm-node-1 -c "sudo kubectl apply -f -"
Get-Content ..\k8s\03-frontend-deployment.yaml -Raw | vagrant ssh vm-node-1 -c "sudo kubectl apply -f -"
vagrant ssh vm-node-1 -c "sudo kubectl rollout status deployment/backend -n restaurante-ha --timeout=300s"
vagrant ssh vm-node-1 -c "sudo kubectl rollout status deployment/frontend -n restaurante-ha --timeout=300s"

# 4. MetalLB L2 + Traefik DaemonSet + Ingress (vIP 172.19.158.210)
vagrant ssh vm-node-1 -c "sudo kubectl apply -f https://raw.githubusercontent.com/metallb/metallb/v0.14.8/config/manifests/metallb-native.yaml"
vagrant ssh vm-node-1 -c "sudo kubectl wait --namespace metallb-system --for=condition=ready pod --selector=app=metallb --timeout=240s"
Get-Content ..\k8s\04-metallb.yaml -Raw | vagrant ssh vm-node-1 -c "sudo kubectl apply -f -"
Get-Content ..\k8s\05-ingress.yaml -Raw | vagrant ssh vm-node-1 -c "sudo kubectl apply -f -"
vagrant ssh vm-node-1 -c "sleep 10 && sudo kubectl wait --for=condition=Complete job/helm-install-traefik -n kube-system --timeout=180s && sudo kubectl rollout status daemonset/traefik -n kube-system --timeout=180s"
```

> **Contorno caso o hotspot Wi-Fi bloqueie/limite downloads nos nós 2 e 3:**  
> Exporte as imagens baixadas do `vm-node-1` via HTTP local e importe nos nós 2 e 3:
> 1. No **Notebook 1**:
> ```powershell
> vagrant ssh vm-node-1 -c "sudo k3s ctr images ls -q | grep -E 'cloudnative-pg|postgres|site-restaurante|nginx' | xargs -r sudo k3s ctr images export /tmp/k8s-images.tar && python3 -m http.server 8899 --directory /tmp"
> ```
> 2. No **Notebook 2** e **Notebook 3**:
> ```powershell
> vagrant ssh vm-node-2 -c "curl -f http://172.19.158.201:8899/k8s-images.tar -o /tmp/k8s-images.tar && sudo k3s ctr images import /tmp/k8s-images.tar && rm -f /tmp/k8s-images.tar"
> ```
> 3. Depois encerre o servidor HTTP com `Ctrl + C` no Notebook 1 e remova `/tmp/k8s-images.tar`.

---

## Roteiro Oficial de Validação na Apresentação (Etapas 1 a 7)

### Etapa 1 — Confirmar Cluster K3s com 3 Nós (`control-plane,etcd,worker`)
```powershell
vagrant ssh vm-node-1 -c "sudo kubectl get nodes -o wide"
```

### Etapa 2 — Confirmar os 3 Componentes (3 Réplicas cada, 1 por Nó = 9 Pods)
```powershell
vagrant ssh vm-node-1 -c "sudo kubectl get cluster,deployments,pods -n restaurante-ha -L cnpg.io/instanceRole -o wide"
```
Conferir na coluna `NODE` que cada nó (`vm-node-1`, `vm-node-2`, `vm-node-3`) hospeda **exatamente 1 Pod `frontend-*`**, **1 Pod `backend-*`** e **1 Pod `postgres-ha-*`**.

### Etapa 3 — Iniciar Monitoramento Contínuo (Teste do Professor)
Em um terminal **Linux / Git Bash / macOS** conectado à rede do laboratório (ou dentro de uma máquina terceira fora da que vai cair):
```bash
while true; do date +"%H:%M:%S"; curl -s -o /dev/null -w "%{http_code}\n" -m 2 http://172.19.158.210; sleep 1; done
```
*(Equivalente no PowerShell do Windows caso necessário):*
```powershell
while ($true) {
    $ts = Get-Date -Format "HH:mm:ss"
    $code = curl.exe -s -o NUL -w "%{http_code}" -m 2 http://172.19.158.210
    Write-Host "$ts - HTTP $code"
    Start-Sleep -Seconds 1
}
```

### Etapa 4 — Persistir Pedido no Banco ANTES da Falha
Abra `http://172.19.158.210/pedido/` no navegador e envie um pedido, ou dispare via terminal:
```bash
# Linux / Git Bash:
curl -s -X POST http://172.19.158.210/api/pedido/ \
  -H "Content-Type: application/json" \
  -d '{"usuario":{"email":"pre-queda@ifpe.edu.br"},"carrinho":[{"nome":"Parmegiana da Casa","quantidade":1,"preco":45.9}],"total":45.9}'
```
*(No PowerShell do Windows, envie o JSON via stdin com `--data-binary "@-"` para evitar quebra de aspas):*
```powershell
'{"usuario":{"email":"pre-queda@ifpe.edu.br"},"carrinho":[{"nome":"Parmegiana da Casa","quantidade":1,"preco":45.9}],"total":45.9}' | curl.exe -s -X POST "http://172.19.158.210/api/pedido/" -H "Content-Type: application/json" --data-binary "@-"
```
Confirme também no navegador em `http://172.19.158.210` que a barra superior exibe **`Frontend`**, **`Backend`** e **`VM/Node`** alternando entre as réplicas.

### Etapa 5 — Simular Queda Física Abrupta do Nó que Hospeda o `Primary`
Descubra em qual nó está o `Primary` (`cnpg.io/instanceRole=primary`) e desligue essa VM abruptamente (ou desconecte o notebook correspondente da energia/rede):
```powershell
# Exemplo se o Primary estiver no vm-node-2: execute no Notebook 2
& "C:\Program Files\Oracle\VirtualBox\VBoxManage.exe" controlvm "vm-node-2-ifpe" poweroff
```
Observe no terminal do **Passo 3** que eventuais oscilações retornam para **`200` em <= 60 segundos**.

### Etapa 6 — Validar Integridade dos Dados e Escrita Durante a Falha
1. Verifique o novo `Primary` promovido pelo CloudNativePG (execute via nó sobrevivente, ex.: `vm-node-1` ou `vm-node-3`):
   ```powershell
   vagrant ssh vm-node-1 -c "sudo kubectl get pods -n restaurante-ha -L cnpg.io/instanceRole -o wide"
   ```
2. Recarregue `http://172.19.158.210/pedido/` ou consulte a API para comprovar que o pedido `pre-queda@ifpe.edu.br` permanece salvo:
   ```bash
   curl -s http://172.19.158.210/api/pedido/
   ```
3. Grave um **novo pedido durante a falha** (com apenas 2 nós ativos) para comprovar que o banco aceita escrita normalmente:
   ```bash
   # Linux / Git Bash:
   curl -s -X POST http://172.19.158.210/api/pedido/ \
     -H "Content-Type: application/json" \
     -d '{"usuario":{"email":"durante-queda@ifpe.edu.br"},"carrinho":[{"nome":"Burger Artesanal","quantidade":2,"preco":32.0}],"total":64.0}'
   ```
   ```powershell
   # PowerShell (Windows):
   '{"usuario":{"email":"durante-queda@ifpe.edu.br"},"carrinho":[{"nome":"Burger Artesanal","quantidade":2,"preco":32.0}],"total":64.0}' | curl.exe -s -X POST "http://172.19.158.210/api/pedido/" -H "Content-Type: application/json" --data-binary "@-"
   ```
4. Religue o nó desligado (`vagrant up vm-node-2` + `nicpromisc2 allow-all`) e confirme a recomposição automática das **9 réplicas** e sincronização WAL da instância que retornou.
5. *(Opcional — prova SQL direta no PostgreSQL `primary` ativo)*:
   > Nota: após o `poweroff`, o pod do banco na VM desligada continua aparecendo como `Running (replica)` por até 5 minutos (tolerância de disco local do CloudNativePG); use `sudo kubectl get nodes,cluster -n restaurante-ha` para comprovar o nó `NotReady` e `READY: 2/3`. Para consultar diretamente a tabela no `primary` vivo sem bater na VM caída:
   ```powershell
   $prim = (vagrant ssh vm-node-1 -c "sudo kubectl get pods -n restaurante-ha -l cnpg.io/instanceRole=primary -o name" | Select-Object -Last 1).Trim()
   vagrant ssh vm-node-1 -c "sudo kubectl exec -n restaurante-ha $prim -- psql -U postgres -d restaurante_db -c 'SELECT id, cliente_email, valor_total, atendido_por_pod FROM meu_restaurante_pedido ORDER BY id;'"
   ```

### Etapa 7 — Bônus Opcional: Auto-Escalonamento Horizontal (`HPA + k6`)
Se desejar demonstrar escalonamento sob carga **somente após concluir as etapas obrigatórias 1 a 6 (e religar o 3º nó)**, remova a restrição `podAntiAffinity` do `backend` para liberar mais de 1 pod de backend por máquina (permitindo que as réplicas `4..10` entrem em `Running` em vez de `Pending`), aplique o HPA e execute o `k6`:
```powershell
'{"spec":{"template":{"spec":{"affinity":null}}}}' | vagrant ssh vm-node-1 -c "cat > /tmp/no-aff.json && sudo kubectl patch deploy backend -n restaurante-ha --type=merge --patch-file /tmp/no-aff.json"
Get-Content ..\k8s\opcional-hpa\hpa-backend.yaml -Raw | vagrant ssh vm-node-1 -c "sudo kubectl apply -f -"
k6 run ..\loadtest\stress.js
vagrant ssh vm-node-1 -c "sudo kubectl get hpa,pods -n restaurante-ha"
```

---

## Gerenciamento Diário das VMs

Sempre utilize `vagrant halt` antes de desligar os notebooks fora dos testes de falha para manter o quorum `etcd` e os volumes do PostgreSQL íntegros:

```powershell
# Desligar (nós secundários primeiro, nó 1 por último)
vagrant halt vm-node-3
vagrant halt vm-node-2
vagrant halt vm-node-1

# Religar
vagrant up vm-node-1
vagrant up vm-node-2
vagrant up vm-node-3
```
