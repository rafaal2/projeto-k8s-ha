let carrinho = [];

function notify(msg, type = "info") {
  if (typeof window.showToast === "function") {
    window.showToast(msg, type);
  } else {
    alert(msg);
  }
}

// Adiciona produto ao carrinho e verifica autenticacao
function adicionarAoCarrinho(id, nome, preco, imagem) {
  const usuario = localStorage.getItem("usuario");
  if (!usuario) {
    notify("Faça login abaixo para adicionar itens ao carrinho.", "warning");
    const contact = document.getElementById("contact");
    if (contact) {
      contact.scrollIntoView({ behavior: "smooth" });
    } else {
      window.location.href = "/#contact";
    }
    return false;
  }

  const produtoExistente = carrinho.find(produto => produto.id === id);

  if (produtoExistente) {
    produtoExistente.quantidade += 1;
  } else {
    carrinho.push({ id, nome, preco, imagem, quantidade: 1 });
  }

  salvarCarrinho();
  atualizarCarrinho();
  return true;
}

// Adiciona produto e redireciona para a pagina de pedidos
function adicionarPedidoERedirecionar(id, nome, preco, imagem) {
  const salvo = JSON.parse(localStorage.getItem("carrinho") || "[]");
  carrinho = salvo;
  if (adicionarAoCarrinho(id, nome, preco, imagem)) {
    window.location.href = "/pedido/";
  }
}

// Reduz a quantidade de um produto no carrinho
function reduzirDoCarrinho(id) {
  const produto = carrinho.find(produto => produto.id === id);

  if (produto) {
    produto.quantidade -= 1;
    if (produto.quantidade <= 0) {
      carrinho = carrinho.filter(item => item.id !== id);
    }
  }

  salvarCarrinho();
  atualizarCarrinho();
}

// Remove um produto do carrinho
function removerDoCarrinho(id) {
  carrinho = carrinho.filter(produto => produto.id !== id);
  salvarCarrinho();
  atualizarCarrinho();
}

// Cancela o pedido
function cancelarPedido() {
  carrinho = [];
  localStorage.removeItem("carrinho");
  atualizarCarrinho();
  if (typeof window.atualizarNavbar === "function") {
    window.atualizarNavbar();
  }
}

// Salva o carrinho no localStorage
function salvarCarrinho() {
  localStorage.setItem("carrinho", JSON.stringify(carrinho));
  if (typeof window.atualizarNavbar === "function") {
    window.atualizarNavbar();
  }
}

// Atualiza a interface do carrinho
function atualizarCarrinho() {
  const carrinhoDiv = document.getElementById("carrinho");
  const totalDiv = document.getElementById("total");
  if (!carrinhoDiv || !totalDiv) return;

  carrinhoDiv.innerHTML = "";
  let total = 0;

  if (carrinho.length === 0) {
    carrinhoDiv.innerHTML =
      '<div class="cart-empty">Seu carrinho está vazio. Escolha um prato no cardápio para começar.</div>';
  }

  carrinho.forEach(produto => {
    total += produto.preco * produto.quantidade;
    const imgSrc =
      (produto.imagem || "").startsWith("/") || (produto.imagem || "").startsWith("http")
        ? produto.imagem
        : `/static/images/${produto.imagem}`;

    carrinhoDiv.innerHTML += `
      <div class="cart-row">
        <div class="cart-row-info">
          <img src="${imgSrc}" alt="${produto.nome}" class="cart-thumb">
          <div>
            <p class="cart-item-name">${produto.nome}</p>
            <p class="cart-item-price">R$ ${Number(produto.preco).toFixed(2)} un.</p>
          </div>
        </div>
        <div class="cart-row-actions">
          <div class="qty-stepper">
            <button type="button" class="qty-btn" onclick="reduzirDoCarrinho(${produto.id})" aria-label="Diminuir">-</button>
            <span class="qty-value">${produto.quantidade}</span>
            <button type="button" class="qty-btn" onclick="adicionarAoCarrinho(${produto.id}, '${produto.nome}', ${produto.preco}, '${produto.imagem}')" aria-label="Aumentar">+</button>
          </div>
          <button type="button" class="remove-icon-btn" onclick="removerDoCarrinho(${produto.id})" title="Remover item" aria-label="Remover">
            <i class="fas fa-trash-alt" aria-hidden="true"></i>
          </button>
        </div>
      </div>
    `;
  });

  totalDiv.textContent = total.toFixed(2);
  if (typeof window.atualizarNavbar === "function") {
    window.atualizarNavbar();
  }
}

// Carrega pedidos persistidos no PostgreSQL
async function carregarPedidosSalvos() {
  const container = document.getElementById("historico-pedidos");
  if (!container) return;

  try {
    const response = await fetch("/api/pedido/");
    const data = await response.json();
    const pedidos = data.pedidos || [];

    if (pedidos.length === 0) {
      container.innerHTML =
        '<div class="cart-empty">Nenhum pedido registrado no banco ainda.</div>';
      return;
    }

    container.innerHTML = pedidos
      .map(
        p => `
      <article class="db-order-card">
        <div class="db-order-top">
          <span class="db-order-id">Pedido #${p.id} — R$ ${Number(p.valor_total).toFixed(2)}</span>
          <span class="db-pod-pill">Pod: ${p.atendido_por_pod || "N/A"}</span>
        </div>
        <div class="db-order-items">${p.resumo_itens || "(sem itens)"}</div>
        <div class="db-order-meta">Cliente: ${p.cliente_email || "visitante"} · ${new Date(
          p.criado_em
        ).toLocaleString("pt-BR")}</div>
      </article>
    `
      )
      .join("");
  } catch (err) {
    console.error("Erro ao carregar pedidos:", err);
    container.innerHTML =
      '<div class="cart-empty" style="color:#b91c1c;">Erro ao consultar pedidos no banco.</div>';
  }
}

// Finaliza o pedido gravando no PostgreSQL via API
async function finalizarPedido() {
  try {
    if (!carrinho || carrinho.length === 0) {
      notify("Adicione itens ao carrinho antes de finalizar.", "warning");
      return;
    }

    const usuario = JSON.parse(localStorage.getItem("usuario") || "null") || {
      email: "visitante@restaurante.local",
    };

    const response = await fetch("/api/pedido/", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        usuario: usuario.email,
        carrinho: carrinho,
        total: carrinho.reduce(
          (total, produto) => total + produto.preco * produto.quantidade,
          0
        ),
      }),
    });

    const result = await response.json();
    if (response.ok) {
      cancelarPedido();
      await carregarPedidosSalvos();
      notify(`Pedido #${result.pedido.id} salvo no PostgreSQL (Pod: ${result.pod})!`, "success");
    } else {
      notify(result.error || "Erro ao finalizar o pedido. Tente novamente.", "error");
    }
  } catch (error) {
    console.error("Erro ao finalizar o pedido:", error);
    notify("Ocorreu um erro ao finalizar o pedido.", "error");
  }
}
