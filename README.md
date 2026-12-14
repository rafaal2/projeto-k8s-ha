# Projeto K8s HA — *Fome de Quê?* (Alta Disponibilidade, Tolerância a Falhas e Auto-Escalonamento)

Projeto acadêmico de **Orquestração de Contêineres (Docker + Kubernetes)** aplicando alta disponibilidade em múltiplas camadas sobre **3 máquinas virtuais distribuídas em 3 notebooks físicos** (via rede Bridge Wi-Fi), com balanceamento de carga L2, persistência de estado replicada, recuperação automática (*self-healing*), escalonamento horizontal orientado a requisições (**HPA + k6**) e *failover* transparente com perda zero de dados.

---

## Arquitetura do Cluster (Multi-Notebook em Rede Bridge)

```mermaid
flowchart TB
    User["Usuário / Navegador / k6 (Qualquer Notebook na Rede)"]

    subgraph VIP["IP Virtual Flutuante (Rede Bridge Wi-Fi 172.19.158.0/24)"]
        AppVIP["MetalLB VIP: 172.19.158.210:80 (App HTTP)"]
    end

    User -->|HTTP| AppVIP

    subgraph Cluster["Cluster Kubernetes K3s HA (etcd Quorum em 3 Notebooks)"]
        subgraph NB1["Notebook 1 — vm-node-1 (172.19.158.201)"]
            K1["K3s Server + etcd (Bootstrap)"]
            T1["Traefik Ingress (DaemonSet)"]
            A1["site-restaurante Pods"]
            P1["postgres-ha-1 (CloudNativePG)"]
        end

        subgraph NB2["Notebook 2 — vm-node-2 (172.19.158.202)"]
            K2["K3s Server + etcd (Member)"]
            T2["Traefik Ingress (DaemonSet)"]
            A2["site-restaurante Pods"]
            P2["postgres-ha-2 (CloudNativePG)"]
        end

        subgraph NB3["Notebook 3 — vm-node-3 (172.19.158.203)"]
            K3["K3s Server + etcd (Member)"]
            T3["Traefik Ingress (DaemonSet)"]
            A3["site-restaurante Pods"]
            P3["postgres-ha-3 (CloudNativePG)"]
        end
    end

    AppVIP --> T1
    AppVIP -. failover L2 ARP .-> T2
    AppVIP -. failover L2 ARP .-> T3

    T1 & T2 & T3 -->|Service ClusterIP| A1 & A2 & A3
    A1 & A2 & A3 -->|postgres-ha-rw:5432| P1 & P2 & P3
```

---

## Mapa de IPs e Tecnologias

| Camada | Tecnologia | Endereço / Recurso | Papel no Projeto |
| :--- | :--- | :--- | :--- |
| **Virtualização / IaC** | VirtualBox 7.2 + Vagrant 2.4.3 | `vm-node-1`, `vm-node-2`, `vm-node-3` (`Ubuntu 22.04`) | 1 VM por notebook físico para isolamento real de hardware |
| **Rede Compartilhada** | VirtualBox Bridge (`eth1`) | `172.19.158.201`, `.202`, `.203` | Comunicação direta entre notebooks via hotspot Wi-Fi (Modo Promíscuo ativo) |
| **Control Plane HA** | K3s `v1.30.6+k3s1` (`etcd` embutido) | `https://172.19.158.201:6443` | Quorum `etcd` distribuído nos 3 nós; API tolera queda de 1 notebook |
| **Ingress / LoadBalancer** | MetalLB (L2) + Traefik `DaemonSet` | VIP `http://172.19.158.210` | IP externo único na rede Wi-Fi com failover L2 ARP e `retry` automático |
| **Aplicação (Stateless)** | Django 4.2 + DRF + Gunicorn + WhiteNoise | `docker.io/rafaal2/site-restaurante:latest` | Cardápio e pedidos; exibe **Pod** e **VM/Node** no topo da UI |
| **Auto-Escalonamento** | Metrics Server + HPA (`autoscaling/v2`) | `3` até `10` réplicas (CPU alvo `50%`) | Escala réplicas automaticamente sob picos de requisições |
| **Banco de Dados (Stateful)** | CloudNativePG (`PostgreSQL 16.4`) | `1 Primary + 2 Replicas` (`postgres-ha-rw`) | Replicação contínua entre os 3 notebooks e promoção automática do Primary |

---

## Estrutura do Projeto

