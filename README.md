# Projeto K8s HA — *Fome de Quê?* (Alta Disponibilidade, Tolerância a Falhas e Auto-Escalonamento)

Projeto acadêmico de **Orquestração de Contêineres (Docker + Kubernetes)** aplicando alta disponibilidade em múltiplas camadas sobre **3 máquinas virtuais**, balanceamento de carga L2, persistência de estado replicada, recuperação automática (*self-healing*), escalonamento horizontal orientado a requisições (**HPA + k6**) e *failover* transparente com perda zero de dados.

---

## Arquitetura do Cluster

```mermaid
flowchart TB
    User["Usuário / Navegador / k6 (Windows Host)"]

    subgraph VIPs["IPs Virtuais Flutuantes (Host-Only 192.168.56.0/24)"]
        AppVIP["MetalLB VIP: 192.168.56.100:80 (App HTTP)"]
        ApiVIP["Keepalived VRRP VIP: 192.168.56.10:6443 (K8s API)"]
    end

    User -->|HTTP| AppVIP
    User -->|kubectl / k9s| ApiVIP

    subgraph Cluster["Cluster Kubernetes K3s HA (etcd Quorum em 3 VMs)"]
        subgraph VM1["vm-node-1 (192.168.56.11) - Master / Worker"]
            K1["K3s Server + etcd + Keepalived (Prio 150)"]
            T1["Traefik Ingress (DaemonSet)"]
            A1["site-restaurante Pods (3..10 via HPA)"]
            P1["postgres-ha (CloudNativePG)"]
        end

        subgraph VM2["vm-node-2 (192.168.56.12) - Master / Worker"]
            K2["K3s Server + etcd + Keepalived (Prio 120)"]
            T2["Traefik Ingress (DaemonSet)"]
            A2["site-restaurante Pods (3..10 via HPA)"]
            P2["postgres-ha (CloudNativePG)"]
        end

        subgraph VM3["vm-node-3 (192.168.56.13) - Master / Worker"]
            K3["K3s Server + etcd + Keepalived (Prio 100)"]
            T3["Traefik Ingress (DaemonSet)"]
            A3["site-restaurante Pods (3..10 via HPA)"]
            P3["postgres-ha (CloudNativePG)"]
        end
    end

    ApiVIP --> K1
    ApiVIP -. failover .-> K2
    ApiVIP -. failover .-> K3

    AppVIP --> T1
    AppVIP -. failover .-> T2
    AppVIP -. failover .-> T3

    T1 & T2 & T3 -->|Service ClusterIP| A1 & A2 & A3
    A1 & A2 & A3 -->|postgres-ha-rw:5432| P1 & P2 & P3
```

---

## Mapa de IPs e Tecnologias

| Camada | Tecnologia | Endereço / Recurso | Papel no Projeto |
| :--- | :--- | :--- | :--- |
| **Virtualização / IaC** | VirtualBox 7.2 + Vagrant | `vm-node-1/2/3` (`Ubuntu 22.04`) | Infraestrutura mínima de 3 nós físicos/virtuais simulados |
| **Rede Privada** | VirtualBox Host-Only (`eth1`) | `192.168.56.11`, `.12`, `.13` | Comunicação intra-cluster, etcd, Flannel VXLAN e VRRP/ARP |
| **Control Plane HA** | K3s `v1.30.6+k3s1` + Keepalived | VIP `https://192.168.56.10:6443` | Quorum `etcd` em 3 nós; API continua acessível se 1 VM cair |
| **Ingress / LoadBalancer** | MetalLB (L2) + Traefik `DaemonSet` | VIP `http://192.168.56.100` | IP externo único com failover L2 ARP e `retry` automático |
| **Aplicação (Stateless)** | Django 4.2 + DRF + Gunicorn + WhiteNoise | `docker.io/rafaal2/site-restaurante:latest` | Cardápio e pedidos; exibe **Pod** e **VM/Node** no topo da UI |
| **Auto-Escalonamento** | Metrics Server + HPA (`autoscaling/v2`) | `3` até `10` réplicas (CPU alvo `50%`) | Escala réplicas automaticamente sob picos de requisições |
| **Banco de Dados (Stateful)** | CloudNativePG (`PostgreSQL 16.4`) | `1 Primary + 2 Replicas` (`postgres-ha-rw`) | Replicação contínua entre as 3 VMs e promoção automática do Primary |

