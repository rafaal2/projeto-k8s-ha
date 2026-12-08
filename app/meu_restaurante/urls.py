from django.contrib import admin
from django.urls import include, path

from meu_restaurante import views
from meu_restaurante.views import LoginView, PedidoAPIView, login_view

urlpatterns = [
    path('admin/', admin.site.urls),
    path('', views.index, name='index'),
    path('pedido/', views.pedido, name='pedido'),
    path('cardapio/', views.cardapio_view, name='food-menu'),

    # Probes Kubernetes (Liveness e Readiness)
    path('livez/', views.livez, name='livez'),
    path('readyz/', views.readyz, name='readyz'),
    path('healthz/', views.readyz, name='healthz'),

    # API Endpoints
    path('api/pedido/', PedidoAPIView.as_view(), name='api-pedido'),
    path('api/login/', LoginView.as_view(), name='api-login'),

    # Autenticacao
    path('login/', login_view, name='login'),
    path('logout/', views.logout_view, name='logout'),
    path('accounts/', include('allauth.urls')),
]