- [infra/Vagrantfile](infra/Vagrantfile) — Definição das 3 VMs Ubuntu 22.04 em rede Bridge (`172.19.158.201`, `.202`, `.203`).
- [infra/provision-k3s.sh](infra/provision-k3s.sh) — Provisionamento automático do cluster K3s HA (`etcd`) e parâmetros de detecção rápida de falha.
- [app/](app/) — Código Django 12-Factor, [Dockerfile](app/Dockerfile) e [entrypoint.sh](app/entrypoint.sh).
- [k8s/00-namespace.yaml](k8s/00-namespace.yaml) — Namespace `restaurante-ha`.
- [k8s/01-postgres-ha.yaml](k8s/01-postgres-ha.yaml) — Cluster PostgreSQL HA com CloudNativePG (`instances: 3` + antiafinidade por nó).
- [k8s/02-app-deployment.yaml](k8s/02-app-deployment.yaml) — `Deployment`, `Service`, `ConfigMap`, `Secret`, `PodDisruptionBudget`, probes (`/livez/`, `/readyz/`) e distribuição entre nós.
- [k8s/03-metallb.yaml](k8s/03-metallb.yaml) e [k8s/04-ingress.yaml](k8s/04-ingress.yaml) — Pool L2 MetalLB (`172.19.158.210`), Traefik `DaemonSet` + `Middleware` `retry-ha` + `Ingress` (`HOSTS: *`).
- [k8s/05-hpa.yaml](k8s/05-hpa.yaml) — Política de `HorizontalPodAutoscaler` (`minReplicas: 3`, `maxReplicas: 10`).
- [loadtest/stress.js](loadtest/stress.js) — Script **k6** para gerar carga concorrente de leitura e criação de pedidos.

---

## Como Subir o Cluster nos 3 Notebooks (Guia Passo a Passo)

> **Pré-requisitos em cada notebook:**
> - Conectar todos os notebooks ao **mesmo hotspot Wi-Fi** (sub-rede `172.19.158.0/24`).
> - Abrir o **VS Code / PowerShell como Administrador** e clonar o projeto fora de pastas sincronizadas (ex.: `C:\projeto-k8s-ha`).
> - Caso o VirtualBox seja `7.2.x`, liberar a versão no driver do Vagrant antes do primeiro `vagrant up`:
>   ```powershell
>   $vpath = "C:\Program Files\Vagrant\embedded\gems\gems"
>   if (-not (Test-Path $vpath)) {$vpath = "C:\HashiCorp\Vagrant\embedded\gems\gems" }
>   Get-ChildItem -Path $vpath -Recurse -Filter "meta.rb" \vert{} Where-Object { $_.FullName -match "virtualbox" } | ForEach-Object {
>       (Get-Content $_.FullName) -replace '"7\.1" => Version_7_1,', '"7.1" => Version_7_1, "7.2" => Version_7_1,' \vert{} Set-Content $_.FullName
>   }
>   ```

### 1. Subir o Nó Principal (`vm-node-1` — Notebook 1)
Na pasta `infra\`:
```powershell
vagrant up vm-node-1
& "C:\Program Files\Oracle\VirtualBox\VBoxManage.exe" controlvm "vm-node-1" nicpromisc2 allow-all
```
*(Se o VirtualBox perguntar qual interface usar para Bridge, selecione a placa **Wi-Fi**).*

### 2. Implantar Infraestrutura Base, Banco e Aplicação (a partir do Notebook 1)
Na pasta `infra\`, envie os manifestos via SSH para o `vm-node-1`:
```powershell
Get-Content ..\k8s\00-namespace.yaml -Raw | vagrant ssh vm-node-1 -c "sudo kubectl apply -f -"

# Operador CloudNativePG + Cluster PostgreSQL HA
vagrant ssh vm-node-1 -c "sudo kubectl apply --server-side -f [https://raw.githubusercontent.com/cloudnative-pg/cloudnative-pg/release-1.24/releases/cnpg-1.24.1.yaml](https://raw.githubusercontent.com/cloudnative-pg/cloudnative-pg/release-1.24/releases/cnpg-1.24.1.yaml)"
vagrant ssh vm-node-1 -c "sudo kubectl rollout status deployment/cnpg-controller-manager -n cnpg-system --timeout=180s"
Get-Content ..\k8s\01-postgres-ha.yaml -Raw | vagrant ssh vm-node-1 -c "sudo kubectl apply -f -"

# Aplicação Django + MetalLB (VIP 172.19.158.210) + Ingress + HPA
Get-Content ..\k8s\02-app-deployment.yaml -Raw | vagrant ssh vm-node-1 -c "sudo kubectl apply -f -"
vagrant ssh vm-node-1 -c "sudo kubectl apply -f [https://raw.githubusercontent.com/metallb/metallb/v0.14.8/config/manifests/metallb-native.yaml](https://raw.githubusercontent.com/metallb/metallb/v0.14.8/config/manifests/metallb-native.yaml)"
vagrant ssh vm-node-1 -c "sudo kubectl wait --namespace metallb-system --for=condition=ready pod --selector=app=metallb --timeout=240s"
Get-Content ..\k8s\03-metallb.yaml -Raw | vagrant ssh vm-node-1 -c "sudo kubectl apply -f -"
Get-Content ..\k8s\04-ingress.yaml -Raw | vagrant ssh vm-node-1 -c "sudo kubectl apply -f -"
Get-Content ..\k8s\05-hpa.yaml -Raw | vagrant ssh vm-node-1 -c "sudo kubectl apply -f -"
```

### 3. Integrar o Notebook 2 (`vm-node-2`) e o Notebook 3 (`vm-node-3`)
Em cada notebook adicional (na pasta `infra\`):
```powershell
# No Notebook 2:
vagrant up vm-node-2
& "C:\Program Files\Oracle\VirtualBox\VBoxManage.exe" controlvm "vm-node-2" nicpromisc2 allow-all

