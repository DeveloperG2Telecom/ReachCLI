"""
Comando de backend: pinga equipamentos periodicamente e grava TODOS os pings no histórico.
Execute em processo separado (systemd, screen, etc.): python manage.py monitorar_pings [--intervalo 60]
"""

import logging
import time
from concurrent.futures import ThreadPoolExecutor

from django.core.management.base import BaseCommand

from monitoramento.models import Equipamento, MonitoramentoHistorico
from monitoramento.utils import ping_ip
from monitoramento.views import (
    get_equipamentos_para_monitoramento,
    aplicar_desconto_latencia,
    _criar_alerta_offline,
)

logger = logging.getLogger(__name__)


def _ping_one(eq):
    """Executa ping em um equipamento. Retorna (eq, sucesso, latencia_raw).
    Usa confirmar_offline=True para evitar marcar como Offline por falha passageira."""
    ip = (eq.get("ip") or "").strip()
    if not ip:
        return (eq, False, None)
    try:
        r = ping_ip(ip, num_pings=1, confirmar_offline=True)
        ok, lat, _, _ = r
        return (eq, ok, lat if ok else None)
    except Exception as e:
        logger.debug("[monitorar_pings] Exceção ao pingar %s: %s", ip, e)
        return (eq, False, None)


def _run_cycle():
    """Uma rodada: ping em todos, salva TODOS os resultados no banco."""
    equipamentos = get_equipamentos_para_monitoramento()
    if not equipamentos:
        logger.debug("[monitorar_pings] Nenhum equipamento para monitorar.")
        return

    with ThreadPoolExecutor(max_workers=20) as ex:
        results = list(ex.map(_ping_one, equipamentos))

    # Bulk create para eficiência
    equipamentos_map = {e.id: e for e in Equipamento.objects.filter(
        pk__in=[eq.get("id") for eq, _, _ in results if eq.get("id")]
    )}
    historico_objs = []
    for eq, ok, lat_raw in results:
        eq_id = eq.get("id")
        if eq_id is None or eq_id not in equipamentos_map:
            continue
        lat_exibir = aplicar_desconto_latencia(lat_raw) if lat_raw is not None else None
        status = "Online" if ok else "Offline"
        historico_objs.append(MonitoramentoHistorico(
            equipamento=equipamentos_map[eq_id],
            status=status,
            latencia=lat_exibir,
        ))
        if status == "Offline":
            try:
                _criar_alerta_offline(eq_id, eq.get("nome", ""), eq.get("ip", ""))
            except Exception:
                pass

    if historico_objs:
        try:
            MonitoramentoHistorico.objects.bulk_create(historico_objs)
            logger.info("[monitorar_pings] Rodada concluída: %d pings salvos no histórico", len(historico_objs))
        except Exception as e:
            logger.warning("[monitorar_pings] Erro ao salvar histórico: %s", e)


class Command(BaseCommand):
    help = "Pinga equipamentos em background e grava TODOS os pings no histórico (para gráficos)."

    def add_arguments(self, parser):
        parser.add_argument(
            "--intervalo",
            type=int,
            default=60,
            help="Intervalo em segundos entre cada rodada de pings (default: 60)",
        )

    def handle(self, *args, **options):
        intervalo = max(10, int(options["intervalo"]))
        self.stdout.write(
            self.style.SUCCESS(
                "[monitorar_pings] Iniciando. Intervalo: %ds. Todos os pings serao salvos no historico." % intervalo
            )
        )
        logger.info("[monitorar_pings] Iniciando loop intervalo=%ds", intervalo)
        while True:
            try:
                _run_cycle()
            except Exception as e:
                logger.exception("[monitorar_pings] Erro na rodada: %s", e)
                self.stdout.write(self.style.ERROR(f"[monitorar_pings] Erro: {e}"))
            time.sleep(intervalo)
