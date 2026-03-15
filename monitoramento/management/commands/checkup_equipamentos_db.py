"""
Comando de check-up: verifica se equipamentos estão sendo salvos e lidos corretamente do banco
(especialmente o campo monitorar e modo_acesso).
Uso: python manage.py checkup_equipamentos_db
"""

from django.core.management.base import BaseCommand
from monitoramento.models import Equipamento
from monitoramento.views import (
    invalidar_cache,
    _carregar_equipamentos_orm,
    get_equipamentos_cache,
    get_equipamentos_para_monitoramento,
    _monitorar_ativo,
)


class Command(BaseCommand):
    help = 'Verifica se equipamentos estão sendo salvos e lidos corretamente (monitorar, modo_acesso)'

    def handle(self, *args, **options):
        self.stdout.write('=== Check-up: Salvar e ler do banco (monitorar, modo_acesso) ===\n')

        # 1) Pegar um equipamento existente ou criar um de teste
        eq = Equipamento.objects.first()
        if not eq:
            self.stdout.write(self.style.WARNING('Nenhum equipamento no banco. Criando um de teste...'))
            eq = Equipamento.objects.create(
                nome='Check-up Teste',
                ip='127.0.0.1',
                categoria='OUTROS',
                operacao='ATIVO',
                monitorar=True,
                modo_acesso='SSH',
            )
            criado_teste = True
        else:
            criado_teste = False

        eq_id = eq.id
        modo_acesso_original = eq.modo_acesso
        self.stdout.write(f'Equipamento usado: id={eq_id}, nome={eq.nome}, monitorar={eq.monitorar}, modo_acesso={eq.modo_acesso}')

        erros = []

        # 2) Salvar monitorar=False e ler do cache (SQLite)
        try:
            eq.monitorar = False
            eq.save(update_fields=['monitorar'])
            invalidar_cache()
            _carregar_equipamentos_orm()
            cache = get_equipamentos_cache()
            eq_cache = next((e for e in cache if e.get('id') == eq_id), None)
            if eq_cache is None:
                erros.append('Equipamento não encontrado no cache após salvar monitorar=False')
            else:
                ativo = _monitorar_ativo(eq_cache)
                if ativo:
                    erros.append(f'Leitura incorreta: esperado monitorar=False, cache retornou monitorar={eq_cache.get("monitorar")} (ativo={ativo})')
                else:
                    self.stdout.write(self.style.SUCCESS('  OK: monitorar=False salvo e lido corretamente'))
        except Exception as e:
            erros.append(f'Erro ao salvar/ler monitorar=False: {e}')

        # 3) Salvar monitorar=True e ler do cache
        try:
            eq.refresh_from_db()
            eq.monitorar = True
            eq.save(update_fields=['monitorar'])
            invalidar_cache()
            _carregar_equipamentos_orm()
            cache = get_equipamentos_cache()
            eq_cache = next((e for e in cache if e.get('id') == eq_id), None)
            if eq_cache is None:
                erros.append('Equipamento não encontrado no cache após salvar monitorar=True')
            else:
                ativo = _monitorar_ativo(eq_cache)
                if not ativo:
                    erros.append(f'Leitura incorreta: esperado monitorar=True, cache retornou monitorar={eq_cache.get("monitorar")} (ativo={ativo})')
                else:
                    self.stdout.write(self.style.SUCCESS('  OK: monitorar=True salvo e lido corretamente'))
        except Exception as e:
            erros.append(f'Erro ao salvar/ler monitorar=True: {e}')

        # 4) Verificar modo_acesso
        try:
            eq.refresh_from_db()
            valor_teste = 'WEB' if (eq.modo_acesso or '') != 'WEB' else 'WINBOX'
            eq.modo_acesso = valor_teste
            eq.save(update_fields=['modo_acesso'])
            invalidar_cache()
            _carregar_equipamentos_orm()
            cache = get_equipamentos_cache()
            eq_cache = next((e for e in cache if e.get('id') == eq_id), None)
            if eq_cache and eq_cache.get('modo_acesso') != valor_teste:
                erros.append(f'modo_acesso: esperado {valor_teste}, lido {eq_cache.get("modo_acesso")}')
            else:
                self.stdout.write(self.style.SUCCESS(f'  OK: modo_acesso={valor_teste} salvo e lido corretamente'))
        except Exception as e:
            erros.append(f'Erro ao salvar/ler modo_acesso: {e}')

        # 5) get_equipamentos_para_monitoramento deve incluir só monitorar=True
        try:
            eq.refresh_from_db()
            eq.monitorar = True
            eq.operacao = 'ATIVO'
            eq.save(update_fields=['monitorar', 'operacao'])
            invalidar_cache()
            _carregar_equipamentos_orm()
            para_mon = get_equipamentos_para_monitoramento()
            ids_mon = [e.get('id') for e in para_mon]
            if eq_id not in ids_mon and (eq.ip or '').strip():
                erros.append(f'Equipamento id={eq_id} com monitorar=True não apareceu em get_equipamentos_para_monitoramento')
            else:
                self.stdout.write(self.style.SUCCESS('  OK: get_equipamentos_para_monitoramento retorna equipamentos com monitorar=True'))
        except Exception as e:
            erros.append(f'Erro em get_equipamentos_para_monitoramento: {e}')

        if criado_teste:
            eq.delete()
            self.stdout.write('Equipamento de teste removido.')
        else:
            eq.refresh_from_db()
            eq.modo_acesso = modo_acesso_original
            eq.save(update_fields=['modo_acesso'])
            invalidar_cache()
            self.stdout.write(f'Equipamento id={eq_id} restaurado (modo_acesso={modo_acesso_original}).')

        # Resultado
        self.stdout.write('')
        if erros:
            for msg in erros:
                self.stdout.write(self.style.ERROR(f'  ERRO: {msg}'))
            self.stdout.write(self.style.ERROR('=== Check-up FALHOU ==='))
            return
        self.stdout.write(self.style.SUCCESS('=== Check-up OK: salvando e lendo do banco corretamente ==='))
