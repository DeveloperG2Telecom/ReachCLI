# Generated for versionamento do banco de equipamentos

from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('monitoramento', '0012_config_olt_credenciais_auto'),
    ]

    operations = [
        migrations.CreateModel(
            name='VersaoBanco',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('versao', models.PositiveBigIntegerField(default=1)),
                ('atualizado_em', models.DateTimeField(auto_now=True)),
            ],
            options={
                'verbose_name': 'Versão do Banco',
                'verbose_name_plural': 'Versões do Banco',
                'db_table': 'versao_banco',
            },
        ),
    ]
