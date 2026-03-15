"""
Views Django para o app monitoramento - SIMPLIFICADO
Acesso ao banco de dados MÍNIMO - apenas login e lista de equipamentos
"""

from django.shortcuts import render, redirect
from django.contrib.auth import authenticate, login, logout, get_user_model
from django.contrib.auth.decorators import login_required, user_passes_test
from django.contrib import messages
from django.http import JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.db import OperationalError
from django.db.models import Q
from django.utils import timezone
from datetime import timedelta, datetime
import json
import logging
import time
import threading

from rest_framework import viewsets, status
from rest_framework.decorators import action, api_view, permission_classes, authentication_classes
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated, AllowAny

from .models import Equipamento, Telemetria, MonitoramentoHistorico, MonitoramentoPingBuffer, TelemetriaBuffer, ConfiguracaoSistema, ConfiguracaoAlertas, Alerta, CriterioAlerta, ConfiguracaoConexao, ConfiguracaoOlt, DadosOlt, VersaoBanco, POP
from .serializers import EquipamentoSerializer, POPSerializer
from .context_processors import TEMA_DEFAULTS

User = get_user_model()

from services.snmp_collector import SNMPCollector
from services.http_tester import HTTPTester
from monitoramento.utils import ping_ip

logger = logging.getLogger(__name__)
_SYNC_LOCK = threading.Lock()
_CACHE_LOCK = threading.Lock()
_SYNC_MAX_RETRIES = 5
_SYNC_RETRY_DELAY = 0.5

# Cache da community SNMP padrão (evita N queries por rodada de telemetria)
_SNMP_COMMUNITY_CACHE = None
_SNMP_COMMUNITY_CACHE_AT = None
_SNMP_COMMUNITY_TTL = 60  # segundos

# ============================================================
# CACHE GLOBAL DE EQUIPAMENTOS - Evita acessos repetidos ao DB
# ============================================================
_EQUIPAMENTOS_CACHE = []
_CACHE_TIMESTAMP = None
_CACHE_CARREGADO_DO_SUPABASE = False

_EQUIPAMENTOS_VALUES = (
    'id', 'nome', 'ip', 'categoria', 'status_equipamento', 'monitorar', 'snmp', 'modo_acesso',
    'latitude', 'longitude', 'mac', 'marca', 'modelo', 'numero_serie', 'versao_software',
    'data_aquisicao', 'operacao', 'usuario_telnet', 'senha_telnet', 'senha_enable_telnet', 'pop'
)


def _safe_int_id(val, default=None):
    """Converte para int de forma segura. Retorna default em caso de erro."""
    if val is None:
        return default
    try:
        return int(val)
    except (ValueError, TypeError):
        return default


def _normalizar_bool(val, default=True):
    """Converte valor para bool. Aceita 0/1, 'true'/'false', etc."""
    if val is None:
        return default
    if isinstance(val, bool):
        return val
    if isinstance(val, str):
        return val.lower() in ('1', 'true', 't', 'sim', 'yes', 'on')
    return bool(val)


def _monitorar_ativo(eq):
    """Retorna True se o equipamento deve ser monitorado."""
    return _normalizar_bool(eq.get('monitorar'), default=True)


def _request_bool(request, key):
    """Converte request.data[key] para True ou False. Retorna None se a chave não foi enviada."""
    raw = request.data.get(key)
    if raw is None:
        return None
    return _normalizar_bool(raw, default=True)


def _snmp_ativo(eq):
    """Retorna True se o equipamento deve ter coleta SNMP (telemetria)."""
    return _normalizar_bool(eq.get('snmp'), default=True)


def _carregar_equipamentos_orm():
    """Carrega equipamentos do ORM (SQLite) para o cache global. Chamador deve segurar _CACHE_LOCK se concorrência for possível."""
    global _EQUIPAMENTOS_CACHE, _CACHE_TIMESTAMP
    rows = list(Equipamento.objects.values(*_EQUIPAMENTOS_VALUES))
    for eq in rows:
        eq['monitorar'] = _monitorar_ativo(eq)
        eq['snmp'] = _snmp_ativo(eq)
        eq['pop_id'] = eq.get('pop')
        eq.pop('pop', None)
    _EQUIPAMENTOS_CACHE = rows
    _CACHE_TIMESTAMP = datetime.now()
    return True


# Aliases Supabase -> chaves canônicas (marca, modelo, mac, numero_serie, versao_software)
_SUPABASE_ALIASES = (
    ('mac_address', 'mac'), ('macaddress', 'mac'),
    ('brand', 'marca'), ('fabricante', 'marca'), ('marca_equipamento', 'marca'),
    ('model', 'modelo'), ('modelo_equipamento', 'modelo'),
    ('ns', 'numero_serie'), ('serial_number', 'numero_serie'), ('serialnumber', 'numero_serie'), ('num_serie', 'numero_serie'),
    ('versao', 'versao_software'), ('firmware', 'versao_software'), ('version', 'versao_software'), ('firmware_version', 'versao_software'),
)


def _normalizar_row_supabase(eq):
    """Garante mac, marca, modelo, numero_serie, versao_software e campos extras em cada row."""
    def _has_val(v):
        if v is None:
            return False
        return v != '' if isinstance(v, str) else True

    for alias_key, canonical_key in _SUPABASE_ALIASES:
        val = eq.get(alias_key)
        if _has_val(val) and not _has_val(eq.get(canonical_key)):
            eq[canonical_key] = val
        if alias_key in eq and alias_key != canonical_key:
            eq.pop(alias_key, None)
    for k in ('mac', 'marca', 'modelo', 'numero_serie', 'versao_software'):
        eq.setdefault(k, None)
    if 'pop' in eq and 'pop_id' not in eq:
        eq['pop_id'] = eq.get('pop')
    eq.pop('pop', None)
    eq.setdefault('pop_id', None)
    eq.setdefault('status_equipamento', 'NORMAL')
    eq.setdefault('modo_acesso', None)
    eq['monitorar'] = _normalizar_bool(eq.get('monitorar'), default=True)
    eq['snmp'] = _normalizar_bool(eq.get('snmp'), default=True)


def _processar_equipamento_sync(eq_supabase):
    """Processa um equipamento na sincronização. Retorna (sucesso, criado) ou levanta exceção."""
    mon = _normalizar_bool(eq_supabase.get('monitorar'), default=True)
    snmp_val = _normalizar_bool(eq_supabase.get('snmp'), default=True)
    dados_django = {
        'categoria': eq_supabase.get('categoria'),
        'nome': eq_supabase.get('nome'),
        'ip': eq_supabase.get('ip'),
        'status_equipamento': eq_supabase.get('status_equipamento', 'NORMAL'),
        'monitorar': mon,
        'snmp': snmp_val,
        'modo_acesso': eq_supabase.get('modo_acesso'),
        'latitude': eq_supabase.get('latitude'),
        'longitude': eq_supabase.get('longitude'),
        'mac': eq_supabase.get('mac'),
        'marca': eq_supabase.get('marca'),
        'modelo': eq_supabase.get('modelo'),
        'numero_serie': eq_supabase.get('numero_serie'),
        'versao_software': eq_supabase.get('versao_software'),
        'operacao': eq_supabase.get('operacao', 'ATIVO'),
        'pop_id': eq_supabase.get('pop_id'),
    }
    data_aq = eq_supabase.get('data_aquisicao')
    if data_aq:
        dados_django['data_aquisicao'] = data_aq
    dados_django = {k: v for k, v in dados_django.items() if v is not None or k in ('ip', 'mac', 'modo_acesso', 'monitorar', 'snmp')}
    eq_id = eq_supabase.get('id')
    if not eq_id:
        return True, False
    dados_django['id'] = eq_id
    equipamento, created = Equipamento.objects.update_or_create(id=eq_id, defaults=dados_django)
    return True, created


def sincronizar_sqlite_com_supabase(equipamentos_supabase):
    """
    Sincroniza SQLite local com dados do Supabase (unidirecional: Supabase → SQLite)
    Cria ou atualiza registros no SQLite baseado nos dados do Supabase.
    Usa lock para evitar concorrência e retry em caso de "database is locked".
    """
    if not _SYNC_LOCK.acquire(blocking=False):
        logger.warning("[SINCRONIZACAO] Outra sincronização em andamento, pulando.")
        return False
    try:
        return _sincronizar_sqlite_com_supabase_impl(equipamentos_supabase)
    finally:
        _SYNC_LOCK.release()


def _sincronizar_sqlite_com_supabase_impl(equipamentos_supabase):
    """Implementação interna da sincronização com retry em database locked."""
    try:
        logger.info("[SINCRONIZACAO] Iniciando sincronização Supabase → SQLite...")
        sincronizados = 0
        criados = 0
        atualizados = 0

        for eq_supabase in equipamentos_supabase:
            eq_id = eq_supabase.get('id')
            for tentativa in range(_SYNC_MAX_RETRIES):
                try:
                    sucesso, created = _processar_equipamento_sync(eq_supabase)
                    if sucesso:
                        sincronizados += 1
                        if created:
                            criados += 1
                        else:
                            atualizados += 1
                    break
                except OperationalError as e:
                    err_msg = str(e).lower()
                    if 'locked' in err_msg or 'database is locked' in err_msg:
                        if tentativa < _SYNC_MAX_RETRIES - 1:
                            delay = _SYNC_RETRY_DELAY * (2 ** tentativa)
                            logger.debug("[SINCRONIZACAO] DB locked (equip %s), retry %d/%d em %.1fs", eq_id, tentativa + 1, _SYNC_MAX_RETRIES, delay)
                            time.sleep(delay)
                        else:
                            logger.warning("[SINCRONIZACAO] Erro ao processar equipamento ID %s após %d tentativas: %s", eq_id, _SYNC_MAX_RETRIES, e)
                            break
                    else:
                        raise
                except Exception as e:
                    logger.warning("[SINCRONIZACAO] Erro ao processar equipamento ID %s: %s", eq_id, e)
                    break

        ids_supabase = {eq.get('id') for eq in equipamentos_supabase if eq.get('id') is not None}
        if ids_supabase:
            for tentativa in range(_SYNC_MAX_RETRIES):
                try:
                    removidos = Equipamento.objects.exclude(id__in=ids_supabase).delete()
                    if removidos[0] > 0:
                        logger.info("[SINCRONIZACAO] Removidos do SQLite %d equipamentos órfãos", removidos[0])
                    break
                except OperationalError as e:
                    err_msg = str(e).lower()
                    if ('locked' in err_msg or 'database is locked' in err_msg) and tentativa < _SYNC_MAX_RETRIES - 1:
                        time.sleep(_SYNC_RETRY_DELAY * (2 ** tentativa))
                    else:
                        logger.warning("[SINCRONIZACAO] Erro ao remover órfãos: %s", e)
                        break

        logger.info("[SINCRONIZACAO] Concluída: %d processados (%d criados, %d atualizados)", sincronizados, criados, atualizados)
        return True

    except Exception as e:
        logger.exception("[SINCRONIZACAO] Erro geral: %s", e)
        return False


def carregar_equipamentos_supabase():
    """Carrega equipamentos do Supabase (banco principal).
    Usa SELECT * e normaliza nomes de colunas (mac, marca, modelo, numero_serie, versao_software).
    Sincroniza SQLite após carregar com sucesso.
    Retorna False se não conseguir conectar (permite fallback para SQLite).
    """
    global _EQUIPAMENTOS_CACHE, _CACHE_TIMESTAMP, _CACHE_CARREGADO_DO_SUPABASE
    
    logger.info("[SUPABASE] Tentando conectar ao banco principal...")
    
    try:
        from services.database import db
        
        if db is None or not hasattr(db, '_configurado') or not db._configurado:
            logger.info("[SUPABASE] DatabaseService não configurado. Usando SQLite local.")
            return False
        
        # Garantir colunas monitorar e modo_acesso no Supabase
        db.ensure_equipamentos_extra_columns()
        
        # SELECT * para obter todas as colunas (nomes podem variar no Supabase)
        equipamentos_supabase = db.read(
            "equipamentos",
            select_columns=None,
            order_by="nome ASC"
        )
        
        for eq in equipamentos_supabase:
            _normalizar_row_supabase(eq)

        if equipamentos_supabase:
            with _CACHE_LOCK:
                _EQUIPAMENTOS_CACHE = equipamentos_supabase
                _CACHE_TIMESTAMP = datetime.now()
                _CACHE_CARREGADO_DO_SUPABASE = True
            logger.info("[SUPABASE] OK! Carregados %d equipamentos do banco principal", len(_EQUIPAMENTOS_CACHE))

            # Sincronizar SQLite em background (não bloqueia a resposta da API)
            import threading
            def _sync_async():
                try:
                    sincronizar_sqlite_com_supabase(equipamentos_supabase)
                except Exception as e:
                    logger.warning("[SUPABASE] Sync SQLite em background falhou: %s", e)
            threading.Thread(target=_sync_async, daemon=True).start()

            return True
        else:
            logger.info("[SUPABASE] Nenhum equipamento encontrado no banco")
            return False
            
    except ConnectionError as e:
        logger.warning("[SUPABASE] Erro de conexão: %s. Usando SQLite local como fallback.", e)
        return False
    except Exception as e:
        logger.exception("[SUPABASE] ERRO ao carregar equipamentos: %s. Usando SQLite local como fallback.", e)
        return False


def get_equipamentos_cache():
    """
    Retorna equipamentos do cache. NUNCA bloqueia em rede.
    - SQLite primeiro (rápido) para resposta imediata.
    - Supabase NÃO é acionado aqui: apenas no login, CRUD em Equipamentos ou botão Recarregar.
    """
    global _EQUIPAMENTOS_CACHE, _CACHE_TIMESTAMP

    with _CACHE_LOCK:
        if not _EQUIPAMENTOS_CACHE:
            try:
                _carregar_equipamentos_orm()
                if _EQUIPAMENTOS_CACHE:
                    logger.info("[CACHE] SQLite: %d equipamentos (resposta imediata)", len(_EQUIPAMENTOS_CACHE))
            except Exception as e:
                logger.debug("[CACHE] SQLite vazio ou erro: %s", e)
        return _EQUIPAMENTOS_CACHE


def get_equipamentos_para_monitoramento():
    """
    Retorna apenas equipamentos com monitorar=True, operacao=ATIVO, status_equipamento=NORMAL e com IP preenchido.
    Usado na tela de monitoramento e ping (monitorar-lote).
    """
    todos = get_equipamentos_cache()
    return [
        eq for eq in todos
        if _monitorar_ativo(eq)
        and (eq.get('operacao') or 'ATIVO').strip().upper() == 'ATIVO'
        and (eq.get('status_equipamento') or 'NORMAL').strip().upper() == 'NORMAL'
        and (eq.get('ip') or '').strip()
    ]


def enriquecer_equipamentos_com_status_db(equipamentos):
    """
    Enriquece lista de equipamentos com status, latência e telemetria do banco.
    Garante que todos os clientes vejam os mesmos dados (fonte única: backend).
    """
    if not equipamentos:
        return equipamentos
    eq_ids = [eq.get('id') for eq in equipamentos if eq.get('id') is not None]
    if not eq_ids:
        return equipamentos

    from django.db.models import Max

    # Último histórico de ping por equipamento
    dados_hist = {}
    try:
        ultimos = MonitoramentoHistorico.objects.filter(
            equipamento_id__in=eq_ids
        ).values('equipamento_id').annotate(max_v=Max('verificado_em'))
        for r in ultimos:
            h = MonitoramentoHistorico.objects.filter(
                equipamento_id=r['equipamento_id'],
                verificado_em=r['max_v']
            ).values('status', 'latencia', 'verificado_em').first()
            if h:
                dados_hist[r['equipamento_id']] = h
    except Exception as e:
        logger.debug("[enriquecer_status] Erro histórico: %s", e)

    # Última telemetria por equipamento (SNMP)
    snmp_ids = [e.get('id') for e in equipamentos if _snmp_ativo(e) and e.get('id')]
    dados_tel = {}
    if snmp_ids:
        try:
            for eq_id in snmp_ids:
                t = Telemetria.objects.filter(equipamento_id=eq_id).order_by(
                    '-coletado_em'
                ).values('cpu', 'temperatura', 'memoria', 'uptime', 'status_snmp', 'coletado_em').first()
                if t:
                    dados_tel[eq_id] = t
        except Exception as e:
            logger.debug("[enriquecer_status] Erro telemetria: %s", e)

    # Mesclar nos equipamentos (cópia para não alterar cache)
    resultado = []
    for eq in equipamentos:
        eq_copy = dict(eq)
        eid = eq_copy.get('id')
        hist = dados_hist.get(eid) if eid else None
        if hist:
            eq_copy['status'] = hist.get('status') or 'Desconhecido'
            eq_copy['latencia'] = hist.get('latencia')
            v = hist.get('verificado_em')
            if v:
                try:
                    v_local = timezone.localtime(v) if hasattr(v, 'tzinfo') else v
                    eq_copy['ultima_verificacao'] = v_local.strftime('%d/%m/%Y %H:%M:%S') if hasattr(v_local, 'strftime') else str(v)
                except Exception:
                    eq_copy['ultima_verificacao'] = v.strftime('%H:%M:%S') if hasattr(v, 'strftime') else str(v)
            else:
                eq_copy['ultima_verificacao'] = None
        else:
            eq_copy['status'] = 'Desconhecido'
            eq_copy['latencia'] = None
            eq_copy['ultima_verificacao'] = None

        tel = dados_tel.get(eid) if eid else None
        if tel:
            eq_copy['cpu'] = tel.get('cpu')
            eq_copy['temperatura'] = tel.get('temperatura')
            eq_copy['memoria'] = tel.get('memoria')
            eq_copy['uptime'] = tel.get('uptime')
            eq_copy['status_snmp'] = tel.get('status_snmp')
            c = tel.get('coletado_em')
            if c:
                try:
                    c_local = timezone.localtime(c) if hasattr(c, 'tzinfo') else c
                    eq_copy['ultima_coleta_telemetria'] = c_local.strftime('%d/%m/%Y %H:%M:%S') if hasattr(c_local, 'strftime') else str(c)
                except Exception:
                    eq_copy['ultima_coleta_telemetria'] = str(c) if c else None
            else:
                eq_copy['ultima_coleta_telemetria'] = None
        else:
            eq_copy['cpu'] = eq_copy.get('cpu')
            eq_copy['temperatura'] = eq_copy.get('temperatura')
            eq_copy['memoria'] = eq_copy.get('memoria')
            eq_copy['uptime'] = eq_copy.get('uptime')
            eq_copy['status_snmp'] = eq_copy.get('status_snmp')

        resultado.append(eq_copy)
    return resultado


def get_equipamentos_para_telemetria():
    """
    Retorna apenas equipamentos com snmp=True (e monitorar=True, operacao=ATIVO, status=NORMAL, com IP).
    Usado na tela de telemetria e na coleta SNMP.
    IMPORTANTE: Se snmp=False, o equipamento NÃO será coletado.
    """
    todos = get_equipamentos_cache()
    return [
        eq for eq in todos
        if _monitorar_ativo(eq)
        and _snmp_ativo(eq)
        and (eq.get('operacao') or 'ATIVO').strip().upper() == 'ATIVO'
        and (eq.get('status_equipamento') or 'NORMAL').strip().upper() == 'NORMAL'
        and (eq.get('ip') or '').strip()
    ]


def invalidar_cache():
    """Invalida o cache de equipamentos e incrementa a versão do banco"""
    global _EQUIPAMENTOS_CACHE, _CACHE_TIMESTAMP, _CACHE_CARREGADO_DO_SUPABASE
    with _CACHE_LOCK:
        _EQUIPAMENTOS_CACHE = []
        _CACHE_TIMESTAMP = None
        _CACHE_CARREGADO_DO_SUPABASE = False
    _incrementar_versao_banco()


def _incrementar_versao_banco():
    """Incrementa a versão do banco (equipamentos alterados)."""
    try:
        obj, _ = VersaoBanco.objects.get_or_create(pk=1, defaults={'versao': 1})
        obj.versao += 1
        obj.save(update_fields=['versao', 'atualizado_em'])
    except Exception as e:
        logger.debug("[VERSÃO] Erro ao incrementar versão: %s", e)


def _obter_versao_banco():
    """Retorna a versão atual do banco de equipamentos."""
    try:
        obj = VersaoBanco.objects.filter(pk=1).first()
        return obj.versao if obj else 1
    except Exception:
        return 1


# ============================================================
# VIEWS DE PÁGINAS - Requer login (sessão Django)
# ============================================================

