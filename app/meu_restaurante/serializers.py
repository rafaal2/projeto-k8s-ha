from rest_framework import serializers
from .models import Prato, Pedido, ItemPedido


class PratoSerializer(serializers.ModelSerializer):
    class Meta:
        model = Prato
        fields = '__all__'


class ItemPedidoSerializer(serializers.ModelSerializer):
    class Meta:
        model = ItemPedido
        fields = '__all__'


class PedidoSerializer(serializers.ModelSerializer):
    class Meta:
        model = Pedido
        fields = [
            'id',
            'criado_em',
            'atualizado_em',
            'finalizado',
            'cliente_email',
            'resumo_itens',
            'valor_total',
            'atendido_por_pod',
        ]