---

## Estrutura do Projeto

- [infra/Vagrantfile](infra/Vagrantfile) — Definição das 3 VMs Ubuntu 22.04 (`vm-node-1`, `vm-node-2`, `vm-node-3`).
- [infra/provision-k3s.sh](infra/provision-k3s.sh) — Provisionamento automático do Keepalived (`192.168.56.10`), K3s HA `etcd` e detecção rápida de falha (`node-monitor-grace-period=16s`).
- [app/](app/) — Código Django 12-Factor modernizado, [Dockerfile](app/Dockerfile) e [entrypoint.sh](app/entrypoint.sh).
- [k8s/00-namespace.yaml](k8s/00-namespace.yaml) — Namespace `restaurante-ha`.
- [k8s/01-postgres-ha.yaml](k8s/01-postgres-ha.yaml) — Cluster PostgreSQL HA com CloudNativePG (`3` instâncias + antiafinidade por nó).
- [k8s/02-app-deployment.yaml](k8s/02-app-deployment.yaml) — `Deployment`, `Service`, `ConfigMap`, `Secret`, `PodDisruptionBudget`, probes (`/livez/`, `/readyz/`) e `topologySpreadConstraints`.
- [k8s/03-metallb.yaml](k8s/03-metallb.yaml) e [k8s/04-ingress.yaml](k8s/04-ingress.yaml) — Pool L2 MetalLB (`192.168.56.100-105`), Traefik `DaemonSet` + `Middleware` `retry-ha` + `Ingress`.
- [k8s/05-hpa.yaml](k8s/05-hpa.yaml) — Política de `HorizontalPodAutoscaler` (`minReplicas: 3`, `maxReplicas: 10`).
- [loadtest/stress.js](loadtest/stress.js) — Script **k6** para gerar carga concorrente de leitura e criação de pedidos.

---

## URLs da Aplicação no Navegador

- **Site principal (*Fome de Quê?*):** `http://192.168.56.100`
- **Tela de pedidos + histórico em tempo real no PostgreSQL HA:** `http://192.168.56.100/pedido/`
- **Probes JSON (mostram Pod e VM):** `http://192.168.56.100/livez/` e `http://192.168.56.100/readyz/`

> Na barra superior escura do site (`Pod: ... | VM/Node: ...`), recarregar a página alterna entre os pods rodando nas 3 VMs diferentes.

---

## Roteiro Passo a Passo para Apresentação ao Vivo (Faculdade)

Abra dois terminais PowerShell no Windows antes de começar:
- **Terminal 1 (Observabilidade em tempo real):**
  ```powershell
  k9s -n restaurante-ha
  ```
  *(Ou monitore com `kubectl get pods,hpa -n restaurante-ha -o wide -w`)*

### 1. Mostrar a Topologia das 3 VMs e Banco Replicado
```powershell
kubectl get nodes -o wide
kubectl get cluster,pods -n restaurante-ha -L cnpg.io/instanceRole -o wide
```
Destaque: 3 nós `control-plane,etcd,master`, 1 PostgreSQL `primary` e 2 `replica` (cada instância em uma VM distinta), mais 3 pods da aplicação espalhados nas 3 VMs.

### 2. Provar Balanceamento de Carga entre as 3 VMs
No navegador (`http://192.168.56.100`), atualize a página e observe o **Pod** e o **VM/Node** mudando no topo, ou rode no PowerShell:
```powershell
python -c "import urllib.request; [print(urllib.request.urlopen('http://192.168.56.100/livez/').read().decode()) for _ in range(9)]"
```