def login_view(request):
    """View para login - ÚNICO momento que acessa DB para autenticação"""
    if request.user.is_authenticated:
        return redirect('dashboard')
    
    if request.method == 'POST':
        username = request.POST.get('username')
        password = request.POST.get('password')
        
        user = authenticate(request, username=username, password=password)
        if user is not None:
            login(request, user)
            def _sync_supabase():
                invalidar_cache()
                carregar_equipamentos_supabase()
            import threading
            threading.Thread(target=_sync_supabase, daemon=True).start()
            return redirect('dashboard')
        else:
            messages.error(request, 'Usuário ou senha inválidos.')
    
    from django.template.exceptions import TemplateDoesNotExist
    from django.template import Template
    from django.template.context import RequestContext
    from django.http import HttpResponse
    for name in ('monitoramento/login.html', 'login.html'):
        try:
            return render(request, name)
        except TemplateDoesNotExist:
            continue
    _html = '''<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Login - ReachCLI</title><link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.0/dist/css/bootstrap.min.css" rel="stylesheet"></head><body class="d-flex align-items-center justify-content-center min-vh-100" style="background:linear-gradient(135deg,#eb8300,#d67600)"><div class="card p-4 shadow" style="max-width:400px"><h5 class="mb-3">Sistema de Monitoramento</h5>{% if messages %}{% for m in messages %}<div class="alert alert-{{ m.tags }}">{{ m }}</div>{% endfor %}{% endif %}<form method="post">{% csrf_token %}<div class="mb-3"><label class="form-label">Usuário</label><input type="text" name="username" class="form-control" required></div><div class="mb-3"><label class="form-label">Senha</label><input type="password" name="password" class="form-control" required></div><button type="submit" class="btn btn-primary w-100">Entrar</button></form></div></body></html>'''
    return HttpResponse(Template(_html).render(RequestContext(request)))


def logout_view(request):
    logout(request)
    return redirect('login')


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def shutdown_view(request):
    """
    Endpoint para desligar o servidor ReachCLI a partir da interface web.
    - Encerra o processo Django após retornar a resposta.
    - O Electron, ao fechar a janela principal, finaliza também os processos
      que ele mesmo iniciou (quando não está em modo --no-spawn).

    Observação: quando o backend/frontend são iniciados via scripts externos
    (launcher oculto), eles podem permanecer ativos até serem encerrados pelos
    próprios scripts ou pelo sistema operacional.
    """
    import os
    import threading
    import time

    def _shutdown():
        time.sleep(0.5)
        os._exit(0)

    threading.Thread(target=_shutdown, daemon=True).start()
    return JsonResponse({'status': 'ok', 'message': 'Servidor será encerrado.'})


def _spa_app(request):
    """Serve o React SPA para todas as rotas autenticadas."""
    return render(request, 'react_app.html')


@login_required
def dashboard(request):
    return _spa_app(request)


@login_required
def monitoramento(request):
    return _spa_app(request)


@login_required
def telemetria(request):
    return redirect('monitoramento')


@login_required
def http_https(request):
    return _spa_app(request)


@login_required
def dns(request):
    return _spa_app(request)


@login_required
def teste_snmp(request):
    return _spa_app(request)


@login_required
def relatorios(request):
    return _spa_app(request)


@login_required
def mapa(request):
    return _spa_app(request)


@login_required
def alertas(request):
    return _spa_app(request)


@login_required
def configuracoes(request):
    return _spa_app(request)


@login_required
def equipamentos(request):
    return _spa_app(request)


@login_required
def dados_equipamentos_monitoramento(request):
    """
    Endpoint alternativo para carregar equipamentos (sem /api/ no path).
    Evita bloqueio por ad blockers que costumam bloquear URLs com 'api'.
    Retorna os mesmos dados que GET /api/equipamentos/?para_monitoramento=1
    Inclui status, latência e telemetria do banco para exibição consistente em todos os clientes.
    """
    equipamentos = get_equipamentos_para_monitoramento()
    equipamentos = enriquecer_equipamentos_com_status_db(equipamentos or [])
    versao = _obter_versao_banco()
    return JsonResponse({'results': equipamentos or [], 'versao': versao})


@login_required
def dados_equipamentos_lista(request):
    """
    Endpoint alternativo para lista completa de equipamentos (sem /api/ no path).
    Evita bloqueio por ad blockers. Retorna os mesmos dados que GET /api/equipamentos/
    Inclui versao para versionamento do banco.
    """
    equipamentos = get_equipamentos_cache()
    versao = _obter_versao_banco()
    return JsonResponse({'results': equipamentos or [], 'versao': versao})


# ============================================================
# APIs DE EQUIPAMENTOS - Acessa DB apenas quando necessário
# ============================================================

