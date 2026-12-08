#!/usr/bin/env bash
set -euo pipefail

NODE_NAME="$1"
NODE_IP="$2"
VRRP_PRIORITY="$3"
ROLE="$4"

# 1. Desativa swap (obrigatorio para Kubernetes)
swapoff -a || true
sed -i '/ swap / s/^\(.*\)$/#\1/g' /etc/fstab || true

# 1b. Garante DNS estatico (evita perda EDNS0 no proxy NAT 10.0.2.3 do VirtualBox)
rm -f /etc/resolv.conf
printf 'nameserver 8.8.8.8\nnameserver 1.1.1.1\noptions use-vc\n' > /etc/resolv.conf

# 2. Detecta a interface da rede Host-Only (192.168.56.0/24)
IFACE=$(ip -o -4 addr show | awk '$4 ~ /^192\.168\.56\./ {print $2; exit}')
if [ -z "${IFACE}" ]; then
  echo "ERRO: Interface 192.168.56.x nao encontrada!" >&2
  ip -4 addr show >&2
  exit 1
fi
echo "[${NODE_NAME}] Interface Host-Only detectada: ${IFACE} (${NODE_IP})"

# 3. Instala curl e Keepalived
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl ca-certificates keepalived

# 4. Configura Keepalived com VIP 192.168.56.10 para a API do Kubernetes
cat <<'EOF' > /usr/local/bin/check_k3s.sh
#!/bin/sh
curl -ksf https://127.0.0.1:6443/ping >/dev/null 2>&1
EOF
chmod 755 /usr/local/bin/check_k3s.sh

STATE="BACKUP"
if [ "${ROLE}" = "init" ]; then
  STATE="MASTER"
fi

cat <<EOF > /etc/keepalived/keepalived.conf
global_defs {
    router_id ${NODE_NAME}
    enable_script_security
    script_user root
}

vrrp_script chk_k3s {
    script "/usr/local/bin/check_k3s.sh"
    interval 2
    fall 2
    rise 2
}

vrrp_instance VI_K3S {
    state ${STATE}
    interface ${IFACE}
    virtual_router_id 51
    priority ${VRRP_PRIORITY}
    advert_int 1
    authentication {
        auth_type PASS
        auth_pass k3svip26
    }
    virtual_ipaddress {
        192.168.56.10/24
    }
    track_script {
        chk_k3s
    }
}
EOF

systemctl enable keepalived
systemctl restart keepalived

# 5. Configura ajuste de failover rapido e instala K3s em modo HA (etcd em quorum nas 3 VMs)
mkdir -p /etc/rancher/k3s/config.yaml.d
cat <<'EOF' > /etc/rancher/k3s/config.yaml.d/ha-tuning.yaml
kube-controller-manager-arg:
  - "node-monitor-period=4s"
  - "node-monitor-grace-period=16s"
EOF

if [ "${ROLE}" = "init" ]; then
  if ! systemctl is-active --quiet k3s; then
    curl -sfL https://get.k3s.io | INSTALL_K3S_VERSION="v1.30.6+k3s1" sh -s - server \
      --cluster-init \
      --token="k8s-ha-restaurante-token-2026" \
      --node-ip="${NODE_IP}" \
      --advertise-address="${NODE_IP}" \
      --flannel-iface="${IFACE}" \
      --tls-san="192.168.56.10" \
      --tls-san="192.168.56.11" \
      --tls-san="192.168.56.12" \
      --tls-san="192.168.56.13" \
      --disable servicelb \
      --write-kubeconfig-mode=644
  fi

  for i in $(seq 1 60); do
    if kubectl --kubeconfig=/etc/rancher/k3s/k3s.yaml get nodes >/dev/null 2>&1; then
      break
    fi
    sleep 2
  done

  for i in $(seq 1 15); do
    if curl -ks https://192.168.56.10:6443/ping >/dev/null 2>&1; then
      break
    fi
    sleep 2
  done

  sed 's/127\.0\.0\.1/192.168.56.10/g' /etc/rancher/k3s/k3s.yaml > /vagrant/kubeconfig.yaml
  echo "[${NODE_NAME}] kubeconfig.yaml exportado apontando para VIP 192.168.56.10"
else
  for i in $(seq 1 60); do
    if curl -ks https://192.168.56.11:6443/ping >/dev/null 2>&1; then
      break
    fi
    echo "[${NODE_NAME}] Aguardando API do vm-node-1 (192.168.56.11:6443)..."
    sleep 3
  done

  if ! systemctl is-active --quiet k3s; then
    curl -sfL https://get.k3s.io | INSTALL_K3S_VERSION="v1.30.6+k3s1" sh -s - server \
      --server "https://192.168.56.11:6443" \
      --token="k8s-ha-restaurante-token-2026" \
      --node-ip="${NODE_IP}" \
      --advertise-address="${NODE_IP}" \
      --flannel-iface="${IFACE}" \
      --tls-san="192.168.56.10" \
      --tls-san="192.168.56.11" \
      --tls-san="192.168.56.12" \
      --tls-san="192.168.56.13" \
      --disable servicelb \
      --write-kubeconfig-mode=644
  fi
fi

echo "[${NODE_NAME}] Provisionamento concluido!"