# No Notebook 3:
vagrant up vm-node-3
& "C:\Program Files\Oracle\VirtualBox\VBoxManage.exe" controlvm "vm-node-3" nicpromisc2 allow-all
```

> **Contorno de DNS / Transferência Local de Imagens (Hotspot Wi-Fi):**
> Caso o hotspot bloqueie ou dê timeout na resolução DNS externa do `ghcr.io` nos nós 2 e 3, transfira as imagens já baixadas direto do `vm-node-1` pela rede local:
> 1. **No Notebook 1:**
>    ```powershell
>    vagrant ssh vm-node-1 -c "sudo k3s ctr images ls -q | grep -E 'cloudnative-pg|postgres' | xargs -r sudo k3s ctr images export /tmp/pg-images.tar && python3 -m http.server 8899 --directory /tmp"
>    ```
> 2. **No Notebook 2 / Notebook 3:**
>    ```powershell
>    vagrant ssh vm-node-2 -c "curl -f [http://172.19.158.201:8899/pg-images.tar](http://172.19.158.201:8899/pg-images.tar) -o /tmp/pg-images.tar && sudo k3s ctr images import /tmp/pg-images.tar && rm -f /tmp/pg-images.tar"
>    ```
> 3. **De volta ao Notebook 1:** encerre o servidor HTTP com `Ctrl + C` e limpe o temporário com `vagrant ssh vm-node-1 -c "sudo rm -f /tmp/pg-images.tar"`.

### 4. Escalar para 3 Instâncias e Validar os 3 Nós
Com `vm-node-1`, `vm-node-2` e `vm-node-3` em `Ready`, garanta `instances: 3` em `k8s/01-postgres-ha.yaml` e `replicas: 3` em `k8s/02-app-deployment.yaml`, e aplique no Notebook 1:
```powershell
Get-Content ..\k8s\01-postgres-ha.yaml -Raw | vagrant ssh vm-node-1 -c "sudo kubectl apply -f -"
Get-Content ..\k8s\02-app-deployment.yaml -Raw | vagrant ssh vm-node-1 -c "sudo kubectl apply -f -"
vagrant ssh vm-node-1 -c "sudo kubectl get nodes,pods -n restaurante-ha -o wide"
```

---

## URLs da Aplicação no Navegador (Qualquer Notebook Conectado no Wi-Fi)

Como o Ingress usa curinga (`HOSTS: *`), não é necessário editar o arquivo `hosts` do Windows:
- **Site principal (*Fome de Quê?*):** `http://172.19.158.210`
- **Tela de pedidos + histórico no PostgreSQL HA:** `http://172.19.158.210/pedido/`
- **Probes JSON (mostram Pod e VM):** `http://172.19.158.210/livez/` e `http://172.19.158.210/readyz/`

---

## Roteiro de Demonstração ao Vivo (Apresentação)

1. **Topologia e Banco Replicado:**
   ```powershell
   vagrant ssh vm-node-1 -c "sudo kubectl get nodes -o wide ; sudo kubectl get cluster,pods -n restaurante-ha -L cnpg.io/instanceRole -o wide"
   ```
2. **Balanceamento de Carga:** Abra `http://172.19.158.210` em dois notebooks diferentes e recarregue a página para ver o **Pod** e o **VM/Node** alternando no topo.
3. **Auto-Recuperação (*Self-Healing*):** Delete um pod da aplicação e observe o Kubernetes recriá-lo imediatamente sem tirar o site do ar:
   ```powershell
   vagrant ssh vm-node-1 -c "sudo kubectl delete pod -l app=site-restaurante -n restaurante-ha --field-selector=spec.nodeName=vm-node-2 --wait=false"
   ```
4. **Escalonamento Automático (HPA + k6):** Ajuste a URL alvo no `loadtest\stress.js` para `http://172.19.158.210` e execute `k6 run .\loadtest\stress.js` enquanto monitora `sudo kubectl get hpa,pods -n restaurante-ha -w`.
5. **Tolerância a Falhas (Queda Física de 1 Notebook):** Desligue abruptamente a VM que hospeda o `primary` (`VBoxManage controlvm <vm> poweroff`), aguarde ~20–35s e verifique que o MetalLB redireciona o VIP `172.19.158.210` e o CloudNativePG promove uma réplica para `primary` automaticamente.

---

## Gerenciamento Diário das VMs (Desligar e Religar sem Perder Estado)

Sempre desligue as VMs via `vagrant halt` antes de desligar os notebooks para preservar o estado do `etcd` e do PostgreSQL:

```powershell
# Desligar (na ordem: nós secundários primeiro, nó 1 por último)
vagrant halt vm-node-3
vagrant halt vm-node-2
vagrant halt vm-node-1

# Religar em outro dia (após conectar os 3 notebooks no mesmo hotspot Wi-Fi)
vagrant up vm-node-1
vagrant up vm-node-2
vagrant up vm-node-3
```