class EquipamentoViewSet(viewsets.ModelViewSet):
    """ViewSet para CRUD de Equipamentos - USA SUPABASE"""
    serializer_class = EquipamentoSerializer
    permission_classes = [IsAuthenticated]
    
    def get_queryset(self):
        try:
            return Equipamento.objects.all()
        except Exception as e:
            logger.error(f"Erro ao acessar equipamentos: {e}")
            return Equipamento.objects.none()
    
    def list(self, request, *args, **kwargs):
        """
        LIST - Retorna equipamentos do cache.
        Se ?para_monitoramento=1: apenas monitorar=True, operacao=ATIVO e com IP (para tela de monitoramento).
        Sempre retorna só essa lista quando para_monitoramento=1, mesmo que vazia.
        Inclui versao para versionamento do banco.
        """
        if request.query_params.get('para_monitoramento'):
            equipamentos = get_equipamentos_para_monitoramento()
            equipamentos = enriquecer_equipamentos_com_status_db(equipamentos or [])
            return Response({'results': equipamentos or [], 'versao': _obter_versao_banco()})
        if request.query_params.get('para_telemetria'):
            equipamentos = get_equipamentos_para_telemetria()
            return Response({'results': equipamentos or [], 'versao': _obter_versao_banco()})
        equipamentos = get_equipamentos_cache()
        if equipamentos:
            pop_id_param = request.query_params.get('pop_id')
            if pop_id_param:
                try:
                    pid = int(pop_id_param)
                    equipamentos = [e for e in equipamentos if e.get('pop_id') == pid]
                except (ValueError, TypeError):
                    pass
            # Enriquecer com pop_nome
            pop_ids = {e.get('pop_id') for e in equipamentos if e.get('pop_id')}
            pop_map = {}
            if pop_ids:
                pop_map = dict(POP.objects.filter(id__in=pop_ids).values_list('id', 'nome'))
            for eq in equipamentos:
                eq['pop_nome'] = pop_map.get(eq.get('pop_id')) if eq.get('pop_id') else None
            return Response({'results': equipamentos, 'versao': _obter_versao_banco()})
        return super().list(request, *args, **kwargs)
    
    def create(self, request, *args, **kwargs):
        """
        CREATE - Cria novo equipamento
        Tenta salvar no Supabase primeiro, depois no SQLite como fallback
        """
        # Validar dados com serializer
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        dados_validos = serializer.validated_data
        
        # Preparar dados para Supabase (adicionar campos padrão se necessário)
        dados_supabase = dict(dados_validos)
        
        # Mapear campos Django -> Supabase
        # numero_serie no Django é 'ns' no Supabase
        if 'numero_serie' in dados_supabase:
            dados_supabase['ns'] = dados_supabase.pop('numero_serie')
        # pop (FK) -> pop_id
        pop_obj = dados_supabase.pop('pop', None)
        dados_supabase['pop_id'] = pop_obj.id if pop_obj else None

        # INATIVO não pode ter IP
        if dados_supabase.get('operacao') == 'INATIVO':
            dados_supabase['ip'] = None

        # Adicionar campos de timestamp se não existirem
        from datetime import datetime
        if 'created_at' not in dados_supabase:
            dados_supabase['created_at'] = datetime.now()
        if 'updated_at' not in dados_supabase:
            dados_supabase['updated_at'] = datetime.now()
        
        campos_remover = ['criado_em', 'atualizado_em']
        for campo in campos_remover:
            dados_supabase.pop(campo, None)
        # Garantir monitorar e snmp no Supabase (true/false) para persistir após reinício
        mon_criar = _request_bool(request, 'monitorar')
        if mon_criar is not None:
            dados_supabase['monitorar'] = mon_criar
        snmp_criar = _request_bool(request, 'snmp')
        if snmp_criar is not None:
            dados_supabase['snmp'] = snmp_criar
        
        # BRIDGE sem IP: enviar NULL ao Supabase (evita erro UNIQUE e NOT NULL)
        if dados_supabase.get('status_equipamento') == 'BRIDGE':
            ip_val = dados_supabase.get('ip')
            if ip_val is None or (isinstance(ip_val, str) and not (ip_val or '').strip()):
                dados_supabase['ip'] = None
        
        # Tentar salvar no Supabase primeiro
        equipamento_criado = None
        try:
            from services.database import db
            if db and hasattr(db, '_configurado') and db._configurado:
                db.ensure_equipamentos_extra_columns()
                logger.info("[EQUIPAMENTO] Tentando salvar no Supabase...")
                equipamento_criado = db.create("equipamentos", dados_supabase)
                if equipamento_criado:
                    logger.info("[EQUIPAMENTO] Salvo no Supabase com ID: %s", equipamento_criado.get('id'))
                    if 'ns' in equipamento_criado:
                        equipamento_criado['numero_serie'] = equipamento_criado.pop('ns')
                    invalidar_cache()
                    sucesso = carregar_equipamentos_supabase()
                    if sucesso:
                        sincronizar_sqlite_com_supabase([equipamento_criado])
                    mon_val = _request_bool(request, 'monitorar')
                    snmp_val = _request_bool(request, 'snmp')
                    cid = equipamento_criado.get('id')
                    if cid is not None:
                        upd = {}
                        if mon_val is not None:
                            upd['monitorar'] = mon_val
                        if snmp_val is not None:
                            upd['snmp'] = snmp_val
                        if upd:
                            Equipamento.objects.filter(pk=cid).update(**upd)
                            logger.info("[EQUIPAMENTO] monitorar=%s snmp=%s gravado no SQLite (novo ID: %s)", mon_val, snmp_val, cid)
                    return Response(equipamento_criado, status=201)
        except Exception as e:
            logger.exception("[EQUIPAMENTO] Erro ao salvar no Supabase: %s", e)
        
        # Fallback: salvar no SQLite local
        logger.info("[EQUIPAMENTO] Salvando no SQLite local (fallback)...")
        try:
            response = super().create(request, *args, **kwargs)
            invalidar_cache()
            _carregar_equipamentos_orm()
            logger.info("[EQUIPAMENTO] Salvo no SQLite local")
            return response
        except Exception as e:
            logger.exception("[EQUIPAMENTO] Erro ao salvar no SQLite: %s", e)
            return Response({
                'error': f'Erro ao salvar equipamento: {str(e)}',
                'detail': 'Não foi possível salvar nem no Supabase nem no SQLite local.'
            }, status=500)

    def update(self, request, *args, **kwargs):
        """
        UPDATE - Sempre alterar primeiro no banco principal (Supabase) e depois atualizar o SQLite.
        Se Supabase não estiver configurado, altera direto no SQLite.
        """
        equipamento_id = _safe_int_id(kwargs.get('pk'))
        if equipamento_id is None:
            return Response({'error': 'ID do equipamento inválido'}, status=400)

        instance = Equipamento.objects.filter(pk=equipamento_id).first()
        if not instance:
            cache_list = get_equipamentos_cache()
            eq_cache = next((e for e in cache_list if e.get('id') == equipamento_id), None)
            if eq_cache:
                _normalizar_row_supabase(eq_cache)
                sincronizar_sqlite_com_supabase([eq_cache])
                instance = Equipamento.objects.filter(pk=equipamento_id).first()
            if not instance:
                return Response({'error': 'Equipamento não encontrado'}, status=404)
        
        serializer = self.get_serializer(instance, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        dados_validos = dict(serializer.validated_data)

        # 1) Banco principal primeiro: atualizar Supabase (se configurado)
        dados_supabase = dict(dados_validos)
        if 'numero_serie' in dados_supabase:
            dados_supabase['ns'] = dados_supabase.pop('numero_serie')
        if 'pop' in dados_supabase:
            pop_obj = dados_supabase.pop('pop', None)
            dados_supabase['pop_id'] = pop_obj.id if pop_obj else None
        dados_supabase['updated_at'] = datetime.now()
        for campo in ('criado_em', 'atualizado_em'):
            dados_supabase.pop(campo, None)

        # INATIVO não pode ter IP
        op_final = dados_validos.get('operacao')
        if op_final is None and instance:
            op_final = getattr(instance, 'operacao', 'ATIVO')
        if op_final == 'INATIVO':
            dados_supabase['ip'] = None

        # BRIDGE sem IP: enviar NULL ao Supabase (evita erro UNIQUE e NOT NULL)
        status_eq = dados_supabase.get('status_equipamento') or getattr(instance, 'status_equipamento', 'NORMAL')
        if status_eq == 'BRIDGE':
            ip_val = dados_supabase.get('ip') if 'ip' in dados_supabase else getattr(instance, 'ip', None)
            if ip_val is None or (isinstance(ip_val, str) and not (ip_val or '').strip()):
                dados_supabase['ip'] = None
        
        # Valor de monitorar e snmp (true/false) — ler do request para não perder ao desmarcar
        mon_val = _request_bool(request, 'monitorar')
        if mon_val is None and 'monitorar' in request.data:
            raw = request.data.get('monitorar')
            mon_val = bool(raw) if raw not in (False, 0, '0', 'false', 'n', 'no') else False
        snmp_val = _request_bool(request, 'snmp')
        if snmp_val is None and 'snmp' in request.data:
            raw = request.data.get('snmp')
            snmp_val = bool(raw) if raw not in (False, 0, '0', 'false', 'n', 'no') else False

        # 1) BANCO PRINCIPAL (Supabase): toda alteração deve ser salva aqui primeiro
        supabase_atualizado = False
        try:
            from services.database import db
            if db and hasattr(db, '_configurado') and db._configurado:
                db.ensure_equipamentos_extra_columns()
                where_id = {"id": equipamento_id}
                payload_supabase = dict(dados_supabase)
                if mon_val is not None:
                    payload_supabase['monitorar'] = mon_val
                if snmp_val is not None:
                    payload_supabase['snmp'] = snmp_val
                if 'modo_acesso' in dados_validos:
                    payload_supabase['modo_acesso'] = dados_validos['modo_acesso']
                if payload_supabase:
                    rows_affected = db.update("equipamentos", where_id, payload_supabase)
                    if rows_affected > 0:
                        logger.info("[EQUIPAMENTO] Atualizado no SUPABASE ID: %s, monitorar=%s snmp=%s", equipamento_id, mon_val, snmp_val)
                        supabase_atualizado = True
                    else:
                        logger.warning("[EQUIPAMENTO] Supabase update retornou 0 linhas (ID: %s)", equipamento_id)
                # UPDATE dedicado para monitorar e snmp (garante false ao desmarcar)
                payload_bool = {"updated_at": datetime.now()}
                if mon_val is not None:
                    payload_bool["monitorar"] = mon_val
                if snmp_val is not None:
                    payload_bool["snmp"] = snmp_val
                if len(payload_bool) > 1:
                    db.update("equipamentos", where_id, payload_bool)
                    logger.info("[EQUIPAMENTO] monitorar=%s snmp=%s gravado no SUPABASE (ID: %s)", mon_val, snmp_val, equipamento_id)
            else:
                logger.info("[EQUIPAMENTO] Supabase não configurado; salvando apenas no SQLite.")
        except Exception as e:
            logger.exception("[EQUIPAMENTO] Erro ao atualizar no Supabase (banco principal): %s", e)
        
        # 2) Atualizar o SQLite: com dados do principal + dados da requisição (ex.: monitorar)
        if supabase_atualizado:
            from services.database import db
            equipamento_principal = db.read_one("equipamentos", {"id": equipamento_id})
            if equipamento_principal:
                if 'ns' in equipamento_principal:
                    equipamento_principal['numero_serie'] = equipamento_principal.pop('ns')
                # Mesclar todos os dados da requisição (incl. monitorar, que pode não existir no Supabase)
                for k, v in dados_validos.items():
                    equipamento_principal[k] = v
                sincronizar_sqlite_com_supabase([equipamento_principal])
                logger.info("[EQUIPAMENTO] SQLite atualizado a partir do banco principal (ID: %s)", equipamento_id)
        else:
            for attr, value in dados_validos.items():
                setattr(instance, attr, value)
            instance.save()
            logger.info("[EQUIPAMENTO] Atualizado no SQLite (ID: %s)", equipamento_id)

        # 3) MONITORAR e SNMP: gravação direta no SQLite (true/false)
        monitorar_val = _request_bool(request, 'monitorar')
        snmp_val_sqlite = _request_bool(request, 'snmp')
        if snmp_val_sqlite is None and 'snmp' in request.data:
            raw = request.data.get('snmp')
            snmp_val_sqlite = bool(raw) if raw not in (False, 0, '0', 'false', 'n', 'no') else False
        upd_sqlite = {}
        if monitorar_val is not None:
            upd_sqlite['monitorar'] = monitorar_val
        if snmp_val_sqlite is not None:
            upd_sqlite['snmp'] = snmp_val_sqlite
        if upd_sqlite:
            Equipamento.objects.filter(pk=equipamento_id).update(**upd_sqlite)
            logger.info("[EQUIPAMENTO] monitorar=%s snmp=%s gravado no SQLite (ID: %s)", monitorar_val, snmp_val_sqlite, equipamento_id)
        
        invalidar_cache()
        # Recarregar cache do Supabase (fonte da verdade); SQLite já foi atualizado acima
        try:
            from services.database import db
            if db and getattr(db, '_configurado', False):
                carregar_equipamentos_supabase()
            else:
                _carregar_equipamentos_orm()
        except Exception as e:
            logger.warning("[CACHE] Erro ao recarregar após update: %s", e)
            _carregar_equipamentos_orm()
        
        instance.refresh_from_db()
        resp_serializer = self.get_serializer(instance)
        return Response(resp_serializer.data, status=200)

    def destroy(self, request, *args, **kwargs):
        """
        DELETE - Remove equipamento
        Tenta remover do Supabase primeiro, depois do SQLite como fallback
        """
        equipamento_id = _safe_int_id(kwargs.get('pk'))
        if equipamento_id is None:
            return Response({'error': 'ID do equipamento inválido'}, status=400)

        try:
            from services.database import db
            if db and hasattr(db, '_configurado') and db._configurado:
                logger.info("[EQUIPAMENTO] Tentando remover do Supabase (ID: %s)...", equipamento_id)
                where_id = {"id": equipamento_id}
                rows_deleted = db.delete("equipamentos", where_id)
                if rows_deleted > 0:
                    logger.info("[EQUIPAMENTO] Removido do Supabase")
                    Equipamento.objects.filter(pk=equipamento_id).delete()
                    invalidar_cache()
                    carregar_equipamentos_supabase()
                    return Response({'message': 'Equipamento removido com sucesso'}, status=200)
        except Exception as e:
            logger.exception("[EQUIPAMENTO] Erro ao remover do Supabase: %s", e)
        
        # Fallback: remover do SQLite local (quando Supabase não configurado)
        logger.info("[EQUIPAMENTO] Removendo do SQLite local (fallback)...")
        try:
            response = super().destroy(request, *args, **kwargs)
            invalidar_cache()
            _carregar_equipamentos_orm()
            logger.info("[EQUIPAMENTO] Removido do SQLite local")
            return response
        except Exception as e:
            logger.exception("[EQUIPAMENTO] Erro ao remover do SQLite: %s", e)
            return Response({
                'error': f'Erro ao remover equipamento: {str(e)}',
                'detail': 'Não foi possível remover nem do Supabase nem do SQLite local.'
            }, status=500)


# ============================================================
# API CRUD POP
# ============================================================

class POPViewSet(viewsets.ModelViewSet):
    """ViewSet para CRUD de POPs - SQLite/Django ORM"""
    serializer_class = POPSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        from django.db.models import Count
        return POP.objects.annotate(_equipamentos_count=Count('equipamentos')).order_by('nome')

    def list(self, request, *args, **kwargs):
        qs = self.get_queryset()
        serializer = POPSerializer(qs, many=True)
        return Response(serializer.data)

    @action(detail=True, methods=['post'], url_path='adicionar-equipamentos')
    def adicionar_equipamentos(self, request, pk=None):
        """Define quais equipamentos pertencem a este POP. Body: { equipamento_ids: [1, 2, 3] }
        Equipamentos na lista ficam no POP; os que estavam no POP e não estão na lista são removidos."""
        pop = self.get_object()
        ids = request.data.get('equipamento_ids', [])
        if not isinstance(ids, (list, tuple)):
            return Response({'error': 'equipamento_ids deve ser uma lista'}, status=400)
        ids_validos = []
        for x in ids[:200]:
            vid = _safe_int_id(x)
            if vid is not None and vid not in ids_validos:
                ids_validos.append(vid)
        ids_set = set(ids_validos)
        old_ids = set(Equipamento.objects.filter(pop_id=pop.id).values_list('id', flat=True))
        ids_remover = old_ids - ids_set
        ids_adicionar = ids_set
        Equipamento.objects.filter(pop_id=pop.id).exclude(id__in=ids_validos).update(pop_id=None)
        if ids_validos:
            Equipamento.objects.filter(id__in=ids_validos).update(pop_id=pop.id)
        try:
            from services.database import db
            if db and hasattr(db, '_configurado') and db._configurado:
                for eid in ids_remover:
                    try:
                        db.update('equipamentos', {'id': eid}, {'pop_id': None})
                    except Exception as e:
                        logger.warning("[POP] Erro ao remover equipamento %s do Supabase: %s", eid, e)
                for eid in ids_adicionar:
                    try:
                        db.update('equipamentos', {'id': eid}, {'pop_id': pop.id})
                    except Exception as e:
                        logger.warning("[POP] Erro ao adicionar equipamento %s no Supabase: %s", eid, e)
        except Exception:
            pass
        invalidar_cache()
        return Response({'atribuidos': len(ids_validos), 'pop_id': pop.id})


# ============================================================
# HELPER: criar alerta quando equipamento fica offline
# ============================================================

def _criar_alerta_offline(equipamento_id, equipamento_nome, equipamento_ip):
    """
    Cria registro de Alerta para equipamento offline.
    Regra: só dispara quando houver transição de ONLINE → OFFLINE.
    Se o último alerta de status já for "offline", não cria novo alerta
    nem envia nova notificação (evita spam enquanto o equipamento permanece offline).
    """
    if not equipamento_id:
        return
    try:
        # Offline sempre resolve alertas de telemetria pendentes desse equipamento
        _marcar_alertas_telemetria_por_offline(equipamento_id)
        # Garantir que existe critério "offline" (cria padrão se não houver nenhum critério)
        if not CriterioAlerta.objects.exists():
            _criterios_defaults()
        criterio = CriterioAlerta.objects.filter(tipo_metrica='offline', ativo=True).first()
        if not criterio:
            return

        # Só criar alerta OFFLINE (e enviar Telegram) se não existir já um alerta offline ATIVO (vermelho).
        # Equipamento que já estava offline: último alerta é offline com severidade vermelho → não criar nem notificar.
        ultimo_status = Alerta.objects.filter(
            equipamento_id=equipamento_id,
            tipo_metrica__in=['offline', 'online'],
        ).order_by('-criado_em', '-id').first()
        if ultimo_status and ultimo_status.tipo_metrica == 'offline' and ultimo_status.severidade == 'vermelho':
            # Já existe alerta offline ativo para este equipamento: não criar novo nem reenviar Telegram
            return

        equip = Equipamento.objects.filter(pk=equipamento_id).first()
        if not equip:
            return
        mensagem = f"🔴 EQUIPAMENTO OFFLINE – {equipamento_nome or 'N/A'} ({equipamento_ip or 'sem IP'})"
        Alerta.objects.create(
            equipamento=equip,
            tipo_metrica='offline',
            severidade='vermelho',
            mensagem=mensagem,
            valor_atual=None,
        )
        logger.info("[ALERTA] Criado alerta offline para %s (id=%s)", equipamento_nome or equipamento_ip, equipamento_id)
        try:
            from .telegram_notify import send_telegram_message
            msg_telegram = "🔴 EQUIPAMENTO OFFLINE\n\n• {}\n• {}".format(
                equipamento_nome or 'N/A',
                equipamento_ip or 'sem IP'
            )
            send_telegram_message(msg_telegram)
        except Exception:
            pass
    except Exception as e:
        logger.warning("[ALERTA] Erro ao criar alerta offline: %s", e)


def _marcar_offline_resolvido(equipamento_id):
    """Marca todos os alertas de offline (vermelho) do equipamento como info (resolvidos). Chamado quando equipamento está online."""
    if not equipamento_id:
        return
    try:
        Alerta.objects.filter(
            equipamento_id=equipamento_id,
            tipo_metrica='offline',
            severidade='vermelho',
        ).update(severidade='info')
    except Exception as e:
        logger.warning("[ALERTA] Erro ao marcar offline resolvido: %s", e)


def _criar_alerta_online(equipamento_id, equipamento_nome, equipamento_ip):
    """Cria alerta quando equipamento volta a ficar online após estar offline. Também notifica Telegram."""
    if not equipamento_id:
        return
    try:
        # Sempre marcar alertas de offline deste equipamento como resolvidos (para sumirem da tela de alertas)
        _marcar_offline_resolvido(equipamento_id)

        # Só criar mensagem "online" e notificar Telegram se o último alerta de status foi offline (evita spam)
        ultimo = Alerta.objects.filter(
            equipamento_id=equipamento_id,
            tipo_metrica__in=['offline', 'online'],
        ).order_by('-criado_em').first()
        if not ultimo or ultimo.tipo_metrica != 'offline':
            return
        equip = Equipamento.objects.filter(pk=equipamento_id).first()
        if not equip:
            return
        mensagem = f"🟢 EQUIPAMENTO ONLINE – {equipamento_nome or 'N/A'} ({equipamento_ip or 'sem IP'})"
        Alerta.objects.create(
            equipamento=equip,
            tipo_metrica='online',
            severidade='info',
            mensagem=mensagem,
            valor_atual=None,
        )
        logger.info("[ALERTA] Criado alerta online para %s (id=%s)", equipamento_nome or equipamento_ip, equipamento_id)
        try:
            from .telegram_notify import send_telegram_message
            msg_telegram = "🟢 EQUIPAMENTO ONLINE\n\n• {}\n• {}".format(
                equipamento_nome or 'N/A',
                equipamento_ip or 'sem IP'
            )
            send_telegram_message(msg_telegram)
        except Exception:
            pass
    except Exception as e:
        logger.warning("[ALERTA] Erro ao criar alerta online: %s", e)


def _criar_alerta_telemetria(equipamento_id, equipamento_nome, equipamento_ip, tipo_metrica, mensagem, valor_atual=None, severidade='laranja'):
    """
    Cria ou atualiza registro de Alerta para telemetria (falha SNMP ou métrica acima do limite).
    Regras:
    - Para cpu/temperatura/memoria: sempre manter UM alerta atual por métrica+equipamento,
      atualizando valor_atual/mensagem/severidade a cada coleta.
    - Para snmp_falha: evitar spam, permitindo apenas um alerta recente (janela de tempo).
    """
    if not equipamento_id:
        return
    try:
        # Falha SNMP: NUNCA criar se o equipamento está offline (faz ping para confirmar)
        if tipo_metrica == 'snmp_falha':
            # Verificar se já existe alerta offline recente
            desde_offline = datetime.now() - timedelta(minutes=15)
            if Alerta.objects.filter(
                equipamento_id=equipamento_id,
                tipo_metrica='offline',
                severidade='vermelho',
                criado_em__gte=desde_offline,
            ).exists():
                return  # Equipamento offline → não emitir alerta de falha SNMP
            
            # Ping rápido para confirmar se está realmente online antes de criar alerta SNMP
            equip = Equipamento.objects.filter(pk=equipamento_id).first()
            if equip and equip.ip:
                try:
                    sucesso, _, _, _ = ping_ip(equip.ip, num_pings=1, confirmar_offline=False)
                    if not sucesso:
                        return  # Equipamento offline → não criar alerta de falha SNMP
                except Exception:
                    return  # Erro no ping → não criar alerta de falha SNMP
            
            severidade = 'laranja'  # Falha SNMP é sempre Atenção, nunca Crítico

        # Para métricas de telemetria (cpu/temperatura/memoria), garantir que existe critério
        if tipo_metrica != 'snmp_falha':
            if not CriterioAlerta.objects.exists():
                _criterios_defaults()
            criterio = CriterioAlerta.objects.filter(tipo_metrica=tipo_metrica, ativo=True).first()
            if not criterio:
                return

        # Para snmp_falha ainda mantemos uma janela de deduplicação para evitar spam
        if tipo_metrica == 'snmp_falha':
            desde = datetime.now() - timedelta(minutes=5)
            if Alerta.objects.filter(
                equipamento_id=equipamento_id,
                tipo_metrica=tipo_metrica,
                criado_em__gte=desde,
            ).exists():
                return

        equip = Equipamento.objects.filter(pk=equipamento_id).first()
        if not equip:
            return

        # Controle de envio Telegram: apenas no início do alarme, na piora (atenção→crítico) ou na resolução.
        enviar_telegram = False

        # Para métricas cpu/temperatura/memoria: atualizar alerta existente (se ativo) em vez de criar vários.
        # Só criar novo problema quando não há alerta ativo (transição OK->Problema). Evita duplicar.
        if tipo_metrica in ('cpu', 'temperatura', 'memoria'):
            alerta = Alerta.objects.filter(
                equipamento_id=equipamento_id,
                tipo_metrica=tipo_metrica,
                severidade__in=['laranja', 'vermelho'],
            ).order_by('-criado_em').first()
            if alerta:
                old_severidade = alerta.severidade
                alerta.severidade = severidade
                alerta.mensagem = mensagem
                alerta.valor_atual = valor_atual
                alerta.atualizado_em = timezone.now()
                alerta.save(update_fields=['severidade', 'mensagem', 'valor_atual', 'atualizado_em'])
                enviar_telegram = (old_severidade != severidade and severidade == 'vermelho')
                logger.info(
                    "[ALERTA] Atualizado alerta telemetria %s para %s (id=%s, valor_atual=%s)",
                    tipo_metrica, equipamento_nome, equipamento_id, valor_atual,
                )
            else:
                Alerta.objects.create(
                    equipamento=equip,
                    tipo_metrica=tipo_metrica,
                    severidade=severidade,
                    mensagem=mensagem,
                    valor_atual=valor_atual,
                )
                enviar_telegram = True
                logger.info(
                    "[ALERTA] Criado alerta telemetria %s para %s (id=%s, valor_atual=%s)",
                    tipo_metrica, equipamento_nome, equipamento_id, valor_atual,
                )
        else:
            # snmp_falha: só avisar no Telegram se ainda não existe alerta ativo (evita repetir a cada coleta)
            ja_tem_ativo = Alerta.objects.filter(
                equipamento_id=equipamento_id,
                tipo_metrica='snmp_falha',
                severidade__in=['laranja', 'vermelho'],
            ).exists()
            Alerta.objects.create(
                equipamento=equip,
                tipo_metrica=tipo_metrica,
                severidade=severidade,
                mensagem=mensagem,
                valor_atual=valor_atual,
            )
            enviar_telegram = not ja_tem_ativo
            logger.info("[ALERTA] Criado alerta telemetria %s para %s (id=%s)", tipo_metrica, equipamento_nome, equipamento_id)

        try:
            if enviar_telegram:
                from .telegram_notify import send_telegram_message
                if tipo_metrica == 'cpu':
                    linha_metrica = "CPU = {}%".format(int(valor_atual) if valor_atual is not None else '?')
                elif tipo_metrica == 'temperatura':
                    linha_metrica = "Temperatura = {} °C".format(int(valor_atual) if valor_atual is not None else '?')
                elif tipo_metrica == 'memoria':
                    linha_metrica = "Memória = {}%".format(int(valor_atual) if valor_atual is not None else '?')
                else:
                    linha_metrica = "Falha SNMP"
                msg_telegram = "⚠️ ALERTA TELEMETRIA\n\n• {}\n• {}".format(
                    equipamento_nome or 'N/A',
                    linha_metrica
                )
                send_telegram_message(msg_telegram)
        except Exception:
            pass
    except Exception as e:
        logger.warning("[ALERTA] Erro ao criar alerta telemetria: %s", e)


def _marcar_alerta_telemetria_resolvido(equipamento_id, tipo_metrica):
    """
    Marca alertas de telemetria (CPU, temperatura, memória) como resolvidos
    quando o valor volta a ficar abaixo dos limites.
    Só executa se existir no banco pelo menos um alerta ativo (laranja/vermelho)
    para esse equipamento e métrica – assim evitamos "Resolvido" falso quando
    nunca houve problema. Não duplica resolvido: não cria se já existe resolvido
    recente para esta métrica (evita spam em oscilações).
    """
    if not equipamento_id or not tipo_metrica:
        return
    try:
        qs_ativo = Alerta.objects.filter(
            equipamento_id=equipamento_id,
            tipo_metrica=tipo_metrica,
            severidade__in=['laranja', 'vermelho'],
        )
        if not qs_ativo.exists():
            return

        tipo_label = {'cpu': 'CPU', 'temperatura': 'Temperatura', 'memoria': 'Memória'}.get(tipo_metrica, tipo_metrica)
        desde = datetime.now() - timedelta(minutes=5)
        if Alerta.objects.filter(
            equipamento_id=equipamento_id,
            tipo_metrica='resolvido',
            mensagem__icontains=tipo_label,
            criado_em__gte=desde,
        ).exists():
            return

        qs_ativo.update(severidade='info')

        equip = Equipamento.objects.filter(pk=equipamento_id).values('nome', 'ip').first()
        nome = (equip or {}).get('nome') or 'N/A'
        ip = (equip or {}).get('ip') or ''
        mensagem = f"Alerta de {tipo_label} resolvido – {nome}" + (f" ({ip})" if ip else "")

        Alerta.objects.create(
            equipamento_id=equipamento_id,
            tipo_metrica='resolvido',
            severidade='info',
            mensagem=mensagem,
        )
        logger.info("[ALERTA] Criado alerta resolvido para %s (id=%s, métrica=%s)", nome, equipamento_id, tipo_metrica)
        try:
            from .telegram_notify import send_telegram_message
            msg_telegram = "✅ ALERTA RESOLVIDO\n\n• {}\n• {}".format(
                nome, f"Alerta de {tipo_label} normalizado" + (f" ({ip})" if ip else "")
            )
            send_telegram_message(msg_telegram)
        except Exception:
            pass
    except Exception as e:
        logger.warning("[ALERTA] Erro ao marcar telemetria resolvida (%s): %s", tipo_metrica, e)


def _marcar_alertas_telemetria_por_offline(equipamento_id):
    """
    Quando o equipamento fica offline, remove alertas de telemetria ativos
    (CPU, temperatura, memória, falha SNMP) para evitar inconsistência na tela.
    Não cria alerta de "resolvido", apenas marca como info.
    """
    if not equipamento_id:
        return
    try:
        Alerta.objects.filter(
            equipamento_id=equipamento_id,
            tipo_metrica__in=['snmp_falha', 'cpu', 'temperatura', 'memoria'],
            severidade__in=['laranja', 'vermelho'],
        ).update(severidade='info')
    except Exception as e:
        logger.warning("[ALERTA] Erro ao limpar telemetria por offline (equip=%s): %s", equipamento_id, e)


def _criar_alerta_olt(equipamento_id, equipamento_nome, equipamento_ip, tipo_metrica, mensagem, severidade='vermelho', enviar_telegram=True):
    """Cria alerta OLT (pon_offline, olt_temperatura, olt_tx_power) e envia Telegram."""
    if not equipamento_id:
        return
    try:
        equip = Equipamento.objects.filter(pk=equipamento_id).first()
        if not equip:
            return
        # Deduplicação: não criar se já existe alerta do mesmo tipo nos últimos 10 min
        desde = datetime.now() - timedelta(minutes=10)
        if Alerta.objects.filter(
            equipamento_id=equipamento_id,
            tipo_metrica=tipo_metrica,
            criado_em__gte=desde,
        ).exists():
            return
        Alerta.objects.create(
            equipamento=equip,
            tipo_metrica=tipo_metrica,
            severidade=severidade,
            mensagem=mensagem,
        )
        logger.info("[ALERTA OLT] %s para %s: %s", tipo_metrica, equipamento_nome, mensagem)
        if enviar_telegram:
            try:
                from .telegram_notify import send_telegram_message
                msg_telegram = "🔴 ALERTA OLT\n\n• {} ({})\n• {}".format(
                    equipamento_nome or 'N/A',
                    equipamento_ip or '',
                    mensagem
                )
                send_telegram_message(msg_telegram)
            except Exception:
                pass
    except Exception as e:
        logger.warning("[ALERTA OLT] Erro ao criar alerta: %s", e)


def _obter_criterio_olt(tipo_metrica):
    """Busca critério OLT em CriterioAlerta. Fallback para None."""
    c = CriterioAlerta.objects.filter(tipo_metrica=tipo_metrica).first()
    return c


def _verificar_alertas_olt(equipamento_id, equipamento_nome, equipamento_ip, novo_dados, anterior_dados, cfg_olt):
    """
    Compara novo DadosOlt com anterior. Cria alertas para:
    - PON Up -> Down
    - Temperatura acima do limite
    - TX power abaixo do limite
    Usa limites de CriterioAlerta (tela de critérios); fallback para ConfiguracaoOlt.
    """
    if not novo_dados or not novo_dados.get('transceiver_por_porta'):
        return
    crit_temp = _obter_criterio_olt('olt_temperatura_pon')
    crit_pon = _obter_criterio_olt('olt_pon_offline')
    crit_tx = _obter_criterio_olt('olt_tx_power')
    limite_temp_lar = (
        crit_temp.limite_laranja if crit_temp and crit_temp.ativo and crit_temp.limite_laranja is not None
        else (cfg_olt.limite_temp_pon_alerta if cfg_olt and cfg_olt.limite_temp_pon_alerta is not None else 60)
    )
    limite_temp_ver = crit_temp.limite_vermelho if crit_temp and crit_temp.limite_vermelho is not None else limite_temp_lar + 20
    limite_dbm_lar = (
        crit_tx.limite_laranja if crit_tx and crit_tx.ativo and crit_tx.limite_laranja is not None
        else (cfg_olt.limite_dbm_alerta if cfg_olt and cfg_olt.limite_dbm_alerta is not None else -27)
    )
    limite_dbm_ver = crit_tx.limite_vermelho if crit_tx and crit_tx.limite_vermelho is not None else limite_dbm_lar - 3
    alerta_pon_offline_ativo = crit_pon and crit_pon.ativo
    if not alerta_pon_offline_ativo and not crit_pon:
        alerta_pon_offline_ativo = True
    anterior_portas = {}
    if anterior_dados and anterior_dados.get('transceiver_por_porta'):
        for p in anterior_dados['transceiver_por_porta']:
            pon = p.get('pon')
            if pon:
                anterior_portas[pon] = p

    alertas_criados = set()
    for item in novo_dados['transceiver_por_porta']:
        pon = item.get('pon') or ''
        if not pon:
            continue
        ant = anterior_portas.get(pon) or {}
        estado_atual = (item.get('interface_state') or '').strip()
        estado_anterior = (ant.get('interface_state') or '').strip()

        # PON ficou offline (Up -> Down)
        if alerta_pon_offline_ativo and estado_anterior.upper() == 'UP' and estado_atual.upper() == 'DOWN':
            chave = f'pon_offline_{equipamento_id}_{pon}'
            if chave not in alertas_criados:
                _criar_alerta_olt(
                    equipamento_id,
                    equipamento_nome,
                    equipamento_ip,
                    'olt_pon_offline',
                    f'Porta PON {pon} ficou offline em {equipamento_nome}',
                    enviar_telegram=True,
                )
                alertas_criados.add(chave)

        # Temperatura acima do limite
        temp = item.get('temperatura')
        if temp is not None and crit_temp and crit_temp.ativo:
            try:
                t = float(temp)
                if t > limite_temp_lar:
                    chave = f'olt_temp_{equipamento_id}_{pon}'
                    if chave not in alertas_criados:
                        sev = 'vermelho' if t > limite_temp_ver else 'laranja'
                        _criar_alerta_olt(
                            equipamento_id,
                            equipamento_nome,
                            equipamento_ip,
                            'olt_temperatura',
                            f'Temperatura PON {pon} alta: {t:.1f}°C (limite {limite_temp_lar}°C) em {equipamento_nome}',
                            severidade=sev,
                            enviar_telegram=True,
                        )
                        alertas_criados.add(chave)
            except (TypeError, ValueError):
                pass

        # TX power abaixo do limite (sinal fraco)
        tx = item.get('tx_power')
        if tx is not None and crit_tx and crit_tx.ativo:
            try:
                t = float(tx)
                if t < limite_dbm_lar:
                    chave = f'olt_tx_{equipamento_id}_{pon}'
                    if chave not in alertas_criados:
                        sev = 'vermelho' if t < limite_dbm_ver else 'laranja'
                        _criar_alerta_olt(
                            equipamento_id,
                            equipamento_nome,
                            equipamento_ip,
                            'olt_tx_power',
                            f'Potência TX PON {pon} baixa: {t:.1f} dBm (limite {limite_dbm_lar} dBm) em {equipamento_nome}',
                            severidade=sev,
                            enviar_telegram=True,
                        )
                        alertas_criados.add(chave)
            except (TypeError, ValueError):
                pass


def _coletar_olt_automatico():
    """
    Coleta dados OLT via Telnet junto com a telemetria.
    Usa credenciais de ConfiguracaoOlt (usuario_telnet, senha_telnet).
    Retorna número de OLTs coletados.
    """
    cfg = ConfiguracaoOlt.objects.first()
    if not cfg or not (cfg.usuario_telnet and cfg.senha_telnet):
        return 0

    olts = list(Equipamento.objects.filter(
        categoria='OLT',
        monitorar=True,
    ).exclude(ip__isnull=True).exclude(ip='').values('id', 'nome', 'ip', 'marca'))

    if not olts:
        return 0

    from services.olt_telnet_collector import coletar_onu_via_telnet

    coletados = 0
    for eq in olts:
        ip = (eq.get('ip') or '').strip()
        if not ip:
            continue
        marca = (eq.get('marca') or '').strip() or None
        _, _, comando_transceiver = _obter_comandos_olt(cfg, marca)
        try:
            r = coletar_onu_via_telnet(
                host=ip,
                username=cfg.usuario_telnet,
                password=cfg.senha_telnet or '',
                enable_password=cfg.senha_enable_telnet or None,
                comando_transceiver=comando_transceiver,
                incluir_transceiver=True,
            )
            equip = Equipamento.objects.get(pk=eq['id'])
            transceiver = r.get('transceiver_por_porta')
            onu_total = onu_online = onu_offline = None
            if transceiver:
                onu_total = sum((t.get('total') or 0) for t in transceiver) or None
                onu_online = sum((t.get('working') or 0) for t in transceiver) or None
                if onu_total is not None and onu_online is not None:
                    onu_offline = max(0, onu_total - onu_online)

            anterior = DadosOlt.objects.filter(equipamento_id=eq['id']).order_by('-coletado_em').first()
            anterior_dict = None
            if anterior and anterior.transceiver_por_porta:
                anterior_dict = {'transceiver_por_porta': anterior.transceiver_por_porta}

            novo = DadosOlt.objects.create(
                equipamento=equip,
                onu_total=onu_total,
                onu_online=onu_online,
                onu_offline=onu_offline,
                transceiver_por_porta=transceiver,
                saida_raw=r.get('saida_raw'),
                erro=r.get('erro'),
            )

            if transceiver:
                _verificar_alertas_olt(
                    eq['id'],
                    eq.get('nome') or '',
                    ip,
                    {'transceiver_por_porta': transceiver},
                    anterior_dict,
                    cfg,
                )
            coletados += 1
        except Exception as e:
            logger.warning("[OLT AUTO] Erro em %s: %s", eq.get('nome'), e)
    return coletados


# ============================================================
# API AUTH - Usuário atual (para React SPA)
# ============================================================

@api_view(['GET'])
@permission_classes([IsAuthenticated])
def api_auth_me(request):
    """Retorna o usuário atual para o frontend React."""
    return Response({
        'username': request.user.username,
        'is_staff': request.user.is_staff,
    })


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def api_versao_banco(request):
    """Retorna a versão atual do banco de equipamentos (para polling/refresh)."""
    return Response({'versao': _obter_versao_banco()})


# ============================================================
# APIs DE MONITORAMENTO - SEM acesso ao DB (usa cache)
# ============================================================

@api_view(['POST'])
@permission_classes([AllowAny])
@csrf_exempt
def monitorar_equipamento_individual(request):
    """API para ping individual. Só monitora se equipamento tiver monitorar=True e IP."""
    data = request.data
    equipamento_ip = (data.get('ip') or '').strip()
    
    if not equipamento_ip:
        return Response({'error': 'IP não fornecido'}, status=400)

    diagnostico = request.data.get('diagnostico') in (True, 'true', '1', 1)
    rapido = request.data.get('rapido') in (True, 'true', '1', 1)
    equipamentos = get_equipamentos_cache()
    eq = next((e for e in equipamentos if (e.get('ip') or '').strip() == equipamento_ip), None)
    if not diagnostico and eq is not None and not _monitorar_ativo(eq):
        return Response({
            'error': 'Equipamento não configurado para monitoramento',
            'skipped': True
        }, status=400)
    
    try:
        # Modo rápido: 1 tentativa, timeout 3s (Realtime, Ping Ordenado). Caso contrário: 3 tentativas.
        sucesso, latencia, jitter, perda_pacote = ping_ip(
            equipamento_ip, num_pings=1,
            confirmar_offline=not (diagnostico or rapido),
        )
        latencia_exibir = aplicar_desconto_latencia(latencia if sucesso else None)
        
        if not diagnostico:
            if not sucesso and eq:
                _criar_alerta_offline(eq.get('id'), eq.get('nome') or data.get('nome', ''), equipamento_ip)
            elif sucesso and eq:
                _marcar_offline_resolvido(eq.get('id'))

        # Salvar ping no histórico (para gráficos) - não salvar em modo diagnóstico
        eq_id = None if diagnostico else (eq.get('id') if eq else data.get('id'))
        if eq_id:
            try:
                equip_obj = Equipamento.objects.filter(pk=eq_id).first()
                if equip_obj:
                    MonitoramentoHistorico.objects.create(
                        equipamento=equip_obj,
                        status='Online' if sucesso else 'Offline',
                        latencia=latencia_exibir,
                    )
            except Exception as e:
                logger.warning("[monitorar_equipamento] Erro ao salvar histórico: %s", e)

        return Response({
            'id': data.get('id') or (eq.get('id') if eq else None),
            'nome': data.get('nome', '') or (eq.get('nome', '') if eq else ''),
            'ip': equipamento_ip,
            'categoria': data.get('categoria', '') or (eq.get('categoria', '') if eq else ''),
            'status': 'Online' if sucesso else 'Offline',
            'latencia': latencia_exibir,
            'jitter': jitter,
            'perda_pacote': perda_pacote,
            'ultima_verificacao': timezone.localtime(timezone.now()).strftime('%d/%m/%Y %H:%M:%S')
        })
    except Exception as e:
        if not diagnostico and eq:
            _criar_alerta_offline(eq.get('id'), eq.get('nome') or data.get('nome', ''), equipamento_ip)
            try:
                equip_obj = Equipamento.objects.filter(pk=eq.get('id')).first()
                if equip_obj:
                    MonitoramentoHistorico.objects.create(
                        equipamento=equip_obj,
                        status='Offline',
                        latencia=None,
                    )
            except Exception as ex:
                logger.warning("[monitorar_equipamento] Erro ao salvar histórico (exceção): %s", ex)
            return Response({
                'id': data.get('id') or (eq.get('id') if eq else None),
                'nome': data.get('nome', '') or (eq.get('nome', '') if eq else ''),
                'ip': equipamento_ip,
                'categoria': data.get('categoria', '') or (eq.get('categoria', '') if eq else ''),
                'status': 'Offline',
                'latencia': None,
                'jitter': None,
                'perda_pacote': None,
                'ultima_verificacao': timezone.localtime(timezone.now()).strftime('%d/%m/%Y %H:%M:%S')
            })


@api_view(['POST'])
@authentication_classes([])  # Evita 403: SessionAuthentication exige CSRF
@permission_classes([AllowAny])
@csrf_exempt
def monitorar_lote(request):
    """
    API para monitorar TODOS equipamentos em uma única requisição (MUITO MAIS RÁPIDO)
    Recebe lista de equipamentos, retorna todos os resultados de uma vez
    """
    from concurrent.futures import ThreadPoolExecutor
    import time
    
    inicio = time.time()
    equipamentos_req = request.data.get('equipamentos', [])
    rapido = request.data.get('rapido') in (True, 'true', '1', 1)
    
    if not equipamentos_req:
        # Usar apenas equipamentos com monitorar=True, operacao=ATIVO e com IP
        equipamentos_req = get_equipamentos_para_monitoramento()
    else:
        # Filtrar lista recebida: só monitorar=True, operacao=ATIVO, status=NORMAL e com IP
        equipamentos_req = [
            eq for eq in equipamentos_req
            if _monitorar_ativo(eq)
            and (eq.get('operacao') or 'ATIVO').strip().upper() == 'ATIVO'
            and (eq.get('status_equipamento') or 'NORMAL').strip().upper() == 'NORMAL'
            and (eq.get('ip') or '').strip()
        ]
    
    if not equipamentos_req:
        return Response({'error': 'Sem equipamentos para monitorar (monitorar=True, operação Ativo e IP preenchido)'}, status=400)
    
    def fazer_ping(eq):
        """Ping simples. rapido=True: 1 tentativa, timeout 3s (telas interativas)."""
        try:
            sucesso, latencia, jitter, perda_pacote = ping_ip(
                eq.get('ip', ''), num_pings=1, confirmar_offline=not rapido
            )
            
            return {
                'id': eq.get('id'),
                'nome': eq.get('nome', ''),
                'ip': eq.get('ip', ''),
                'categoria': eq.get('categoria', ''),
                'status': 'Online' if sucesso else 'Offline',
                'latencia': latencia if sucesso else None,
                'jitter': jitter if sucesso else None,
                'perda_pacote': perda_pacote if sucesso else None,
                'ultima_verificacao': timezone.localtime(timezone.now()).strftime('%d/%m/%Y %H:%M:%S')
            }
        except Exception as e:
            logger.debug("[monitorar_lote] Erro ao fazer ping em %s: %s", eq.get('ip'), e)
            return {
                'id': eq.get('id'),
                'nome': eq.get('nome', ''),
                'ip': eq.get('ip', ''),
                'categoria': eq.get('categoria', ''),
                'status': 'Offline',
                'latencia': None,
                'jitter': None,
                'perda_pacote': None,
                'ultima_verificacao': timezone.localtime(timezone.now()).strftime('%d/%m/%Y %H:%M:%S')
            }
    
    # Executar em paralelo com muitos workers (ping é I/O bound)
    with ThreadPoolExecutor(max_workers=20) as executor:
        resultados = list(executor.map(fazer_ping, equipamentos_req))
    
    # Aplicar desconto de latência configurado em cada resultado
    for r in resultados:
        r['latencia'] = aplicar_desconto_latencia(r.get('latencia'))
    
    # Persistir CADA ping no histórico para gráficos de 1h, 1d, 7d, 30d
    eq_ids = [r['id'] for r in resultados if r.get('id')]
    if eq_ids:
        try:
            equipamentos_map = {e.id: e for e in Equipamento.objects.filter(pk__in=eq_ids)}
            for r in resultados:
                equip = equipamentos_map.get(r.get('id'))
                if not equip:
                    continue
                MonitoramentoHistorico.objects.create(
                    equipamento=equip,
                    status=r.get('status', 'Desconhecido'),
                    latencia=r.get('latencia'),
                )
            logger.debug("[monitorar_lote] %d pings persistidos no histórico", len([r for r in resultados if equipamentos_map.get(r.get('id'))]))
        except Exception as e:
            logger.warning("[monitorar_lote] Erro ao salvar histórico de ping: %s", e)
    
    # Registrar alertas para equipamentos offline/online (independente da tela de Alertas)
    for r in resultados:
        eq_id = r.get('id')
        if not eq_id:
            continue
        if r.get('status') == 'Offline':
            _criar_alerta_offline(eq_id, r.get('nome', ''), r.get('ip', ''))
        elif r.get('status') == 'Online':
            _criar_alerta_online(eq_id, r.get('nome', ''), r.get('ip', ''))
    
    tempo = time.time() - inicio
    logger.info("[MONITOR LOTE] %d equipamentos em %.1fs", len(resultados), tempo)
    
    return Response({
        'resultados': resultados,
        'tempo_execucao': round(tempo, 2),
        'total': len(resultados)
    })


@api_view(['GET'])
@permission_classes([AllowAny])
def telemetria_energia(request):
    """
    Retorna dados de telemetria mais recentes para equipamentos ENERGIA
    Busca a última telemetria de cada equipamento ENERGIA com dados_central
    """
    try:
        # Buscar equipamentos ENERGIA
        equipamentos_energia = [eq for eq in get_equipamentos_cache() if eq.get('categoria') == 'ENERGIA']
        
        if not equipamentos_energia:
            return Response({})
        
        # Buscar última telemetria de cada equipamento ENERGIA
        resultados = {}
        for eq in equipamentos_energia:
            eq_id = eq.get('id')
            if not eq_id:
                continue
            
            try:
                # Buscar última telemetria com dados_central
                ultima_telemetria = Telemetria.objects.filter(
                    equipamento_id=eq_id,
                    dados_central__isnull=False
                ).order_by('-coletado_em').first()
                
                if ultima_telemetria and ultima_telemetria.dados_central:
                    resultados[eq_id] = ultima_telemetria.dados_central
            except Exception as e:
                logger.warning("[TELEMETRIA ENERGIA] Erro ao buscar telemetria para equipamento %s: %s", eq_id, e)
                continue
        
        return Response(resultados)
        
    except Exception as e:
        logger.exception("[TELEMETRIA ENERGIA] Erro geral: %s", e)
        return Response({'error': str(e)}, status=500)


def _parse_lat_lng(eq):
    """Retorna (lat, lng) ou (None, None) se inválido."""
    try:
        lat = float(eq['latitude']) if eq.get('latitude') is not None else None
        lng = float(eq['longitude']) if eq.get('longitude') is not None else None
        return (lat, lng) if (lat is not None and lng is not None) else (None, None)
    except (ValueError, TypeError):
        return (None, None)


@api_view(['GET'])
@permission_classes([AllowAny])
def mapa_equipamentos(request):
    """API leve para o Mapa: apenas id, nome, ip, categoria, latitude, longitude."""
    equipamentos = get_equipamentos_cache()
    resultado = []
    for eq in equipamentos:
        lat, lng = _parse_lat_lng(eq)
        if lat is None:
            continue
        resultado.append({
            'id': eq.get('id'),
            'nome': eq.get('nome', ''),
            'ip': eq.get('ip', ''),
            'categoria': eq.get('categoria') or '',
            'latitude': lat,
            'longitude': lng,
        })
    return Response(resultado)


@api_view(['POST'])
@permission_classes([AllowAny])
@csrf_exempt
def recarregar_equipamentos_supabase(request):
    """Força recarregamento dos equipamentos do Supabase"""
    invalidar_cache()
    sucesso = carregar_equipamentos_supabase()
    
    if sucesso:
        equipamentos = get_equipamentos_cache()
        return Response({
            'success': True,
            'message': f'Carregados {len(equipamentos)} equipamentos do Supabase',
            'total': len(equipamentos),
            'equipamentos': equipamentos
        })
    else:
        return Response({
            'success': False,
            'message': 'Erro ao carregar do Supabase. Verifique conexão.'
        }, status=503)


# ============================================================
# API DE TELEMETRIA - SEM acesso ao DB (usa cache)
# ============================================================

def _criar_resultado_snmp(equipamento, dados_snmp, status='OK', is_central=False):
    """
    Cria dicionário de resultado padronizado para telemetria
    is_central=True indica que são dados da Central de Monitoramento
    """
    resultado = {
        'equipamento': equipamento['id'],
        'equipamento_nome': equipamento['nome'],
        'equipamento_ip': equipamento['ip'],
        'equipamento_categoria': equipamento['categoria'],
        'cpu': dados_snmp.get('cpu') if dados_snmp else None,
        'temperatura': dados_snmp.get('temperatura') if dados_snmp else None,
        'memoria': dados_snmp.get('memoria') if dados_snmp else None,
        'uptime': dados_snmp.get('uptime') if dados_snmp else None,
        'status_snmp': status
    }
    
    # Se for Central de Monitoramento, adicionar dados específicos
    if is_central and dados_snmp:
        # Criar objeto JSON com dados da central para armazenamento
        dados_central_json = {
            'name': dados_snmp.get('name'),
            'version': dados_snmp.get('version'),
            'date': dados_snmp.get('date'),
            'status_alarme': dados_snmp.get('status_alarme'),
            'sensor_temperatura': dados_snmp.get('sensor_temperatura'),
            'sensor_umidade': dados_snmp.get('sensor_umidade'),
            'voltagem_entrada': dados_snmp.get('voltagem_entrada'),
            'voltagem_bateria': dados_snmp.get('voltagem_bateria'),
            'status_ac': dados_snmp.get('status_ac'),
            'status_sensor': dados_snmp.get('status_sensor', [None] * 6),
            'contador_sensor': dados_snmp.get('contador_sensor', [None] * 6),
            'status_rele': dados_snmp.get('status_rele', [None] * 6),
            'status_sirene': dados_snmp.get('status_sirene'),
        }
        # Adicionar ao resultado para resposta da API
        resultado['dados_central'] = dados_central_json
        # Também adicionar campos individuais para compatibilidade com frontend
        resultado.update({
            'central_name': dados_snmp.get('name'),
            'central_version': dados_snmp.get('version'),
            'central_date': dados_snmp.get('date'),
            'central_status_alarme': dados_snmp.get('status_alarme'),
            'central_sensor_temperatura': dados_snmp.get('sensor_temperatura'),
            'central_sensor_umidade': dados_snmp.get('sensor_umidade'),
            'central_voltagem_entrada': dados_snmp.get('voltagem_entrada'),
            'central_voltagem_bateria': dados_snmp.get('voltagem_bateria'),
            'central_status_ac': dados_snmp.get('status_ac'),
            'central_status_sensor': dados_snmp.get('status_sensor', [None] * 6),
            'central_contador_sensor': dados_snmp.get('contador_sensor', [None] * 6),
            'central_status_rele': dados_snmp.get('status_rele', [None] * 6),
            'central_status_sirene': dados_snmp.get('status_sirene'),
        })

    # OLT: contagem de ONUs (loss=0, online=1, dying gasp=2)
    if dados_snmp and any(dados_snmp.get(k) is not None for k in ('onu_total', 'onu_online', 'onu_loss', 'onu_dying_gasp')):
        resultado['onu_total'] = dados_snmp.get('onu_total')
        resultado['onu_online'] = dados_snmp.get('onu_online')
        resultado['onu_loss'] = dados_snmp.get('onu_loss')
        resultado['onu_dying_gasp'] = dados_snmp.get('onu_dying_gasp')

    return resultado


def _coletar_telemetria_um_equipamento(equipamento, timeout=5.0):
    """
    Para um equipamento: primeiro faz ping. Se offline, cria alerta de offline
    e retorna resultado com status_snmp='OFFLINE' (não tenta SNMP).
    Se online, coleta SNMP normalmente. Assim evitamos alerta de "falha SNMP"
    para equipamentos que estão offline (só o alerta de offline).
    """
    ip = (equipamento.get('ip') or '').strip()
    if not ip:
        return _criar_resultado_snmp(equipamento, None, 'OFFLINE', is_central=False)

    # Ping rápido (1 tentativa, sem confirmar offline) para saber se está acessível
    try:
        sucesso, _, _, _ = ping_ip(ip, num_pings=1, confirmar_offline=False)
    except Exception:
        sucesso = False

    if not sucesso:
        _criar_alerta_offline(
            equipamento.get('id'),
            equipamento.get('nome') or '',
            ip,
        )
        return _criar_resultado_snmp(equipamento, None, 'OFFLINE', is_central=False)

    return _coletar_snmp_com_retry(ip, equipamento, timeout=timeout, max_tentativas=2)


def _obter_snmp_community_padrao():
    """Retorna a community SNMP padrão (cache com TTL para evitar N queries por rodada de telemetria)."""
    global _SNMP_COMMUNITY_CACHE, _SNMP_COMMUNITY_CACHE_AT
    now = timezone.now().timestamp()
    with _CACHE_LOCK:
        if _SNMP_COMMUNITY_CACHE is not None and _SNMP_COMMUNITY_CACHE_AT and (now - _SNMP_COMMUNITY_CACHE_AT) < _SNMP_COMMUNITY_TTL:
            return _SNMP_COMMUNITY_CACHE
        try:
            cfg = ConfiguracaoConexao.objects.first()
            val = (cfg.snmp_community_padrao or '').strip() if cfg else ''
            _SNMP_COMMUNITY_CACHE = val if val else 'VERIFICA'
            _SNMP_COMMUNITY_CACHE_AT = now
            return _SNMP_COMMUNITY_CACHE
        except Exception:
            _SNMP_COMMUNITY_CACHE = 'VERIFICA'
            _SNMP_COMMUNITY_CACHE_AT = now
            return _SNMP_COMMUNITY_CACHE


def _invalidar_cache_snmp_community():
    """Invalida o cache da community SNMP (chamar após salvar em config_conexao)."""
    global _SNMP_COMMUNITY_CACHE, _SNMP_COMMUNITY_CACHE_AT
    with _CACHE_LOCK:
        _SNMP_COMMUNITY_CACHE = None
        _SNMP_COMMUNITY_CACHE_AT = None


def _coletar_snmp_com_retry(ip, equipamento, timeout=5.0, max_tentativas=2):
    """
    Coleta SNMP com retry automático
    Retorna dicionário de resultado padronizado
    Categoria ENERGIA → community "VERIFIC" e método da Central (OIDs VOLT).
    Demais categorias → community da ConfiguracaoConexao (snmp_community_padrao) ou "VERIFICA".
    Usa cache com TTL para evitar N queries por rodada de telemetria.
    """
    import time as time_module

    categoria = equipamento.get('categoria', '').upper()
    is_energia = (categoria == 'ENERGIA')
    
    if is_energia:
        community = "VERIFIC"
        usar_metodo_central = True
        timeout_energia = max(timeout, 8.0)
    else:
        community = _obter_snmp_community_padrao()
        usar_metodo_central = False
        timeout_energia = timeout
    
    for tentativa in range(max_tentativas):
        try:
            # Usar timeout maior para ENERGIA
            timeout_para_usar = timeout_energia if is_energia else timeout
            snmp = SNMPCollector(community=community, timeout=timeout_para_usar, debug=False)
            
            if usar_metodo_central:
                # Usar método específico para Central de Monitoramento / ENERGIA
                dados = snmp.coletar_dados_central_monitoramento(ip)
                # Verificar se obteve pelo menos algum dado relevante da central
                # (incluindo principalmente voltagem da bateria)
                dados_coletados = any([
                    dados.get('uptime') is not None,
                    dados.get('temperatura') is not None,
                    dados.get('voltagem_bateria') is not None,
                    dados.get('voltagem_entrada') is not None,
                    dados.get('status_alarme') is not None,
                    dados.get('sensor_temperatura') is not None,
                    dados.get('sensor_umidade') is not None,
                ])
                if dados_coletados:
                    return _criar_resultado_snmp(equipamento, dados, 'OK', is_central=True)
            elif categoria == 'OLT':
                # OLT: dados padrão + walk onuStatus (online/loss/dying gasp)
                dados = snmp.coletar_dados_olt(ip)
                if dados.get('uptime') is not None or dados.get('onu_total') is not None:
                    return _criar_resultado_snmp(equipamento, dados, 'OK', is_central=False)
            else:
                # Método padrão para outros equipamentos
                dados = snmp.coletar_dados(ip)
                if dados.get('uptime') is not None:
                    return _criar_resultado_snmp(equipamento, dados, 'OK', is_central=False)
            
            # Se não conseguiu e ainda tem tentativas, aguardar e tentar novamente
            if tentativa < max_tentativas - 1:
                time_module.sleep(0.5)
                continue
            
            # Última tentativa falhou
            return _criar_resultado_snmp(equipamento, None, 'SEM SNMP', is_central=usar_metodo_central)
            
        except Exception:
            # Se erro e ainda tem tentativas, aguardar e tentar novamente
            if tentativa < max_tentativas - 1:
                time_module.sleep(0.5)
                continue
            
            # Última tentativa deu erro
            return _criar_resultado_snmp(equipamento, None, 'ERRO', is_central=usar_metodo_central)
    
    # Fallback (não deveria chegar aqui)
    return _criar_resultado_snmp(equipamento, None, 'SEM SNMP', is_central=usar_metodo_central)


@api_view(['POST'])
@permission_classes([AllowAny])
@csrf_exempt
def coletar_telemetria_todos(request):
    """
    Coleta telemetria (SNMP) de todos os equipamentos - OTIMIZADO
    Não faz ping separado - usa o resultado do monitoramento
    """
    from concurrent.futures import ThreadPoolExecutor
    import time
    
    inicio = time.time()
    
    # Apenas equipamentos com snmp=True, monitorar=True e com IP (via cache)
    equipamentos = get_equipamentos_para_telemetria()

    # SAFE-GUARD extra: reforçar regra SNMP consultando o banco SQLite.
    # Mesmo que o cache venha inconsistente, nunca coletar SNMP de
    # equipamentos marcados com snmp=False no modelo Django.
    ids_snmp_ativos = set()
    try:
        ids = [eq.get('id') for eq in equipamentos if eq.get('id') is not None]
        if ids:
            ids_snmp_ativos = set(
                Equipamento.objects.filter(id__in=ids, snmp=True)
                .values_list('id', flat=True)
            )
            equipamentos = [eq for eq in equipamentos if eq.get('id') in ids_snmp_ativos]
    except Exception as e:
        logger.warning("[TELEMETRIA] Erro ao reforçar filtro snmp=True no SQLite: %s", e)

    # Marcar como resolvidos quaisquer alertas de SNMP (falha ou métricas)
    # de equipamentos que AGORA estão com snmp=False. Isso evita mostrar
    # na tela de alertas erros de SNMP para equipamentos que não devem
    # mais ter coleta SNMP.
    try:
        ids_snmp_desativado = list(
            Equipamento.objects.filter(snmp=False).values_list('id', flat=True)
        )
        if ids_snmp_desativado:
            Alerta.objects.filter(
                equipamento_id__in=ids_snmp_desativado,
                tipo_metrica__in=['snmp_falha', 'cpu', 'temperatura', 'memoria'],
                severidade__in=['laranja', 'vermelho'],
            ).update(severidade='info')
    except Exception as e:
        logger.warning("[TELEMETRIA] Erro ao marcar alertas SNMP como resolvidos para snmp=False: %s", e)
    
    if not equipamentos:
        return Response({'error': 'Sem equipamentos para telemetria (SNMP=True, monitorar=True e IP preenchido)'}, status=503)
    
    logger.info("[TELEMETRIA] Coletando SNMP de %d equipamentos (snmp=True)...", len(equipamentos))
    
    # Primeiro ping, depois SNMP (evita alerta "falha SNMP" para equipamentos offline)
    with ThreadPoolExecutor(max_workers=5) as executor:
        resultados = list(executor.map(
            lambda eq: _coletar_telemetria_um_equipamento(eq, timeout=5.0),
            equipamentos
        ))
    
    # Contar resultados e criar alertas (independentes da tela de Alertas)
    com_snmp = sum(1 for r in resultados if r['status_snmp'] == 'OK')
    tempo = time.time() - inicio
    logger.info("[TELEMETRIA] Concluído em %.1fs - %d/%d com SNMP", tempo, com_snmp, len(resultados))

    # Salvar cada telemetria no banco (para gráficos aparecerem após a primeira coleta)
    try:
        equip_map = {e.id: e for e in Equipamento.objects.filter(pk__in=[r.get('equipamento') for r in resultados if r.get('equipamento')])}
        for r in resultados:
            eq_id = r.get('equipamento')
            equip = equip_map.get(eq_id)
            if not equip:
                continue
            status_snmp_val = r.get('status_snmp') or 'SEM SNMP'
            if status_snmp_val not in ('OK', 'SEM SNMP'):
                status_snmp_val = 'SEM SNMP'
            Telemetria.objects.create(
                equipamento=equip,
                cpu=r.get('cpu'),
                temperatura=r.get('temperatura'),
                memoria=r.get('memoria'),
                uptime=r.get('uptime'),
                status_snmp=status_snmp_val,
                dados_central=r.get('dados_central'),
            )
        logger.debug("[TELEMETRIA] %d registros salvos no histórico", len(resultados))
    except Exception as e:
        logger.warning("[TELEMETRIA] Erro ao salvar histórico: %s", e)

    # Criar alertas: falha SNMP ou métricas acima do limite (CPU, temperatura, memória)
    criterios = {}
    for c in CriterioAlerta.objects.filter(tipo_metrica__in=('cpu', 'temperatura', 'memoria'), ativo=True).values('tipo_metrica', 'limite_laranja', 'limite_vermelho'):
        criterios[c['tipo_metrica']] = c
    for r in resultados:
        eq_id = r.get('equipamento')
        nome = r.get('equipamento_nome') or ''
        ip = r.get('equipamento_ip') or ''
        if not eq_id:
            continue

        # Equipamento offline: já criamos alerta de offline no ping, limpar telemetria ativa e não criar falha SNMP
        if r.get('status_snmp') == 'OFFLINE':
            _marcar_alertas_telemetria_por_offline(eq_id)
            continue
        
        # Se SNMP OK, qualquer alerta anterior de falha SNMP deve ser marcado como resolvido
        if r.get('status_snmp') == 'OK':
            try:
                Alerta.objects.filter(
                    equipamento_id=eq_id,
                    tipo_metrica='snmp_falha',
                    severidade__in=['laranja', 'vermelho'],
                ).update(severidade='info')
            except Exception as e:
                logger.warning("[ALERTA] Erro ao marcar falha SNMP resolvida (equip=%s): %s", eq_id, e)
        # Falha geral de SNMP: verificar se equipamento está realmente online antes de criar alerta
        elif r.get('status_snmp') != 'OK':
            # Verificação adicional: ping rápido para confirmar que está online
            # Se estiver offline, não criar alerta de falha SNMP
            try:
                sucesso_ping, _, _, _ = ping_ip(ip, num_pings=1, confirmar_offline=False)
                if not sucesso_ping:
                    # Equipamento está offline → não criar alerta de falha SNMP
                    # (o alerta de offline já foi criado em _coletar_telemetria_um_equipamento)
                    continue
            except Exception:
                # Erro no ping → não criar alerta de falha SNMP
                continue
            
            # Equipamento está online mas SNMP falhou → criar alerta de atenção
            _criar_alerta_telemetria(
                eq_id,
                nome,
                ip,
                'snmp_falha',
                'Falha na coleta SNMP ou equipamento sem SNMP.',
                None,
                'laranja',
            )
            continue

        # Avaliar métricas individuais (CPU, temperatura, memória)
        for tipo, key in [('cpu', 'cpu'), ('temperatura', 'temperatura'), ('memoria', 'memoria')]:
            crit = criterios.get(tipo)
            if not crit:
                continue
            val = r.get(key)
            if val is None:
                continue
            try:
                v = float(val)
            except (TypeError, ValueError):
                continue

            lim_v = crit.get('limite_vermelho')
            lim_l = crit.get('limite_laranja')

            # Acima dos limites → criar/atualizar alerta
            if lim_v is not None and v >= lim_v:
                _criar_alerta_telemetria(
                    eq_id,
                    nome,
                    ip,
                    tipo,
                    f'{tipo.upper()} acima do limite crítico ({v:.1f} >= {lim_v}).',
                    v,
                    'vermelho',
                )
            elif lim_l is not None and v >= lim_l:
                _criar_alerta_telemetria(
                    eq_id,
                    nome,
                    ip,
                    tipo,
                    f'{tipo.upper()} acima do limite de atenção ({v:.1f} >= {lim_l}).',
                    v,
                    'laranja',
                )
            else:
                # Abaixo do limite laranja → considerar como normalizado
                _marcar_alerta_telemetria_resolvido(eq_id, tipo)

    # Coletar dados OLT via Telnet (junto com telemetria, se credenciais configuradas)
    olt_coletados = 0
    try:
        olt_coletados = _coletar_olt_automatico()
        if olt_coletados > 0:
            logger.info("[TELEMETRIA] OLT: %d equipamentos coletados via Telnet", olt_coletados)
    except Exception as e:
        logger.warning("[TELEMETRIA] Erro na coleta OLT automática: %s", e)

    return Response({
        'resultados': resultados,
        'tempo_execucao': round(tempo, 2),
        'com_snmp': com_snmp,
        'total': len(resultados),
        'olt_coletados': olt_coletados,
    })


@api_view(['POST'])
@permission_classes([AllowAny])
@csrf_exempt
def coletar_telemetria_individual(request):
    """
    Coleta telemetria (SNMP) de um único equipamento
    """
    import time as time_module
    
    try:
        # DRF já faz parse do JSON, usar request.data
        data = request.data if hasattr(request, 'data') else json.loads(request.body)
        ip = data.get('ip')
        
        if not ip:
            return Response({'error': 'IP não fornecido'}, status=400)
        
        # Buscar equipamento no cache
        equipamentos = get_equipamentos_cache()
        equipamento = next((eq for eq in equipamentos if (eq.get('ip') or '').strip() == ip.strip()), None)
        
        if not equipamento:
            return Response({'error': 'Equipamento não encontrado'}, status=404)
        if not _monitorar_ativo(equipamento):
            return Response({'error': 'Equipamento não configurado para monitoramento'}, status=400)
        if not _snmp_ativo(equipamento):
            return Response({'error': 'Equipamento não configurado para coleta SNMP (SNMP desmarcado)'}, status=400)
        
        inicio = time_module.time()
        
        # Coletar SNMP com retry usando função auxiliar
        resultado = _coletar_snmp_com_retry(ip, equipamento, timeout=5.0)
        tempo = time_module.time() - inicio
        
        return Response({
            'resultado': resultado,
            'tempo_execucao': round(tempo, 2),
            'sucesso': resultado['status_snmp'] == 'OK'
        })
        
    except json.JSONDecodeError as e:
        logger.warning("[TELEMETRIA INDIVIDUAL] Erro JSON: %s", e)
        return Response({'error': f'Erro ao processar JSON: {str(e)}'}, status=400)
    except Exception as e:
        logger.exception("[TELEMETRIA INDIVIDUAL] Erro: %s", e)
        return Response({'error': f'Erro interno: {str(e)}'}, status=500)


def _snmp_auth_data(data):
    """
    Constrói CommunityData (v1/v2c) ou UsmUserData (v3) a partir do body da requisição.
    Retorna (auth_data, erro). erro é None em sucesso.
    """
    version = str(data.get('snmp_version') or data.get('version') or '2c').strip().lower()
    if version not in ('1', '2c', '3'):
        version = '2c'
    community = (data.get('community') or 'VERIFICA').strip() or 'VERIFICA'

    if version in ('1', '2c'):
        from pysnmp.hlapi.v3arch.asyncio import CommunityData
        mp_model = 0 if version == '1' else 1
        return CommunityData(community, mpModel=mp_model), None

    from pysnmp.hlapi.v3arch.asyncio import (
        UsmUserData, usmHMACMD5AuthProtocol, usmHMACSHAAuthProtocol,
        usmDESPrivProtocol, usmAesCfb128Protocol, usmNoAuthProtocol, usmNoPrivProtocol,
    )
    user = (data.get('snmp_user') or data.get('snmpv3_user') or '').strip()
    if not user:
        return None, 'SNMP v3: usuário é obrigatório'
    auth_pass = (data.get('snmp_auth_password') or data.get('snmpv3_auth_password') or '').strip() or None
    priv_pass = (data.get('snmp_priv_password') or data.get('snmpv3_priv_password') or '').strip() or None
    auth_proto = (data.get('snmp_auth_protocol') or data.get('snmpv3_auth_protocol') or 'md5').strip().lower()
    priv_proto = (data.get('snmp_priv_protocol') or data.get('snmpv3_priv_protocol') or 'des').strip().lower()

    auth_protocol = usmNoAuthProtocol
    if auth_proto in ('md5', 'hmac-md5'):
        auth_protocol = usmHMACMD5AuthProtocol
    elif auth_proto in ('sha', 'sha1', 'hmac-sha'):
        auth_protocol = usmHMACSHAAuthProtocol

    priv_protocol = usmNoPrivProtocol
    if priv_proto in ('des', 'des56'):
        priv_protocol = usmDESPrivProtocol
    elif priv_proto in ('aes', 'aes128', 'aes128cfb'):
        priv_protocol = usmAesCfb128Protocol

    if auth_pass and priv_pass:
        return UsmUserData(user, authKey=auth_pass, privKey=priv_pass, authProtocol=auth_protocol, privProtocol=priv_protocol), None
    if auth_pass:
        return UsmUserData(user, authKey=auth_pass, authProtocol=auth_protocol), None
    return UsmUserData(user), None


@api_view(['POST'])
@authentication_classes([])
@permission_classes([AllowAny])
@csrf_exempt
def testar_snmp_oid(request):
    """
    Testa um OID SNMP específico em um IP (SNMP v1, v2c ou v3).
    Permite testar qualquer OID sem precisar do equipamento estar cadastrado.
    """
    import time as time_module
    import asyncio

    try:
        data = request.data if hasattr(request, 'data') else json.loads(request.body)
        ip = (data.get('ip') or '').strip()
        oid = (data.get('oid') or '').strip()
        community = (data.get('community') or 'VERIFICA').strip() or 'VERIFICA'
        try:
            timeout = float(data.get('timeout', 5) or 5)
        except (TypeError, ValueError):
            timeout = 5.0
        try:
            port = int(data.get('port') if data.get('port') not in (None, '') else 161)
        except (TypeError, ValueError):
            port = 161
        if port <= 0 or port > 65535:
            port = 161

        if not ip:
            return Response({'error': 'IP não fornecido'}, status=400)
        if not oid:
            return Response({'error': 'OID não fornecido'}, status=400)

        auth_data, auth_error = _snmp_auth_data(data)
        if auth_error:
            return Response({'error': auth_error}, status=400)

        inicio = time_module.time()

        async def buscar_oid():
            from pysnmp.hlapi.v3arch.asyncio import (
                get_cmd, SnmpEngine,
                UdpTransportTarget, ContextData, ObjectType, ObjectIdentity
            )

            try:
                engine = SnmpEngine()
                target = await UdpTransportTarget.create((ip, port), timeout=timeout, retries=1)

                error_indication, error_status, error_index, var_binds = await get_cmd(
                    engine,
                    auth_data,
                    target,
                    ContextData(),
                    ObjectType(ObjectIdentity(oid))
                )
                
                if error_indication:
                    return {'erro': str(error_indication), 'valor': None, 'tipo': None}
                
                if error_status:
                    return {'erro': f'Status {error_status.prettyPrint()}', 'valor': None, 'tipo': None}
                
                # Extrair valor
                for var_bind in var_binds:
                    oid_resp, val = var_bind
                    val_str = str(val.prettyPrint())
                    tipo = type(val).__name__
                    
                    # Verificar se é "noSuchObject" ou similar
                    if 'nosuch' in val_str.lower() or 'noinstance' in val_str.lower():
                        return {'erro': 'OID não encontrado (noSuchObject)', 'valor': None, 'tipo': None}
                    
                    return {'erro': None, 'valor': val_str, 'tipo': tipo, 'oid_resposta': str(oid_resp.prettyPrint())}
                
                return {'erro': 'Sem resposta', 'valor': None, 'tipo': None}
                
            except asyncio.TimeoutError:
                return {'erro': 'Timeout na conexão SNMP', 'valor': None, 'tipo': None}
            except Exception as e:
                return {'erro': f'Erro: {str(e)}', 'valor': None, 'tipo': None}
        
        # Executar busca assíncrona
        loop = asyncio.new_event_loop()
        asyncio.set_event_loop(loop)
        try:
            resultado = loop.run_until_complete(
                asyncio.wait_for(buscar_oid(), timeout=timeout + 2)
            )
        finally:
            pending = asyncio.all_tasks(loop)
            for task in pending:
                task.cancel()
            if pending:
                loop.run_until_complete(asyncio.gather(*pending, return_exceptions=True))
            loop.close()
        
        tempo = time_module.time() - inicio
        
        return Response({
            'ip': ip,
            'oid': oid,
            'community': community,
            'tempo_execucao': round(tempo, 3),
            'sucesso': resultado.get('erro') is None,
            **resultado
        })
        
    except json.JSONDecodeError as e:
        return Response({'error': f'Erro ao processar JSON: {str(e)}'}, status=400)
    except Exception as e:
        logger.exception("[TESTE SNMP] Erro: %s", e)
        return Response({'error': f'Erro interno: {str(e)}'}, status=500)


@api_view(['POST'])
@authentication_classes([])
@permission_classes([AllowAny])
@csrf_exempt
def testar_snmp_walk(request):
    """
    Executa SNMP WALK a partir de um OID base (SNMP v1, v2c ou v3).
    Retorna lista de { oid, value } para cada variável na subárvore.
    """
    import asyncio

    try:
        data = request.data if hasattr(request, 'data') else json.loads(request.body)
        ip = (data.get('ip') or '').strip()
        oid_base = (data.get('oid') or '').strip()
        community = (data.get('community') or 'VERIFICA').strip() or 'VERIFICA'
        try:
            timeout = float(data.get('timeout', 5) or 5)
        except (TypeError, ValueError):
            timeout = 5.0
        try:
            port = int(data.get('port') if data.get('port') not in (None, '') else 161)
        except (TypeError, ValueError):
            port = 161
        if port <= 0 or port > 65535:
            port = 161

        if not ip:
            return Response({'error': 'IP não fornecido'}, status=400)
        if not oid_base:
            return Response({'error': 'OID base não fornecido'}, status=400)

        auth_data, auth_error = _snmp_auth_data(data)
        if auth_error:
            return Response({'error': auth_error}, status=400)

        async def walk_oid():
            from pysnmp.hlapi.v3arch.asyncio import (
                next_cmd, SnmpEngine,
                UdpTransportTarget, ContextData, ObjectType, ObjectIdentity
            )
            linhas = []
            try:
                engine = SnmpEngine()
                target = await UdpTransportTarget.create((ip, port), timeout=timeout, retries=1)
                next_oid = oid_base
                max_iter = 2000
                while next_oid and max_iter > 0:
                    max_iter -= 1
                    error_indication, error_status, error_index, var_binds = await next_cmd(
                        engine,
                        auth_data,
                        target,
                        ContextData(),
                        ObjectType(ObjectIdentity(next_oid))
                    )
                    if error_indication:
                        return {'erro': str(error_indication), 'linhas': []}
                    if error_status:
                        return {'erro': str(error_status.prettyPrint()), 'linhas': []}
                    if not var_binds:
                        break
                    oid_resp, val = var_binds[0]
                    oid_str = str(oid_resp.prettyPrint())
                    if not oid_str.startswith(oid_base):
                        break
                    val_str = str(val.prettyPrint())
                    linhas.append({'oid': oid_str, 'value': val_str})
                    next_oid = oid_str
                return {'erro': None, 'linhas': linhas}
            except asyncio.TimeoutError:
                return {'erro': 'Timeout na conexão SNMP', 'linhas': []}
            except Exception as e:
                return {'erro': str(e), 'linhas': []}

        loop = asyncio.new_event_loop()
        asyncio.set_event_loop(loop)
        try:
            resultado = loop.run_until_complete(
                asyncio.wait_for(walk_oid(), timeout=timeout + 10)
            )
        finally:
            pending = asyncio.all_tasks(loop)
            for task in pending:
                task.cancel()
            if pending:
                loop.run_until_complete(asyncio.gather(*pending, return_exceptions=True))
            loop.close()

        return Response({
            'ip': ip,
            'oid': oid_base,
            'community': community,
            'sucesso': resultado.get('erro') is None,
            'total': len(resultado.get('linhas', [])),
            **resultado
        })
    except json.JSONDecodeError as e:
        return Response({'error': f'Erro ao processar JSON: {str(e)}'}, status=400)
    except Exception as e:
        logger.exception("[TESTE SNMP WALK] Erro: %s", e)
        return Response({'error': f'Erro interno: {str(e)}'}, status=500)


# ============================================================
# API Teste OLT via Telnet
# ============================================================

@api_view(['POST'])
@permission_classes([AllowAny])
@csrf_exempt
def testar_olt_telnet(request):
    """
    Testa conexão e coleta de ONUs da OLT via Telnet.
    Body: host, username, password, port (23), timeout (15), snmp_community (VERIFICA).
    Retorna: conexao_ok, onu_total, onu_online, onu_loss, onu_dying_gasp, erro.
    """
    try:
        data = request.data if hasattr(request, 'data') else json.loads(request.body)
        host = (data.get('host') or data.get('ip') or '').strip()
        username = (data.get('username') or '').strip()
        password = data.get('password') or ''
        port = int(data.get('port', 23))
        timeout = float(data.get('timeout', 15.0))
        snmp_community = (data.get('snmp_community') or 'VERIFICA').strip()
        apenas_conectar = data.get('apenas_conectar') is True

        if not host:
            return Response({'error': 'Host (IP) da OLT é obrigatório'}, status=400)
        if not username:
            return Response({'error': 'Usuário é obrigatório'}, status=400)
        if not password:
            return Response({'error': 'Senha é obrigatória para Telnet'}, status=400)

        from services.olt_telnet_collector import coletar_onu_via_telnet
        enable_password = (data.get('enable_password') or '').strip() or None
        comando = (data.get('comando') or '').strip() or None
        incluir_transceiver = data.get('incluir_transceiver') is True
        cfg_olt = ConfiguracaoOlt.objects.first()
        comando_transceiver = (cfg_olt.comando_transceiver if cfg_olt else None) or 'show pon optical transceiver all'
        resultado = coletar_onu_via_telnet(
            host=host,
            username=username,
            password=password,
            port=port,
            timeout=timeout,
            enable_password=enable_password,
            comando=comando,
            comando_transceiver=comando_transceiver,
            snmp_community=snmp_community,
            apenas_conectar=apenas_conectar,
            incluir_transceiver=incluir_transceiver,
        )
        return Response(resultado)
    except json.JSONDecodeError as e:
        return Response({'error': f'Erro ao processar JSON: {str(e)}'}, status=400)
    except Exception as e:
        logger.exception("[TESTE OLT TELNET] Erro: %s", e)
        return Response({'error': str(e), 'onu_total': None, 'onu_online': None, 'onu_loss': None, 'onu_dying_gasp': None}, status=500)


# ============================================================
# APIs DE HTTP/HTTPS e DNS - SEM acesso ao DB
# ============================================================

def _validar_lista_str(val, default=None, max_itens=50):
    """Retorna lista de strings não vazios ou default."""
    if val is None:
        return default or []
    if not isinstance(val, (list, tuple)):
        return default or []
    return [str(x).strip() for x in val[:max_itens] if x and str(x).strip()]


def _validar_lista_int(val, default=None, min_val=1, max_val=65535, max_itens=20):
    """Retorna lista de ints no intervalo ou default."""
    if val is None:
        return default or []
    if not isinstance(val, (list, tuple)):
        return default or []
    out = []
    for x in val[:max_itens]:
        try:
            n = int(x)
            if min_val <= n <= max_val:
                out.append(n)
        except (ValueError, TypeError):
            pass
    return out or default or []


@api_view(['POST'])
@permission_classes([AllowAny])
@csrf_exempt
def testar_http_https(request):
    """API para testar HTTP/HTTPS - NÃO acessa banco"""
    from concurrent.futures import ThreadPoolExecutor, as_completed

    data = request.data or {}
    ips = _validar_lista_str(data.get('ips'), max_itens=50)
    portas = _validar_lista_int(data.get('portas'), default=[80, 443, 8080, 8443], max_val=65535, max_itens=20)
    try:
        timeout = min(60, max(1, int(data.get('timeout', 5))))
    except (ValueError, TypeError):
        timeout = 5

    if not ips:
        return Response({'error': 'Lista de IPs vazia'}, status=400)
    
    def testar_ip_porta(ip, porta):
        try:
            http_tester = HTTPTester(porta=porta, timeout=timeout)
            resultado = http_tester.testar_ip(ip)
            return {'ip': ip, 'porta': porta, 'http': resultado.get('http'), 'https': resultado.get('https')}
        except Exception as e:
            return {'ip': ip, 'porta': porta, 'http': f'Erro: {e}', 'https': f'Erro: {e}'}
    
    with ThreadPoolExecutor(max_workers=20) as executor:
        futures = [executor.submit(testar_ip_porta, ip, porta) for ip in ips for porta in portas]
        resultados_por_ip = {}
        for future in as_completed(futures):
            r = future.result()
            if r['ip'] not in resultados_por_ip:
                resultados_por_ip[r['ip']] = {'ip': r['ip'], 'portas': []}
            resultados_por_ip[r['ip']]['portas'].append({'porta': r['porta'], 'http': r['http'], 'https': r['https']})
    
    return Response(list(resultados_por_ip.values()))


@api_view(['POST'])
@authentication_classes([])
@permission_classes([AllowAny])
@csrf_exempt
def testar_dns(request):
    """API para testar DNS - NÃO acessa banco"""
    from concurrent.futures import ThreadPoolExecutor

    dominios = _validar_lista_str((request.data or {}).get('dominios'), max_itens=50)

    if not dominios:
        return Response({'error': 'Lista de domínios vazia'}, status=400)
    
    def testar(dominio):
        try:
            # Teste DNS não precisa confirmar offline (apenas verificar acessibilidade)
            resultado = ping_ip(dominio, num_pings=1, confirmar_offline=False)
            sucesso, latencia, _, _ = resultado
            return {'dominio': dominio, 'acessivel': sucesso, 'tempo_ms': latencia if sucesso else None}
        except Exception as e:
            logger.debug("[testar_dns] Erro ao testar %s: %s", dominio, e)
            return {'dominio': dominio, 'acessivel': False, 'tempo_ms': None}
    
    with ThreadPoolExecutor(max_workers=10) as executor:
        resultados = list(executor.map(testar, dominios))
    
    return Response(resultados)


# ============================================================
# APIs DE DASHBOARD - Acessa DB apenas se necessário
# ============================================================

def _equipamentos_monitorados():
    """Equipamentos com monitorar=True, operacao=ATIVO e IP preenchido (Status Normal)."""
    return get_equipamentos_para_monitoramento()


@api_view(['GET'])
@permission_classes([AllowAny])
def dashboard_stats(request):
    """Estatísticas do dashboard - Apenas equipamentos monitorados (monitorar=True, operacao=ATIVO)"""
    from django.db.models import OuterRef, Subquery, Max
    
    equipamentos = _equipamentos_monitorados()
    total = len(equipamentos)
    eq_ids = [eq.get('id') for eq in equipamentos if eq.get('id') is not None]
    
    distribuicao = {}
    for eq in equipamentos:
        cat = eq.get('categoria', 'Outros')
        distribuicao[cat] = distribuicao.get(cat, 0) + 1
    
    online_count = offline_count = desconhecido_count = 0
    ok_100 = problema_apenas_ping = problema_apenas_telemetria = problema_ambos = 0
    latencia_media = cpu_media = temperatura_media = memoria_media = None
    equipamento_maior_latencia = equipamento_maior_cpu = equipamento_maior_temperatura = equipamento_maior_memoria = None
    latencias_list = []
    cpus_list = []
    temps_list = []
    mems_list = []
    ultima_atualizacao_geral_dt = None

    def _fmt_dt(dt):
        if not dt:
            return None
        try:
            v_local = timezone.localtime(dt) if hasattr(dt, 'tzinfo') else dt
            return v_local.strftime('%d/%m/%Y %H:%M:%S') if hasattr(v_local, 'strftime') else str(dt)
        except Exception:
            return str(dt)

    if eq_ids:
        try:
            # Último histórico por equipamento (subquery)
            ultimos_hist = MonitoramentoHistorico.objects.filter(
                equipamento_id__in=eq_ids
            ).values('equipamento_id').annotate(
                max_verificado=Max('verificado_em')
            )
            hist_ids = {(r['equipamento_id'], r['max_verificado']) for r in ultimos_hist}
            if hist_ids:
                dados_hist = {}
                for eq_id, max_v in hist_ids:
                    h = MonitoramentoHistorico.objects.filter(
                        equipamento_id=eq_id, verificado_em=max_v
                    ).values('status', 'latencia', 'verificado_em').first()
                    if h:
                        dados_hist[eq_id] = h
            else:
                dados_hist = {}
            
            snmp_eq_ids = [e.get('id') for e in equipamentos if _snmp_ativo(e) and e.get('id')]
            ultimos_tel = {}
            if snmp_eq_ids:
                for eq_id in snmp_eq_ids:
                    t = Telemetria.objects.filter(equipamento_id=eq_id).order_by('-coletado_em').values(
                        'status_snmp', 'cpu', 'temperatura', 'memoria', 'coletado_em'
                    ).first()
                    if t:
                        ultimos_tel[eq_id] = t
            
            criterios = {c['tipo_metrica']: c for c in CriterioAlerta.objects.filter(
                tipo_metrica__in=('latencia', 'cpu', 'temperatura', 'memoria'),
                ativo=True
            ).values('tipo_metrica', 'limite_laranja', 'limite_vermelho')}
            lim_lat = criterios.get('latencia', {}).get('limite_laranja') or 100.0

            for eq in equipamentos:
                eid = eq.get('id')
                if not eid:
                    continue
                hist = dados_hist.get(eid)
                status = hist.get('status') if hist else 'Desconhecido'
                latencia = hist.get('latencia') if hist else None
                tel = ultimos_tel.get(eid) if _snmp_ativo(eq) else None
                if status == 'Online':
                    online_count += 1
                elif status == 'Offline':
                    offline_count += 1
                else:
                    desconhecido_count += 1
                if latencia is not None:
                    v_hist = hist.get('verificado_em') if hist else None
                    latencias_list.append((eq.get('nome', ''), eq.get('ip', ''), float(latencia), v_hist))
                    if v_hist and (ultima_atualizacao_geral_dt is None or v_hist > ultima_atualizacao_geral_dt):
                        ultima_atualizacao_geral_dt = v_hist
                if tel:
                    c = tel.get('cpu')
                    t = tel.get('temperatura')
                    m = tel.get('memoria')
                    c_em = tel.get('coletado_em')
                    if c_em and (ultima_atualizacao_geral_dt is None or c_em > ultima_atualizacao_geral_dt):
                        ultima_atualizacao_geral_dt = c_em
                    if c is not None:
                        cpus_list.append((eq.get('nome', ''), eq.get('ip', ''), float(c), c_em))
                    if t is not None:
                        temps_list.append((eq.get('nome', ''), eq.get('ip', ''), float(t), c_em))
                    if m is not None:
                        mems_list.append((eq.get('nome', ''), eq.get('ip', ''), float(m), c_em))
                lat_alta = (latencia is not None and lim_lat is not None and float(latencia) > float(lim_lat))
                problema_ping = status == 'Desconhecido' or status == 'Offline' or (status == 'Online' and lat_alta)
                problema_telemetria = False
                if _snmp_ativo(eq) and tel:
                    snmp_ok = tel.get('status_snmp') == 'OK'
                    crit_cpu = criterios.get('cpu', {})
                    crit_temp = criterios.get('temperatura', {})
                    crit_mem = criterios.get('memoria', {})
                    cpu_alta = tel.get('cpu') is not None and crit_cpu.get('limite_laranja') is not None and float(tel['cpu']) >= float(crit_cpu['limite_laranja'])
                    temp_alta = tel.get('temperatura') is not None and crit_temp.get('limite_laranja') is not None and float(tel['temperatura']) >= float(crit_temp['limite_laranja'])
                    mem_alta = tel.get('memoria') is not None and crit_mem.get('limite_laranja') is not None and float(tel['memoria']) >= float(crit_mem['limite_laranja'])
                    problema_telemetria = not snmp_ok or cpu_alta or temp_alta or mem_alta
                elif _snmp_ativo(eq) and not tel:
                    problema_telemetria = True
                if problema_ping and problema_telemetria:
                    problema_ambos += 1
                elif problema_ping:
                    problema_apenas_ping += 1
                elif problema_telemetria:
                    problema_apenas_telemetria += 1
                else:
                    ok_100 += 1
            if latencias_list:
                latencia_media = sum(x[2] for x in latencias_list) / len(latencias_list)
                maior = max(latencias_list, key=lambda x: x[2])
                equipamento_maior_latencia = {
                    'nome': maior[0], 'ip': maior[1], 'valor': round(maior[2], 1),
                    'ultima_atualizacao': _fmt_dt(maior[3]) if len(maior) > 3 else None
                }
            if cpus_list:
                cpu_media = sum(x[2] for x in cpus_list) / len(cpus_list)
                maior = max(cpus_list, key=lambda x: x[2])
                equipamento_maior_cpu = {
                    'nome': maior[0], 'ip': maior[1], 'valor': round(maior[2], 1),
                    'ultima_atualizacao': _fmt_dt(maior[3]) if len(maior) > 3 else None
                }
            if temps_list:
                temperatura_media = sum(x[2] for x in temps_list) / len(temps_list)
                maior = max(temps_list, key=lambda x: x[2])
                equipamento_maior_temperatura = {
                    'nome': maior[0], 'ip': maior[1], 'valor': round(maior[2], 1),
                    'ultima_atualizacao': _fmt_dt(maior[3]) if len(maior) > 3 else None
                }
            if mems_list:
                memoria_media = sum(x[2] for x in mems_list) / len(mems_list)
                maior = max(mems_list, key=lambda x: x[2])
                equipamento_maior_memoria = {
                    'nome': maior[0], 'ip': maior[1], 'valor': round(maior[2], 1),
                    'ultima_atualizacao': _fmt_dt(maior[3]) if len(maior) > 3 else None
                }
        except Exception as e:
            logger.warning("[dashboard_stats] Erro ao computar ok/problema: %s", e)
            ok_100 = problema_apenas_ping = problema_apenas_telemetria = problema_ambos = 0
    
    top5_latencia = sorted(latencias_list, key=lambda x: x[2], reverse=True)[:5] if latencias_list else []
    top5_cpu = sorted(cpus_list, key=lambda x: x[2], reverse=True)[:5] if cpus_list else []
    top5_temperatura = sorted(temps_list, key=lambda x: x[2], reverse=True)[:5] if temps_list else []
    top5_memoria = sorted(mems_list, key=lambda x: x[2], reverse=True)[:5] if mems_list else []
    
    return Response({
        'total_equipamentos': total,
        'equipamentos_online': online_count,
        'equipamentos_offline': offline_count,
        'equipamentos_desconhecido': desconhecido_count,
        'equipamentos_ok': ok_100,
        'equipamentos_problema_apenas_ping': problema_apenas_ping,
        'equipamentos_problema_apenas_telemetria': problema_apenas_telemetria,
        'equipamentos_problema_ambos': problema_ambos,
        'equipamentos_problema_ping': problema_apenas_ping + problema_ambos,
        'equipamentos_problema_telemetria': problema_apenas_telemetria + problema_ambos,
        'distribuicao_categoria': distribuicao,
        'latencia_media': round(latencia_media, 1) if latencia_media is not None else None,
        'cpu_media': round(cpu_media, 1) if cpu_media is not None else None,
        'temperatura_media': round(temperatura_media, 1) if temperatura_media is not None else None,
        'memoria_media': round(memoria_media, 1) if memoria_media is not None else None,
        'equipamento_maior_latencia': equipamento_maior_latencia,
        'equipamento_maior_cpu': equipamento_maior_cpu,
        'equipamento_maior_temperatura': equipamento_maior_temperatura,
        'equipamento_maior_memoria': equipamento_maior_memoria,
        'top5_latencia': [{'nome': x[0], 'ip': x[1], 'valor': round(x[2], 1), 'ultima_atualizacao': _fmt_dt(x[3]) if len(x) > 3 else None} for x in top5_latencia],
        'top5_cpu': [{'nome': x[0], 'ip': x[1], 'valor': round(x[2], 1), 'ultima_atualizacao': _fmt_dt(x[3]) if len(x) > 3 else None} for x in top5_cpu],
        'top5_temperatura': [{'nome': x[0], 'ip': x[1], 'valor': round(x[2], 1), 'ultima_atualizacao': _fmt_dt(x[3]) if len(x) > 3 else None} for x in top5_temperatura],
        'top5_memoria': [{'nome': x[0], 'ip': x[1], 'valor': round(x[2], 1), 'ultima_atualizacao': _fmt_dt(x[3]) if len(x) > 3 else None} for x in top5_memoria],
        'ultima_atualizacao_geral': _fmt_dt(ultima_atualizacao_geral_dt) if ultima_atualizacao_geral_dt else None,
    })


@api_view(['GET'])
@permission_classes([AllowAny])
def dashboard_overview_equipamentos(request):
    """Lista de equipamentos monitorados para o dashboard (monitorar=True, operacao=ATIVO)"""
    equipamentos = _equipamentos_monitorados()
    
    resultado = []
    for eq in equipamentos:
        # Converter latitude/longitude para float se existirem
        lat = None
        lng = None
        try:
            if eq.get('latitude'):
                lat = float(eq['latitude'])
            if eq.get('longitude'):
                lng = float(eq['longitude'])
        except (ValueError, TypeError):
            pass
        
        resultado.append({
            'id': eq.get('id'),
            'nome': eq.get('nome', ''),
            'ip': eq.get('ip', ''),
            'categoria': eq.get('categoria'),
            'latitude': lat,
            'longitude': lng,
            'mac': eq.get('mac'),
            'marca': eq.get('marca'),
            'modelo': eq.get('modelo'),
            'numero_serie': eq.get('numero_serie'),
            'versao_software': eq.get('versao_software'),
            'operacao': eq.get('operacao', 'ATIVO'),
            'data_aquisicao': eq.get('data_aquisicao'),
            'status': 'Desconhecido',  # Frontend atualiza via monitoramento
            'latencia': None,
            'cpu': None,
            'temperatura': None,
            'memoria': None,
            'status_snmp': None,
            'uptime': None,
        })

    return Response(resultado)


def _periodo_limites(periodo):
    """
    Retorna (inicio, fim) para o período dado.
    periodo: momento | 10m | 1h | hoje | 7d | 30d | 60d | 90d
    """
    from django.utils import timezone
    now = timezone.now()
    
    # Mapeamento simplificado
    periodos = {
        'momento': timedelta(minutes=2),
        '10m': timedelta(minutes=10),
        '1h': timedelta(hours=1),
        '7d': timedelta(days=7),
        '30d': timedelta(days=30),
        '60d': timedelta(days=60),
        '90d': timedelta(days=90),
    }
    
    if periodo == 'hoje':
        local = timezone.localtime(now)
        inicio = local.replace(hour=0, minute=0, second=0, microsecond=0)
        return (inicio, now)
    
    delta = periodos.get(periodo, timedelta(hours=1))
    return (now - delta, now)


def _formatar_historico_latencia(historico):
    """Formata histórico de latência para resposta da API. Converte para fuso local (America/Sao_Paulo) antes de formatar."""
    resultado = []
    for row in historico:
        try:
            v = row.get('verificado_em') if isinstance(row, dict) else getattr(row, 'verificado_em', None)
            lat = row.get('latencia') if isinstance(row, dict) else getattr(row, 'latencia', None)
            v_local = None
            hora_str = ''
            if v:
                try:
                    v_local = timezone.localtime(v) if hasattr(v, 'tzinfo') else v
                    hora_str = v_local.strftime('%d/%m %H:%M') if hasattr(v_local, 'strftime') else str(v)
                except (ValueError, TypeError, OverflowError):
                    hora_str = str(v)
            iso_val = v.isoformat() if v and hasattr(v, 'isoformat') else (str(v) if v else None)
            resultado.append({
                'verificado_em': iso_val,
                'hora': hora_str,
                'latencia': lat,
            })
        except Exception as e:
            logger.debug("[_formatar_historico_latencia] Linha ignorada: %s - %s", row, e)
    return resultado


@api_view(['GET'])
@permission_classes([AllowAny])
def latencia_historico(request):
    """
    GET /api/dashboard/latencia-historico/?equipamento_id=X&periodo=...
    Retorna lista de { hora, latencia } para o gráfico.
    equipamento_id: um ID ou vários separados por vírgula (1,2,3)
    periodo: momento|10m|1h|hoje|7d|30d|60d|90d
    """
    eq_param = request.query_params.get('equipamento_id', '').strip()
    periodo = (request.query_params.get('periodo') or '1h').strip().lower()
    if not eq_param:
        return Response({'error': 'equipamento_id obrigatório (ex: 1 ou 1,2,3)'}, status=400)

    try:
        eq_ids = [int(x.strip()) for x in eq_param.split(',') if x.strip()]
    except (TypeError, ValueError):
        return Response({'error': 'equipamento_id inválido'}, status=400)
    if not eq_ids:
        return Response({'error': 'equipamento_id obrigatório'}, status=400)

    inicio, fim = _periodo_limites(periodo)
    historico = list(
        MonitoramentoHistorico.objects
        .filter(equipamento_id__in=eq_ids, verificado_em__gte=inicio, verificado_em__lte=fim)
        .order_by('verificado_em')
        .values('equipamento_id', 'verificado_em', 'latencia', 'status')
    )
    # Formato para um equipamento: [{hora, latencia}]
    # Formato para vários: { equipamento_id: [{hora, latencia}], ... }
    if len(eq_ids) == 1:
        formatted = _formatar_historico_latencia(historico)
    else:
        by_eq = {}
        for row in historico:
            eid = row['equipamento_id']
            if eid not in by_eq:
                by_eq[eid] = []
            v = row.get('verificado_em')
            lat = row.get('latencia')
            v_local = timezone.localtime(v) if v else None
            by_eq[eid].append({
                'hora': v_local.strftime('%d/%m %H:%M') if v_local else '',
                'latencia': lat,
                'status': row.get('status'),
            })
        formatted = by_eq
    return Response(formatted)


@api_view(['GET'])
@permission_classes([AllowAny])
def dashboard_equipamento(request, pk):
    """
    GET /api/dashboard-equipamento/<id>/
    Retorna dados do equipamento para o overview (nome, ip, categoria, etc.)
    e historico_latencia para o gráfico (período via ?periodo=).
    """
    periodo = (request.query_params.get('periodo') or 'hoje').strip().lower()
    equipamentos = get_equipamentos_cache()
    eq = next((e for e in equipamentos if e.get('id') == pk), None)
    if eq is None:
        try:
            e = Equipamento.objects.filter(pk=pk).first()
            if e:
                eq = {
                    'id': e.id, 'nome': e.nome, 'ip': e.ip or '', 'categoria': e.categoria or '',
                    'latitude': float(e.latitude) if e.latitude is not None else None,
                    'longitude': float(e.longitude) if e.longitude is not None else None,
                    'monitorar': _monitorar_ativo({'monitorar': e.monitorar}),
                    'snmp': _snmp_ativo({'snmp': e.snmp}),
                }
        except Exception:
            eq = None
    if not eq:
        return Response({'error': 'Equipamento não encontrado'}, status=404)
    monitorar = _monitorar_ativo(eq)
    snmp = _snmp_ativo(eq)
    inicio, fim = _periodo_limites(periodo)
    # Histórico de latência: somente se equipamento tem monitorar=True
    historico_latencia = []
    if monitorar:
        historico = list(
            MonitoramentoHistorico.objects
            .filter(equipamento_id=pk, verificado_em__gte=inicio, verificado_em__lte=fim)
            .order_by('verificado_em')
            .values('verificado_em', 'latencia')
        )
        for b in MonitoramentoPingBuffer.objects.filter(equipamento_id=pk).order_by('ordem'):
            historico.append({
                'verificado_em': getattr(b, 'verificado_em', timezone.now()),
                'latencia': b.latencia,
            })
        try:
            historico.sort(key=lambda x: x.get('verificado_em') or timezone.now())
        except Exception:
            pass
        historico_latencia = _formatar_historico_latencia(historico)
        historico_latencia = [{'hora': h['hora'], 'latencia': h['latencia']} for h in historico_latencia]

    # Histórico de telemetria (CPU, memória, temperatura): somente se equipamento tem snmp=True
    historico_telemetria = []
    if snmp:
        try:
            tels = list(
                Telemetria.objects
                .filter(equipamento_id=pk, coletado_em__gte=inicio, coletado_em__lte=fim)
                .order_by('coletado_em')
                .values('coletado_em', 'cpu', 'temperatura', 'memoria')
            )
            for t in tels:
                c = t.get('coletado_em')
                c_local = timezone.localtime(c) if c else None
                historico_telemetria.append({
                    'hora': c_local.strftime('%d/%m %H:%M') if c_local else '',
                    'cpu': t.get('cpu'),
                    'temperatura': t.get('temperatura'),
                    'memoria': t.get('memoria'),
                })
            for b in TelemetriaBuffer.objects.filter(equipamento_id=pk).order_by('ordem'):
                c = getattr(b, 'coletado_em', None) or timezone.now()
                c_local = timezone.localtime(c) if c and hasattr(c, 'strftime') else None
                historico_telemetria.append({
                    'hora': c_local.strftime('%d/%m %H:%M') if c_local else '',
                    'cpu': b.cpu,
                    'temperatura': b.temperatura,
                    'memoria': b.memoria,
                })
            historico_telemetria.sort(key=lambda x: x.get('hora', ''))
        except Exception as e:
            logger.warning("[dashboard_equipamento] Erro ao buscar histórico telemetria: %s", e)
    
    ultima_verificacao = None
    ultima_coleta_telemetria = None
    try:
        if monitorar:
            ult_hist = MonitoramentoHistorico.objects.filter(equipamento_id=pk).order_by('-verificado_em').values('verificado_em').first()
            if ult_hist and ult_hist.get('verificado_em'):
                v = ult_hist['verificado_em']
                v_local = timezone.localtime(v) if hasattr(v, 'tzinfo') else v
                ultima_verificacao = v_local.strftime('%d/%m/%Y %H:%M:%S') if hasattr(v_local, 'strftime') else str(v)
        if snmp:
            ult_tel = Telemetria.objects.filter(equipamento_id=pk).order_by('-coletado_em').values('coletado_em').first()
            if ult_tel and ult_tel.get('coletado_em'):
                c = ult_tel['coletado_em']
                c_local = timezone.localtime(c) if hasattr(c, 'tzinfo') else c
                ultima_coleta_telemetria = c_local.strftime('%d/%m/%Y %H:%M:%S') if hasattr(c_local, 'strftime') else str(c)
    except Exception:
        pass
    
    return Response({
        'id': eq.get('id'),
        'nome': eq.get('nome', ''),
        'ip': eq.get('ip', ''),
        'categoria': eq.get('categoria', ''),
        'latitude': eq.get('latitude'),
        'longitude': eq.get('longitude'),
        'monitorar': monitorar,
        'snmp': snmp,
        'ultima_verificacao': ultima_verificacao,
        'ultima_coleta_telemetria': ultima_coleta_telemetria,
        'monitoramento': {'status': 'Desconhecido', 'latencia': None},
        'telemetria': {},
        'stats_latencia': {'minimo': None, 'media': None, 'maximo': None},
        'disponibilidade': {'percentual': None, 'online_checks': 0, 'total_checks': 0},
        'historico_latencia': historico_latencia,
        'historico_telemetria': historico_telemetria,
    })


# ============================================================
# APIs DE CONFIGURAÇÕES - Apenas staff (admin)
# ============================================================

def _check_staff(request):
    """Retorna (False, Response) se não for staff; (True, None) caso contrário."""
    if not request.user.is_authenticated:
        return False, Response({'error': 'Autenticação necessária'}, status=401)
    if not request.user.is_staff:
        return False, Response({'error': 'Acesso restrito a administradores'}, status=403)
    return True, None


# Cache do desconto de latência (evita múltiplas queries)
_DESCONTO_LATENCIA_CACHE = None
_DESCONTO_LATENCIA_TIMESTAMP = None
_CACHE_DESCONTO_TTL = 300  # 5 minutos

def get_desconto_latencia_ms():
    """Retorna o desconto de latência (ms) configurado. 0 se não houver. Cacheado por 5 min."""
    global _DESCONTO_LATENCIA_CACHE, _DESCONTO_LATENCIA_TIMESTAMP
    
    # Verificar cache
    if (_DESCONTO_LATENCIA_CACHE is not None and 
        _DESCONTO_LATENCIA_TIMESTAMP and 
        (datetime.now() - _DESCONTO_LATENCIA_TIMESTAMP).total_seconds() < _CACHE_DESCONTO_TTL):
        return _DESCONTO_LATENCIA_CACHE
    
    # Buscar do banco
    try:
        cfg = ConfiguracaoSistema.objects.filter(chave='monitoramento').first()
        if cfg is not None and cfg.desconto_latencia_ms is not None:
            valor = max(0, int(cfg.desconto_latencia_ms))
        else:
            valor = 0
    except Exception:
        valor = 0
    
    # Atualizar cache
    _DESCONTO_LATENCIA_CACHE = valor
    _DESCONTO_LATENCIA_TIMESTAMP = datetime.now()
    return valor


def aplicar_desconto_latencia(latencia):
    """Subtrai desconto da latência e retorna max(0, latencia - desconto). None se latencia for None."""
    if latencia is None:
        return None
    try:
        desconto = get_desconto_latencia_ms()
        return max(0.0, float(latencia) - desconto)
    except (TypeError, ValueError):
        return latencia


@api_view(['GET', 'POST'])
@permission_classes([AllowAny])
def config_cores(request):
    """GET: retorna cores do tema (público). POST: atualiza cores (staff)."""
    if request.method == 'GET':
        cfg = ConfiguracaoSistema.objects.filter(chave='tema').first()
        out = {k: (getattr(cfg, k, None) or v) for k, v in TEMA_DEFAULTS.items()} if cfg else dict(TEMA_DEFAULTS)
        return Response(out)

    ok, err = _check_staff(request)
    if not ok:
        return err
    data = request.data
    cfg, _ = ConfiguracaoSistema.objects.get_or_create(chave='tema', defaults=dict(TEMA_DEFAULTS))
    updated = False
    for key in TEMA_DEFAULTS:
        if data.get(key):
            val = str(data[key]).strip()[:20]
            if getattr(cfg, key) != val:
                setattr(cfg, key, val)
                updated = True
    if updated:
        cfg.save()
    return Response({k: getattr(cfg, k) for k in TEMA_DEFAULTS})


@api_view(['GET', 'POST'])
@permission_classes([IsAuthenticated])
@csrf_exempt
def config_monitoramento(request):
    """GET: retorna desconto_latencia_ms. POST: atualiza desconto_latencia_ms (staff)."""
    ok, err = _check_staff(request)
    if not ok:
        return err

    if request.method == 'GET':
        return Response({'desconto_latencia_ms': get_desconto_latencia_ms()})

    data = request.data
    val = data.get('desconto_latencia_ms')
    try:
        v = max(0, int(val)) if val is not None else 0
    except (TypeError, ValueError):
        return Response({'error': 'desconto_latencia_ms deve ser um número inteiro >= 0'}, status=400)
    
    cfg, _ = ConfiguracaoSistema.objects.get_or_create(
        chave='monitoramento',
        defaults={'desconto_latencia_ms': 0}
    )
    cfg.desconto_latencia_ms = v
    cfg.save()
    
    # Invalidar cache do desconto
    global _DESCONTO_LATENCIA_CACHE, _DESCONTO_LATENCIA_TIMESTAMP
    _DESCONTO_LATENCIA_CACHE = v
    _DESCONTO_LATENCIA_TIMESTAMP = datetime.now()
    
    return Response({'desconto_latencia_ms': cfg.desconto_latencia_ms})


MARCA_OLT_CHOICES = ['ZTE', 'VSOL', 'HUAWEI', 'NOKIA', 'DATACOM']


def _obter_comandos_olt(cfg, marca):
    """Retorna (comando_pon_online, comando_pon_offline, comando_transceiver) para a marca OLT."""
    defaults = (
        cfg.comando_pon_online or 'show onu online',
        cfg.comando_pon_offline or 'show onu state',
        cfg.comando_transceiver or 'show pon optical transceiver all',
    )
    if not cfg or not marca or not isinstance(cfg.comandos_por_marca, dict):
        return defaults
    cmds = cfg.comandos_por_marca.get(marca.upper().strip()) or cfg.comandos_por_marca.get(marca.strip())
    if not cmds or not isinstance(cmds, dict):
        return defaults
    return (
        (cmds.get('comando_pon_online') or '').strip() or defaults[0],
        (cmds.get('comando_pon_offline') or '').strip() or defaults[1],
        (cmds.get('comando_transceiver') or '').strip() or defaults[2],
    )


@api_view(['GET', 'POST'])
@permission_classes([IsAuthenticated])
@csrf_exempt
def config_olt(request):
    """GET: retorna config OLT. POST: atualiza comandos e limites (staff)."""
    ok, err = _check_staff(request)
    if not ok:
        return err

    cfg, _ = ConfiguracaoOlt.objects.get_or_create(pk=1, defaults={
        'comando_pon_online': 'show onu online',
        'comando_pon_offline': 'show onu state',
        'comando_transceiver': 'show pon optical transceiver all',
        'limite_dbm_alerta': -27,
        'limite_temp_pon_alerta': 60,
    })

    if request.method == 'GET':
        cp = cfg.comandos_por_marca
        if not isinstance(cp, dict):
            cp = {}
        resp = {
            'comando_pon_online': cfg.comando_pon_online or 'show onu online',
            'comando_pon_offline': cfg.comando_pon_offline or 'show onu state',
            'comando_transceiver': cfg.comando_transceiver or 'show pon optical transceiver all',
            'comandos_por_marca': {m: cp.get(m, {
                'comando_pon_online': 'show onu online',
                'comando_pon_offline': 'show onu state',
                'comando_transceiver': 'show pon optical transceiver all',
            }) for m in MARCA_OLT_CHOICES},
            'marcas_olt': MARCA_OLT_CHOICES,
            'limite_dbm_alerta': cfg.limite_dbm_alerta if cfg.limite_dbm_alerta is not None else -27,
            'limite_temp_pon_alerta': cfg.limite_temp_pon_alerta if cfg.limite_temp_pon_alerta is not None else 60,
            'usuario_telnet': cfg.usuario_telnet or '',
            'senha_telnet': '••••••' if cfg.senha_telnet else '',
            'senha_enable_telnet': '••••••' if cfg.senha_enable_telnet else '',
            'usuario_ssh': cfg.usuario_ssh or '',
            'senha_ssh': '••••••' if cfg.senha_ssh else '',
        }
        return Response(resp)

    data = request.data if hasattr(request, 'data') else {}
    marca_sel = (data.get('marca') or '').strip().upper()
    if marca_sel and marca_sel in MARCA_OLT_CHOICES:
        cp = cfg.comandos_por_marca or {}
        if not isinstance(cp, dict):
            cp = {}
        cp = dict(cp)
        cp[marca_sel] = {
            'comando_pon_online': (data.get('comando_pon_online') or 'show onu online').strip(),
            'comando_pon_offline': (data.get('comando_pon_offline') or 'show onu state').strip(),
            'comando_transceiver': (data.get('comando_transceiver') or 'show pon optical transceiver all').strip(),
        }
        cfg.comandos_por_marca = cp
    if not marca_sel:
        if data.get('comando_pon_online') is not None:
            cfg.comando_pon_online = (data.get('comando_pon_online') or 'show onu online').strip()
        if data.get('comando_pon_offline') is not None:
            cfg.comando_pon_offline = (data.get('comando_pon_offline') or 'show onu state').strip()
        if data.get('comando_transceiver') is not None:
            cfg.comando_transceiver = (data.get('comando_transceiver') or 'show pon optical transceiver all').strip()
    if data.get('limite_dbm_alerta') is not None:
        try:
            cfg.limite_dbm_alerta = float(data.get('limite_dbm_alerta'))
        except (TypeError, ValueError):
            cfg.limite_dbm_alerta = -27
    if data.get('limite_temp_pon_alerta') is not None:
        try:
            cfg.limite_temp_pon_alerta = float(data.get('limite_temp_pon_alerta'))
        except (TypeError, ValueError):
            cfg.limite_temp_pon_alerta = 60
    if data.get('usuario_telnet') is not None:
        cfg.usuario_telnet = (data.get('usuario_telnet') or '').strip() or None
    if data.get('senha_telnet') is not None and data.get('senha_telnet') and str(data.get('senha_telnet')).strip() != '••••••':
        cfg.senha_telnet = str(data.get('senha_telnet')).strip() or None
    if data.get('senha_enable_telnet') is not None:
        v = str(data.get('senha_enable_telnet')).strip()
        cfg.senha_enable_telnet = v if v and v != '••••••' else None
    if data.get('usuario_ssh') is not None:
        cfg.usuario_ssh = (data.get('usuario_ssh') or '').strip() or None
    if data.get('senha_ssh') is not None and data.get('senha_ssh') and str(data.get('senha_ssh')).strip() != '••••••':
        cfg.senha_ssh = str(data.get('senha_ssh')).strip() or None
    cfg.save()
    return Response({
        'comando_pon_online': cfg.comando_pon_online,
        'comando_pon_offline': cfg.comando_pon_offline,
        'comando_transceiver': cfg.comando_transceiver,
        'comandos_por_marca': cfg.comandos_por_marca or {},
        'limite_dbm_alerta': cfg.limite_dbm_alerta,
        'limite_temp_pon_alerta': cfg.limite_temp_pon_alerta,
        'usuario_telnet': cfg.usuario_telnet or '',
    })


@api_view(['GET', 'POST'])
@permission_classes([IsAuthenticated])
@csrf_exempt
def config_conexao(request):
    """
    GET: retorna todas as configurações de conexão (SNMP community, Telnet, SSH, comandos OLT por marca).
    POST: atualiza (staff). Dados salvos no banco principal.
    """
    ok, err = _check_staff(request)
    if not ok:
        return err

    cfg_con, _ = ConfiguracaoConexao.objects.get_or_create(pk=1, defaults={'snmp_community_padrao': 'VERIFICA'})
    cfg_olt, _ = ConfiguracaoOlt.objects.get_or_create(pk=1, defaults={
        'comando_pon_online': 'show onu online',
        'comando_pon_offline': 'show onu state',
        'comando_transceiver': 'show pon optical transceiver all',
        'limite_dbm_alerta': -27,
        'limite_temp_pon_alerta': 60,
    })

    if request.method == 'GET':
        cp = cfg_olt.comandos_por_marca
        if not isinstance(cp, dict):
            cp = {}
        return Response({
            'snmp_community_padrao': (cfg_con.snmp_community_padrao or '').strip() or 'VERIFICA',
            'usuario_telnet': cfg_olt.usuario_telnet or '',
            'senha_telnet': '••••••' if cfg_olt.senha_telnet else '',
            'senha_enable_telnet': '••••••' if cfg_olt.senha_enable_telnet else '',
            'usuario_ssh': cfg_olt.usuario_ssh or '',
            'senha_ssh': '••••••' if cfg_olt.senha_ssh else '',
            'comando_pon_online': cfg_olt.comando_pon_online or 'show onu online',
            'comando_pon_offline': cfg_olt.comando_pon_offline or 'show onu state',
            'comando_transceiver': cfg_olt.comando_transceiver or 'show pon optical transceiver all',
            'comandos_por_marca': {m: cp.get(m, {
                'comando_pon_online': 'show onu online',
                'comando_pon_offline': 'show onu state',
                'comando_transceiver': 'show pon optical transceiver all',
            }) for m in MARCA_OLT_CHOICES},
            'marcas_olt': MARCA_OLT_CHOICES,
        })

    data = request.data if hasattr(request, 'data') else {}
    # Atualizar ConfiguracaoConexao (SNMP)
    if data.get('snmp_community_padrao') is not None:
        v = (data.get('snmp_community_padrao') or '').strip()
        cfg_con.snmp_community_padrao = v if v else 'VERIFICA'
        cfg_con.save()
        _invalidar_cache_snmp_community()
    # Atualizar ConfiguracaoOlt (Telnet, SSH, comandos por marca)
    olt_alterado = False
    if data.get('usuario_telnet') is not None:
        v = (data.get('usuario_telnet') or '').strip() or None
        if cfg_olt.usuario_telnet != v:
            cfg_olt.usuario_telnet = v
            olt_alterado = True
    if data.get('senha_telnet') is not None and data.get('senha_telnet') and str(data.get('senha_telnet')).strip() != '••••••':
        v = str(data.get('senha_telnet')).strip() or None
        if cfg_olt.senha_telnet != v:
            cfg_olt.senha_telnet = v
            olt_alterado = True
    if data.get('senha_enable_telnet') is not None:
        v = str(data.get('senha_enable_telnet')).strip()
        v = v if v and v != '••••••' else None
        if cfg_olt.senha_enable_telnet != v:
            cfg_olt.senha_enable_telnet = v
            olt_alterado = True
    if data.get('usuario_ssh') is not None:
        v = (data.get('usuario_ssh') or '').strip() or None
        if cfg_olt.usuario_ssh != v:
            cfg_olt.usuario_ssh = v
            olt_alterado = True
    if data.get('senha_ssh') is not None and data.get('senha_ssh') and str(data.get('senha_ssh')).strip() != '••••••':
        v = str(data.get('senha_ssh')).strip() or None
        if cfg_olt.senha_ssh != v:
            cfg_olt.senha_ssh = v
            olt_alterado = True
    # Aceita comandos_por_marca completo (frontend envia todas as marcas) ou atualização por marca única
    cp_enviado = data.get('comandos_por_marca')
    if isinstance(cp_enviado, dict) and cp_enviado:
        cp = cfg_olt.comandos_por_marca or {}
        if not isinstance(cp, dict):
            cp = {}
        cp = dict(cp)
        for marca_sel in MARCA_OLT_CHOICES:
            m = cp_enviado.get(marca_sel)
            if isinstance(m, dict):
                cp[marca_sel] = {
                    'comando_pon_online': (m.get('comando_pon_online') or 'show onu online').strip(),
                    'comando_pon_offline': (m.get('comando_pon_offline') or 'show onu state').strip(),
                    'comando_transceiver': (m.get('comando_transceiver') or 'show pon optical transceiver all').strip(),
                }
        cfg_olt.comandos_por_marca = cp
        olt_alterado = True
    else:
        marca_sel = (data.get('marca') or '').strip().upper()
        if marca_sel and marca_sel in MARCA_OLT_CHOICES:
            cp = cfg_olt.comandos_por_marca or {}
            if not isinstance(cp, dict):
                cp = {}
            cp = dict(cp)
            cp[marca_sel] = {
                'comando_pon_online': (data.get('comando_pon_online') or 'show onu online').strip(),
                'comando_pon_offline': (data.get('comando_pon_offline') or 'show onu state').strip(),
                'comando_transceiver': (data.get('comando_transceiver') or 'show pon optical transceiver all').strip(),
            }
            cfg_olt.comandos_por_marca = cp
            olt_alterado = True
        if not marca_sel:
            if data.get('comando_pon_online') is not None:
                v = (data.get('comando_pon_online') or 'show onu online').strip()
                if cfg_olt.comando_pon_online != v:
                    cfg_olt.comando_pon_online = v
                    olt_alterado = True
            if data.get('comando_pon_offline') is not None:
                v = (data.get('comando_pon_offline') or 'show onu state').strip()
                if cfg_olt.comando_pon_offline != v:
                    cfg_olt.comando_pon_offline = v
                    olt_alterado = True
            if data.get('comando_transceiver') is not None:
                v = (data.get('comando_transceiver') or 'show pon optical transceiver all').strip()
                if cfg_olt.comando_transceiver != v:
                    cfg_olt.comando_transceiver = v
                    olt_alterado = True
    # Só grava cfg_olt se algo foi alterado (evita UPDATE desnecessário quando só SNMP mudou)
    if olt_alterado:
        cfg_olt.save()
    return Response({
        'snmp_community_padrao': (cfg_con.snmp_community_padrao or '').strip() or 'VERIFICA',
        'usuario_telnet': cfg_olt.usuario_telnet or '',
        'usuario_ssh': cfg_olt.usuario_ssh or '',
    })


@api_view(['GET'])
@permission_classes([AllowAny])
def dashboard_olt(request):
    """Lista dados OLT coletados via Telnet para o dashboard."""
    olts = list(Equipamento.objects.filter(categoria='OLT', monitorar=True).values('id', 'nome', 'ip'))
    resultado = []
    for eq in olts:
        ultimo = DadosOlt.objects.filter(equipamento_id=eq['id']).order_by('-coletado_em').first()
        tpp = ultimo.transceiver_por_porta if ultimo else None
        resultado.append({
            'id': eq['id'],
            'nome': eq['nome'],
            'ip': eq['ip'],
            'onu_total': ultimo.onu_total if ultimo else None,
            'onu_online': ultimo.onu_online if ultimo else None,
            'onu_offline': ultimo.onu_offline if ultimo else None,
            'num_portas_pon': len(tpp) if tpp else None,
            'transceiver_por_porta': tpp,
            'erro': ultimo.erro if ultimo else None,
            'coletado_em': ultimo.coletado_em.isoformat() if ultimo else None,
        })
    return Response(resultado)


@api_view(['POST'])
@permission_classes([IsAuthenticated])
@csrf_exempt
def coletar_olt_telnet(request):
    """Coleta dados de OLTs via Telnet. Aceita usuario e senha no body (usados em todas as OLTs). Salva em DadosOlt."""
    ok, err = _check_staff(request)
    if not ok:
        return err

    try:
        data = request.data if hasattr(request, 'data') else json.loads(request.body or '{}')
    except (json.JSONDecodeError, TypeError):
        data = {}

    use_default_credentials = data.get('use_default_credentials') is True
    cfg_olt = ConfiguracaoOlt.objects.first()

    if use_default_credentials:
        if not cfg_olt or not (cfg_olt.usuario_telnet and cfg_olt.senha_telnet):
            return Response({
                'error': 'Credenciais padrão não configuradas. Configure em Configurações > Conexão ou desmarque "Usar credenciais padrão".',
                'coletados': 0,
                'erros': [],
            }, status=400)
        usuario = (cfg_olt.usuario_telnet or '').strip()
        senha = cfg_olt.senha_telnet or ''
        senha_enable = (cfg_olt.senha_enable_telnet or '').strip() or None
    else:
        usuario = (data.get('usuario') or data.get('username') or '').strip()
        senha = data.get('senha') or data.get('password') or ''
        senha_enable = (data.get('senha_enable') or '').strip() or None
        if not usuario:
            return Response({'error': 'Usuário é obrigatório', 'coletados': 0, 'erros': []}, status=400)
        if not senha:
            return Response({'error': 'Senha é obrigatória', 'coletados': 0, 'erros': []}, status=400)
    olts = list(Equipamento.objects.filter(
        categoria='OLT',
        monitorar=True
    ).exclude(ip__isnull=True).exclude(ip='').values('id', 'nome', 'ip', 'marca'))

    from services.olt_telnet_collector import coletar_onu_via_telnet

    coletados = 0
    erros = []
    for eq in olts:
        ip = (eq.get('ip') or '').strip()
        if not ip:
            continue
        marca = (eq.get('marca') or '').strip() or None
        _, _, comando_transceiver = _obter_comandos_olt(cfg_olt, marca)
        try:
            r = coletar_onu_via_telnet(
                host=ip,
                username=usuario,
                password=senha,
                enable_password=senha_enable,
                comando_transceiver=comando_transceiver,
                incluir_transceiver=True,
            )
            equip = Equipamento.objects.get(pk=eq['id'])
            transceiver = r.get('transceiver_por_porta')
            onu_total = onu_online = onu_offline = None
            if transceiver:
                onu_total = sum((t.get('total') or 0) for t in transceiver) or None
                onu_online = sum((t.get('working') or 0) for t in transceiver) or None
                if onu_total is not None and onu_online is not None:
                    onu_offline = max(0, onu_total - onu_online)
            DadosOlt.objects.create(
                equipamento=equip,
                onu_total=onu_total,
                onu_online=onu_online,
                onu_offline=onu_offline,
                transceiver_por_porta=transceiver,
                saida_raw=r.get('saida_raw'),
                erro=r.get('erro'),
            )
            coletados += 1
        except Exception as e:
            logger.exception("[COLETAR_OLT] Erro em %s: %s", eq.get('nome'), e)
            erros.append(f"{eq.get('nome')}: {e}")

    return Response({'coletados': coletados, 'erros': erros})


@api_view(['GET', 'POST'])
@permission_classes([IsAuthenticated])
@csrf_exempt
def config_alertas(request):
    """GET: retorna telegram_bot_token e telegram_chat_id (mascarado). POST: atualiza (staff)."""
    ok, err = _check_staff(request)
    if not ok:
        return err

    if request.method == 'GET':
        from .telegram_notify import get_last_telegram_error
        cfg = ConfiguracaoAlertas.objects.first()
        if not cfg:
            return Response({
                'telegram_bot_token': '',
                'telegram_chat_id': '',
                'last_telegram_error': get_last_telegram_error(),
            })
        return Response({
            'telegram_bot_token': cfg.telegram_bot_token or '',
            'telegram_chat_id': cfg.telegram_chat_id or '',
            'last_telegram_error': get_last_telegram_error(),
        })

    data = request.data
    token = (data.get('telegram_bot_token') or '').strip()
    chat_id = (data.get('telegram_chat_id') or '').strip()

    cfg = ConfiguracaoAlertas.objects.first()
    if not cfg:
        cfg = ConfiguracaoAlertas.objects.create()
    cfg.telegram_bot_token = token
    cfg.telegram_chat_id = chat_id
    cfg.save()
    return Response({
        'telegram_bot_token': cfg.telegram_bot_token or '',
        'telegram_chat_id': cfg.telegram_chat_id or '',
    })


@api_view(['POST'])
@permission_classes([IsAuthenticated])
@csrf_exempt
def config_alertas_test(request):
    """Envia uma mensagem de teste para o Telegram usando a configuração atual (apenas staff)."""
    ok, err = _check_staff(request)
    if not ok:
        return err
    from .telegram_notify import send_telegram_message, get_last_telegram_error
    msg = "🧪 TESTE – Alerta Telegram ReachCLI\n\nSe você recebeu esta mensagem, a configuração de bot e chat está correta."
    sucesso = send_telegram_message(msg)
    if sucesso:
        return Response({'ok': True})
    return Response(
        {'ok': False, 'error': get_last_telegram_error() or 'Falha ao enviar mensagem de teste.'},
        status=500,
    )


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def config_alertas_status(request):
    """Retorna último erro de envio Telegram (para modal sutil). Qualquer usuário autenticado."""
    from .telegram_notify import get_last_telegram_error
    return Response({'last_telegram_error': get_last_telegram_error()})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
@csrf_exempt
def config_alertas_clear_error(request):
    """Limpa o último erro de envio Telegram (ex.: ao fechar o modal)."""
    from .telegram_notify import clear_last_telegram_error
    clear_last_telegram_error()
    return Response({'ok': True})


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def config_usuarios_list(request):
    """Lista usuários (id, username, is_staff). Apenas staff."""
    ok, err = _check_staff(request)
    if not ok:
        return err
    users = User.objects.values('id', 'username', 'is_staff').order_by('username')
    return Response(list(users))


@api_view(['POST'])
@permission_classes([IsAuthenticated])
@csrf_exempt
def config_usuarios_create(request):
    """Cria usuário. Body: username, password, is_staff."""
    ok, err = _check_staff(request)
    if not ok:
        return err
    data = request.data
    username = (data.get('username') or '').strip()
    password = data.get('password') or ''
    if not username:
        return Response({'error': 'Username é obrigatório'}, status=400)
    if User.objects.filter(username=username).exists():
        return Response({'error': 'Usuário já existe'}, status=400)
    if len(password) < 4:
        return Response({'error': 'Senha deve ter no mínimo 4 caracteres'}, status=400)
    user = User(username=username, is_staff=bool(data.get('is_staff', False)))
    user.set_password(password)
    user.save()
    return Response({'id': user.id, 'username': user.username, 'is_staff': user.is_staff})


@api_view(['PUT', 'DELETE'])
@permission_classes([IsAuthenticated])
@csrf_exempt
def config_usuarios_detail(request, pk):
    """PUT: atualiza usuário (username, password opcional, is_staff). DELETE: remove usuário."""
    ok, err = _check_staff(request)
    if not ok:
        return err
    try:
        user = User.objects.get(pk=pk)
    except User.DoesNotExist:
        return Response({'error': 'Usuário não encontrado'}, status=404)

    if request.user.id == user.id and request.method == 'DELETE':
        return Response({'error': 'Você não pode excluir a si mesmo'}, status=400)

    if request.method == 'DELETE':
        user.delete()
        return Response({'success': True})

    data = request.data
    if 'username' in data and data['username']:
        user.username = str(data['username']).strip()[:150]
    if 'password' in data and data['password']:
        user.set_password(data['password'])
    if 'is_staff' in data:
        user.is_staff = bool(data['is_staff'])
    user.save()
    return Response({'id': user.id, 'username': user.username, 'is_staff': user.is_staff})


# ============================================================
# APIs ALERTAS
# ============================================================

def _criterios_defaults():
    """Retorna lista de critérios; cria registros padrão se não existirem."""
    tipos = [
        ('latencia', 100.0, 200.0, 0, 500),
        ('cpu', 70.0, 90.0, 0, 100),
        ('temperatura', 60.0, 80.0, 0, 100),
        ('memoria', 80.0, 95.0, 0, 100),
        ('offline', None, None, None, None),
        ('olt_temperatura_pon', 60.0, 80.0, 0, 100),  # Acima: alerta (temp PON °C)
        ('olt_pon_offline', None, None, None, None),   # PON Up→Down: só ativo
        ('olt_tx_power', -27.0, -30.0, -40, 0),       # Abaixo: alerta (dBm)
    ]
    for tipo, laranja, vermelho, vmin, vmax in tipos:
        CriterioAlerta.objects.get_or_create(
            tipo_metrica=tipo,
            defaults={
                'limite_laranja': laranja,
                'limite_vermelho': vermelho,
                'valor_minimo': vmin,
                'valor_maximo': vmax,
                'ativo': True,
            }
        )
    return list(CriterioAlerta.objects.order_by('tipo_metrica').values(
        'id', 'tipo_metrica', 'limite_laranja', 'limite_vermelho',
        'valor_minimo', 'valor_maximo', 'ativo'
    ))


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def api_alertas_list(request):
    """
    Lista apenas alertas ainda relevantes para a tela de Alertas:
    - erros (laranja/vermelho) ou
    - info dos últimos 1 min (ex.: voltou online).

    Também evita duplicidade na tela: se existir mais de um alerta do mesmo
    tipo_metrica para o mesmo equipamento, mantém APENAS o mais recente.
    """
    try:
        limite = min(500, max(10, int(request.GET.get('limite', 100))))
    except (TypeError, ValueError):
        limite = 100

    um_minuto_atras = timezone.now() - timedelta(minutes=1)
    qs = Alerta.objects.select_related('equipamento').filter(
        Q(severidade__in=['laranja', 'vermelho']) |
        Q(severidade='info', criado_em__gte=um_minuto_atras)
    ).filter(equipamento__operacao='ATIVO').order_by('-criado_em')[:limite]

    # 1) Deduplicar por (equipamento_id, tipo_metrica), mantendo apenas o mais recente
    vistos = set()
    dedup = []
    for a in qs:
        chave = (a.equipamento_id, a.tipo_metrica)
        if chave in vistos:
            continue
        vistos.add(chave)
        dedup.append(a)

    # 2) Regra de prioridade SNMP vs métricas:
    #    - Se existir alerta de CPU/TEMPERATURA/MEMÓRIA para um equipamento,
    #      isso significa que a coleta SNMP funcionou, então NÃO faz sentido
    #      mostrar também um alerta de snmp_falha para o mesmo equipamento.
    METRICAS_TELEMETRIA = {'cpu', 'temperatura', 'memoria'}
    equips_com_metricas = {
        a.equipamento_id
        for a in dedup
        if a.tipo_metrica in METRICAS_TELEMETRIA
    }

    equips_com_online = {
        a.equipamento_id
        for a in dedup
        if a.tipo_metrica == 'online'
    }

    out = []
    for a in dedup:
        # Se existe alerta ONLINE para o equipamento, esconder o OFFLINE
        if a.tipo_metrica == 'offline' and a.equipamento_id in equips_com_online:
            continue
        # Se há métricas SNMP válidas (cpu/temp/mem) para o equipamento,
        # escondemos o alerta de snmp_falha desse mesmo equipamento.
        if a.tipo_metrica == 'snmp_falha' and a.equipamento_id in equips_com_metricas:
            continue

        ultima_atualizacao = a.atualizado_em if getattr(a, 'atualizado_em', None) else a.criado_em
        out.append({
            'id': a.id,
            'equipamento_id': a.equipamento_id,
            'equipamento_nome': a.equipamento.nome if a.equipamento else None,
            'equipamento_ip': a.equipamento.ip if a.equipamento else None,
            'tipo_metrica': a.tipo_metrica,
            'severidade': a.severidade,
            'mensagem': a.mensagem,
            'valor_atual': a.valor_atual,
            'criado_em': a.criado_em.isoformat() if a.criado_em else None,
            'atualizado_em': ultima_atualizacao.isoformat() if ultima_atualizacao else None,
        })

    # Ordenar: ONLINE, OFFLINE e RESOLVIDO no topo (mais recente primeiro);
    # alertas de ATENÇÃO (laranja/vermelho) sempre embaixo.
    status_list = [o for o in out if (o.get('tipo_metrica') or '') in ('online', 'offline', 'resolvido')]
    atencao_list = [o for o in out if (o.get('tipo_metrica') or '') not in ('online', 'offline', 'resolvido')]
    status_list.sort(key=lambda x: x.get('criado_em') or '', reverse=True)
    atencao_list.sort(key=lambda x: x.get('criado_em') or '', reverse=True)
    out = status_list + atencao_list

    return Response(out)


@api_view(['GET', 'POST'])
@permission_classes([IsAuthenticated])
def api_alertas_criterios(request):
    """GET: lista critérios de alerta (cria defaults se vazio). POST: atualiza critérios (staff)."""
    if request.method == 'GET':
        _criterios_defaults()
        criterios = list(CriterioAlerta.objects.order_by('tipo_metrica').values(
            'id', 'tipo_metrica', 'limite_laranja', 'limite_vermelho',
            'valor_minimo', 'valor_maximo', 'ativo'
        ))
        return Response(criterios)

    ok, err = _check_staff(request)
    if not ok:
        return err

    data = request.data
    if isinstance(data, list):
        for item in data:
            tipo = item.get('tipo_metrica')
            if not tipo:
                continue
            obj = CriterioAlerta.objects.filter(tipo_metrica=tipo).first()
            if not obj:
                obj = CriterioAlerta(tipo_metrica=tipo)
            if 'limite_laranja' in item:
                obj.limite_laranja = item['limite_laranja'] if item['limite_laranja'] is not None else None
            if 'limite_vermelho' in item:
                obj.limite_vermelho = item['limite_vermelho'] if item['limite_vermelho'] is not None else None
            if 'valor_minimo' in item:
                obj.valor_minimo = item['valor_minimo'] if item['valor_minimo'] is not None else None
            if 'valor_maximo' in item:
                obj.valor_maximo = item['valor_maximo'] if item['valor_maximo'] is not None else None
            if 'ativo' in item:
                obj.ativo = bool(item['ativo'])
            obj.save()
        criterios = list(CriterioAlerta.objects.order_by('tipo_metrica').values(
            'id', 'tipo_metrica', 'limite_laranja', 'limite_vermelho',
            'valor_minimo', 'valor_maximo', 'ativo'
        ))
        return Response(criterios)

    # POST com um único objeto
    tipo = data.get('tipo_metrica')
    if not tipo:
        return Response({'error': 'tipo_metrica é obrigatório'}, status=400)
    obj = CriterioAlerta.objects.filter(tipo_metrica=tipo).first()
    if not obj:
        obj = CriterioAlerta(tipo_metrica=tipo)
    if 'limite_laranja' in data:
        obj.limite_laranja = data['limite_laranja'] if data['limite_laranja'] is not None else None
    if 'limite_vermelho' in data:
        obj.limite_vermelho = data['limite_vermelho'] if data['limite_vermelho'] is not None else None
    if 'valor_minimo' in data:
        obj.valor_minimo = data['valor_minimo'] if data['valor_minimo'] is not None else None
    if 'valor_maximo' in data:
        obj.valor_maximo = data['valor_maximo'] if data['valor_maximo'] is not None else None
    if 'ativo' in data:
        obj.ativo = bool(data['ativo'])
    obj.save()
    return Response({
        'id': obj.id, 'tipo_metrica': obj.tipo_metrica,
        'limite_laranja': obj.limite_laranja, 'limite_vermelho': obj.limite_vermelho,
        'valor_minimo': obj.valor_minimo, 'valor_maximo': obj.valor_maximo, 'ativo': obj.ativo,
    })


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def api_relatorios_alertas(request):
    """Log de alertas para Relatórios, com filtros: data_inicio, data_fim, equipamento_id, tipo_metrica."""
    qs = Alerta.objects.select_related('equipamento').order_by('-criado_em')

    data_inicio = request.GET.get('data_inicio')
    data_fim = request.GET.get('data_fim')
    if data_inicio:
        try:
            dt = datetime.strptime(data_inicio, '%Y-%m-%d')
            qs = qs.filter(criado_em__date__gte=dt.date())
        except (ValueError, TypeError):
            pass
    if data_fim:
        try:
            dt = datetime.strptime(data_fim, '%Y-%m-%d')
            qs = qs.filter(criado_em__date__lte=dt.date())
        except (ValueError, TypeError):
            pass

    equipamento_id = _safe_int_id(request.GET.get('equipamento_id'))
    if equipamento_id is not None:
        qs = qs.filter(equipamento_id=equipamento_id)

    tipo_metrica = request.GET.get('tipo_metrica')
    if tipo_metrica:
        qs = qs.filter(tipo_metrica=tipo_metrica)

    try:
        limite = min(2000, max(50, int(request.GET.get('limite', 500))))
    except (TypeError, ValueError):
        limite = 500
    qs = qs[:limite]

    out = []
    for a in qs:
        out.append({
            'id': a.id,
            'equipamento_id': a.equipamento_id,
            'equipamento_nome': a.equipamento.nome if a.equipamento else None,
            'equipamento_ip': a.equipamento.ip if a.equipamento else None,
            'tipo_metrica': a.tipo_metrica,
            'severidade': a.severidade,
            'mensagem': a.mensagem,
            'valor_atual': a.valor_atual,
            'criado_em': a.criado_em.isoformat() if a.criado_em else None,
        })
    return Response(out)
