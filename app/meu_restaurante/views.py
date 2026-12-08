import os
import socket
from decimal import Decimal, InvalidOperation

from django.contrib import messages
from django.contrib.auth import authenticate, login, logout
from django.contrib.auth.models import User
from django.db import connection
from django.http import JsonResponse
from django.shortcuts import redirect, render
from rest_framework import status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.status import HTTP_200_OK, HTTP_401_UNAUTHORIZED
from rest_framework.views import APIView
from rest_framework_simplejwt.tokens import RefreshToken

from .models import Pedido
from .serializers import PedidoSerializer


def _cluster_identity():
    return (
        os.environ.get("POD_NAME") or socket.gethostname(),
        os.environ.get("NODE_NAME", "docker-local"),
    )


def livez(request):
    """Liveness probe: confirma que o processo Django/Gunicorn esta ativo."""
    pod, node = _cluster_identity()
    return JsonResponse({"status": "alive", "pod": pod, "node": node}, status=200)


def readyz(request):
    """Readiness probe: valida conectividade com o PostgreSQL antes de receber trafego."""
    pod, node = _cluster_identity()
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1;")
            cursor.fetchone()
        return JsonResponse(
            {"status": "ready", "db": "connected", "pod": pod, "node": node},
            status=200,
        )
    except Exception as exc:
        return JsonResponse(
            {
                "status": "not_ready",
                "db": "error",
                "detail": str(exc),
                "pod": pod,
                "node": node,
            },
            status=503,
        )


# View para a pagina inicial
def index(request):
    return render(request, 'restaurante/index.html')


# View para a pagina de pedidos
def pedido(request):
    return render(request, 'restaurante/pedido.html')


# View para a sessao do cardapio
def cardapio_view(request):
    return render(request, 'restaurante/index.html', {'mostrar_cardapio': True})


# View para o login e registro
def login_view(request):
    if request.method == "POST":
        email = request.POST.get("username")
        senha = request.POST.get("senha")

        user = User.objects.filter(username=email).first()

        if user is None:
            user = User.objects.create_user(username=email, email=email or "", password=senha)
            user.save()
            messages.success(request, "Usuário criado e logado com sucesso!")
            login(request, user)
            return redirect('food-menu')

        user = authenticate(request, username=user.username, password=senha)

        if user:
            login(request, user)
            messages.success(request, "Login efetuado com sucesso!")
            return redirect('food-menu')
        else:
            messages.error(request, "E-mail ou senha inválidos. Tente novamente.")
            return redirect('login')

    return render(request, 'restaurante/index.html')


# API para autenticacao e geracao de token JWT
class LoginView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]

    def post(self, request):
        username = (request.data.get("email") or request.data.get("username") or "").strip()
        senha = request.data.get("senha") or request.data.get("password") or ""

        if not username or not senha:
            return Response(
                {'success': False, 'message': 'E-mail e senha são obrigatórios'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # Auto-provisiona usuario de demonstracao no banco caso ainda nao exista
        if not User.objects.filter(username=username).exists():
            User.objects.create_user(username=username, email=username, password=senha)

        user = authenticate(request, username=username, password=senha)

        if user is not None:
            refresh = RefreshToken.for_user(user)
            return Response(
                {
                    'success': True,
                    'token': str(refresh.access_token),
                    'usuario': {
                        'email': user.email or user.username,
                        'nome': user.username,
                    },
                },
                status=HTTP_200_OK,
            )

        return Response(
            {'success': False, 'message': 'Credenciais inválidas'},
            status=HTTP_401_UNAUTHORIZED,
        )


# View para logout
def logout_view(request):
    logout(request)
    messages.success(request, "Você saiu da sua conta com sucesso.")
    return redirect('index')


# View protegida para usuarios autenticados
class ProtectedView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        return Response({'message': 'Você está autenticado!'})


# API para pedidos com persistencia real no PostgreSQL
class PedidoAPIView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]

    def get(self, request):
        pod, node = _cluster_identity()
        pedidos = Pedido.objects.order_by('-criado_em')[:20]
        serializer = PedidoSerializer(pedidos, many=True)
        return Response(
            {
                "status": "success",
                "pod": pod,
                "node": node,
                "pedidos": serializer.data,
            },
            status=status.HTTP_200_OK,
        )

    def post(self, request):
        pod, _ = _cluster_identity()
        payload = request.data or {}

        usuario_raw = payload.get("usuario", "")
        if isinstance(usuario_raw, dict):
            cliente_email = (usuario_raw.get("email") or "").strip()
        else:
            cliente_email = str(usuario_raw or "").strip()

        carrinho = payload.get("carrinho") or []
        partes_itens = []
        total_calculado = Decimal("0.00")

        if isinstance(carrinho, list):
            for item in carrinho:
                if not isinstance(item, dict):
                    continue
                nome = str(item.get("nome") or "Item").strip()
                try:
                    qtd = int(item.get("quantidade", 1))
                except (TypeError, ValueError):
                    qtd = 1
                try:
                    preco = Decimal(str(item.get("preco", 0)))
                except (InvalidOperation, TypeError, ValueError):
                    preco = Decimal("0.00")
                partes_itens.append(f"{qtd}x {nome}")
                total_calculado += preco * qtd

        resumo_itens = ", ".join(partes_itens) if partes_itens else str(payload.get("resumo_itens", ""))
        if not resumo_itens:
            return Response(
                {"error": "Carrinho vazio. Adicione ao menos um item."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            total_informado = Decimal(str(payload.get("total", total_calculado)))
        except (InvalidOperation, TypeError, ValueError):
            total_informado = total_calculado

        valor_total = total_informado if total_informado > 0 else total_calculado

        novo_pedido = Pedido.objects.create(
            cliente_email=cliente_email or "visitante@restaurante.local",
            resumo_itens=resumo_itens,
            valor_total=valor_total,
            finalizado=True,
            atendido_por_pod=pod,
        )

        return Response(
            {
                "message": "Pedido registrado no PostgreSQL com sucesso!",
                "pod": pod,
                "pedido": PedidoSerializer(novo_pedido).data,
            },
            status=status.HTTP_201_CREATED,
        )
