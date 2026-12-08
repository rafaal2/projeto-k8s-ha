from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('meu_restaurante', '0001_initial'),
    ]

    operations = [
        migrations.AddField(
            model_name='pedido',
            name='atendido_por_pod',
            field=models.CharField(blank=True, default='', max_length=120),
        ),
        migrations.AddField(
            model_name='pedido',
            name='cliente_email',
            field=models.EmailField(blank=True, default='', max_length=254),
        ),
        migrations.AddField(
            model_name='pedido',
            name='resumo_itens',
            field=models.TextField(blank=True, default=''),
        ),
        migrations.AddField(
            model_name='pedido',
            name='valor_total',
            field=models.DecimalField(decimal_places=2, default=0, max_digits=10),
        ),
    ]
