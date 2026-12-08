window.showToast = function (message, type = "info") {
  let container = document.getElementById("toast-container");
  if (!container) {
    container = document.createElement("div");
    container.id = "toast-container";
    container.className = "toast-container";
    document.body.appendChild(container);
  }
  const toast = document.createElement("div");
  toast.className = `toast toast--${type}`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => {
    toast.remove();
  }, 3800);
};

window.atualizarNavbar = function () {
  const badge = document.getElementById("nav-cart-count");
  if (badge) {
    const salvo = JSON.parse(localStorage.getItem("carrinho") || "[]");
    const totalItens = salvo.reduce((acc, item) => acc + (Number(item.quantidade) || 1), 0);
    badge.textContent = String(totalItens);
  }

  const userChip = document.getElementById("user-nav-status");
  if (userChip) {
    const rawUser = localStorage.getItem("usuario");
    if (rawUser) {
      try {
        const parsed = JSON.parse(rawUser);
        userChip.textContent = parsed.email || parsed.nome || "Logado";
        userChip.classList.add("is-visible");
      } catch (_) {
        userChip.classList.remove("is-visible");
      }
    } else {
      userChip.textContent = "";
      userChip.classList.remove("is-visible");
    }
  }
};

document.addEventListener("DOMContentLoaded", function () {
  verificaAutenticacao();
  window.atualizarNavbar();

  const loginForm = document.getElementById("loginForm");
  if (loginForm) {
    loginForm.addEventListener("submit", validaForms);
  }

  const logoutLink = document.getElementById("logoutLink");
  if (logoutLink) {
    logoutLink.addEventListener("click", function () {
      localStorage.removeItem("usuario");
      localStorage.removeItem("token");
    });
  }

  const navToggle = document.getElementById("navToggle");

  // Smooth scroll apenas para links internos na mesma pagina
  document.querySelectorAll("a").forEach(link => {
    link.addEventListener("click", function (event) {
      if (this.hash && this.pathname === window.location.pathname) {
        const target = document.querySelector(this.hash);
        if (target) {
          event.preventDefault();
          target.scrollIntoView({ behavior: "smooth" });
          history.pushState(null, null, this.hash);
          if (navToggle) navToggle.checked = false;
        }
      }
    });
  });

  const foodMenu = document.getElementById("food-menu");
  const alertSuccess = document.querySelector(".alert-success");
  if (foodMenu && alertSuccess) {
    foodMenu.style.display = "block";
    foodMenu.scrollIntoView({ behavior: "smooth" });
  }
});

let isAuthenticated = false;

function verificaAutenticacao() {
  const usuario = localStorage.getItem("usuario");
  isAuthenticated = !!usuario;
}

function validaForms(event) {
  event.preventDefault();

  const emailInput = document.getElementById("email");
  const senhaInput = document.getElementById("senha");
  const emailErro = document.getElementById("emailErro");
  const senhaErro = document.getElementById("senhaErro");

  emailErro.innerText = "";
  senhaErro.innerText = "";

  const email = emailInput.value.trim();
  const senha = senhaInput.value.trim();
  let valida = true;

  if (email === "") {
    emailErro.innerText = "Por favor, insira seu e-mail.";
    valida = false;
  } else if (!validarEmail(email)) {
    emailErro.innerText = "E-mail inválido.";
    valida = false;
  }

  if (senha === "") {
    senhaErro.innerText = "Por favor, insira sua senha.";
    valida = false;
  } else if (senha.length < 6 || !/[A-Z]/.test(senha) || !/[0-9]/.test(senha)) {
    senhaErro.innerText = "Mínimo 6 caracteres, 1 letra maiúscula e 1 número.";
    valida = false;
  }

  if (!valida) return;

  fetch("/api/login/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, senha }),
  })
    .then(response => response.json())
    .then(data => {
      if (data.success) {
        localStorage.setItem("token", data.token);
        localStorage.setItem("usuario", JSON.stringify(data.usuario));
        isAuthenticated = true;
        window.atualizarNavbar();
        window.showToast(`Bem-vindo(a), ${data.usuario.email}!`, "success");
        const menuSection = document.getElementById("food-menu");
        if (menuSection) {
          menuSection.scrollIntoView({ behavior: "smooth" });
        } else {
          window.location.href = "/#food-menu";
        }
      } else {
        senhaErro.innerText = data.message || "E-mail ou senha incorretos.";
        window.showToast("Credenciais inválidas.", "error");
      }
    })
    .catch(error => {
      console.error("Erro na API:", error);
      emailErro.innerText = "Erro de conexão com o servidor.";
      window.showToast("Erro de conexão com o servidor.", "error");
    });
}

function validarEmail(email) {
  const regex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return regex.test(email);
}