### 3. Provar Auto-Recuperação (*Self-Healing*) de Container/Pod
Exclua um dos pods da aplicação ao vivo enquanto sonda o site:
```powershell
kubectl get pods -n restaurante-ha -l app=site-restaurante
kubectl delete pod <NOME_DO_POD> -n restaurante-ha --wait=false
kubectl get pods -n restaurante-ha -l app=site-restaurante -w
```
O site permanece respondendo `200 OK` pelos outros 2 pods enquanto o Kubernetes sobe um pod substituto automaticamente em segundos.

### 4. Provar Escalonamento Automático Orientado a Requisições (HPA + k6)
Rode o teste de estresse do **k6** (40 usuários virtuais concorrentes por 75 segundos) enquanto acompanha no `k9s` ou em outro terminal:
```powershell
k6 run C:\Users\rafae\.gemini\antigravity\scratch\projeto-k8s-ha\loadtest\stress.js
```
Em paralelo ou logo após o término:
```powershell
kubectl get hpa,pods -n restaurante-ha -o wide
```
Os pods escalam automaticamente de `3` até `10` distribuídos entre as 3 VMs para absorver o pico sem quedas (`http_req_failed = 0%`).

### 5. Provar Tolerância a Falhas e *Failover* Derrubando uma VM Inteira
1. Faça um pedido na página `http://192.168.56.100/pedido/` (ou observe um pedido existente).
2. Identifique em qual VM está o PostgreSQL **`primary`**:
   ```powershell
   kubectl get pods -n restaurante-ha -L cnpg.io/instanceRole -o wide
   ```
3. Simule a queda brusca de energia da VM (ex.: `vm-node-3` ou a que estiver com o `primary`):
   ```powershell
   & "C:\Program Files\Oracle\VirtualBox\VBoxManage.exe" controlvm vm-node-3 poweroff
   ```
4. Acompanhe o nó ir para `NotReady` e o failover automático acontecer (~20–35s):
   ```powershell
   kubectl get nodes,cluster,pods -n restaurante-ha -L cnpg.io/instanceRole -o wide
   ```
   - O Kubernetes reescalona os pods perdidos nos 2 nós sobreviventes.
   - O MetalLB redireciona o IP `192.168.56.100` para os nós ativos.
   - O **CloudNativePG** promove uma das réplicas para **Primary** automaticamente.
   - Acesse `http://192.168.56.100/pedido/`: os pedidos anteriores continuam intactos e novos pedidos são gravados normalmente!
5. Religue a VM e observe a sincronização automática de volta:
   ```powershell
   & "C:\Program Files\Oracle\VirtualBox\VBoxManage.exe" startvm vm-node-3 --type headless
   kubectl get nodes,cluster,pods -n restaurante-ha -L cnpg.io/instanceRole -o wide
   ```

---

## Gerenciamento Diário das VMs (Economizar Memória RAM)

Como as 3 VMs consomem cerca de ~5,3 GB de RAM juntas, desligue de forma limpa quando não estiver usando e religue antes da apresentação:

**Desligar as 3 VMs (sem perder estado do cluster):**
```powershell
& "C:\Program Files\Oracle\VirtualBox\VBoxManage.exe" controlvm vm-node-1 acpipowerbutton
& "C:\Program Files\Oracle\VirtualBox\VBoxManage.exe" controlvm vm-node-2 acpipowerbutton
& "C:\Program Files\Oracle\VirtualBox\VBoxManage.exe" controlvm vm-node-3 acpipowerbutton
```

**Religar as 3 VMs em segundo plano (`headless`):**
```powershell
& "C:\Program Files\Oracle\VirtualBox\VBoxManage.exe" startvm vm-node-1 --type headless
& "C:\Program Files\Oracle\VirtualBox\VBoxManage.exe" startvm vm-node-2 --type headless
& "C:\Program Files\Oracle\VirtualBox\VBoxManage.exe" startvm vm-node-3 --type headless
```
> **Dica:** Antes de ligar as 3 VMs, deixe o Docker Desktop fechado (`wsl --shutdown`) caso o computador tenha 16 GB de RAM para garantir folga de memória.
