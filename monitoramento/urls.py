"""
URLs do app monitoramento - SIMPLIFICADO
"""

from django.urls import path, include
from rest_framework.routers import DefaultRouter
from . import views

# Router apenas para CRUD de equipamentos
router = DefaultRouter()
router.register(r'equipamentos', views.EquipamentoViewSet, basename='equipamento')
router.register(r'pops', views.POPViewSet, basename='pop')

urlpatterns = [
    # Páginas web (requerem login via sessão Django)
    path('', views.dashboard, name='dashboard'),
    path('dashboard/', views.dashboard, name='dashboard'),
    path('monitoramento/', views.monitoramento, name='monitoramento'),
    path('telemetria/', views.telemetria, name='telemetria'),
    path('equipamentos/', views.equipamentos, name='equipamentos'),
    path('dados/equipamentos-monitoramento/', views.dados_equipamentos_monitoramento, name='dados-equipamentos-monitoramento'),
    path('dados/equipamentos-lista/', views.dados_equipamentos_lista, name='dados-equipamentos-lista'),
    path('http-https/', views.http_https, name='http_https'),
    path('dns/', views.dns, name='dns'),
    path('teste-snmp/', views.teste_snmp, name='teste_snmp'),
    path('relatorios/', views.relatorios, name='relatorios'),
    path('mapa/', views.mapa, name='mapa'),
    path('alertas/', views.alertas, name='alertas'),
    path('configuracoes/', views.configuracoes, name='configuracoes'),
    
    # Autenticação (ÚNICO acesso ao DB para auth)
    path('login/', views.login_view, name='login'),
    path('logout/', views.logout_view, name='logout'),
    path('api/shutdown/', views.shutdown_view, name='api-shutdown'),
    
    # API auth para React (usuário atual)
    path('api/auth/me/', views.api_auth_me, name='api-auth-me'),
    path('api/versao-banco/', views.api_versao_banco, name='api-versao-banco'),
    
    # APIs REST - CRUD equipamentos (requer auth)
    path('api/', include(router.urls)),
    
    # APIs de monitoramento - SEM verificação de auth no DB
    path('api/monitorar-equipamento/', views.monitorar_equipamento_individual, name='monitorar-equipamento'),
    path('api/monitorar-lote/', views.monitorar_lote, name='monitorar-lote'),  # Ping em lote (mais rápido)
    path('api/mapa-equipamentos/', views.mapa_equipamentos, name='mapa-equipamentos'),
    path('api/recarregar-supabase/', views.recarregar_equipamentos_supabase, name='recarregar-supabase'),  # Recarrega do Supabase
    
    # API de telemetria - SEM verificação de auth no DB
    path('api/telemetria/coletar_todos/', views.coletar_telemetria_todos, name='coletar-telemetria'),
    path('api/telemetria/coletar_individual/', views.coletar_telemetria_individual, name='coletar-telemetria-individual'),
    path('api/telemetria/testar_oid/', views.testar_snmp_oid, name='testar-snmp-oid'),
    path('api/telemetria/testar_walk/', views.testar_snmp_walk, name='testar-snmp-walk'),
    path('api/telemetria/testar_olt_telnet/', views.testar_olt_telnet, name='testar-olt-telnet'),
    path('api/telemetria-energia/', views.telemetria_energia, name='telemetria-energia'),
    
    # APIs HTTP/HTTPS e DNS - SEM verificação de auth no DB
    path('api/testar-http-https/', views.testar_http_https, name='testar-http-https'),
    path('api/testar-dns/', views.testar_dns, name='testar-dns'),
    
    # APIs Dashboard - Usa cache
    path('api/dashboard-stats/', views.dashboard_stats, name='dashboard-stats'),
    path('api/dashboard-overview/', views.dashboard_overview_equipamentos, name='dashboard-overview'),
    path('api/dashboard-olt/', views.dashboard_olt, name='dashboard-olt'),
    path('api/olt/coletar/', views.coletar_olt_telnet, name='coletar-olt-telnet'),
    path('api/dashboard/latencia-historico/', views.latencia_historico, name='latencia-historico'),
    path('api/dashboard-equipamento/<int:pk>/', views.dashboard_equipamento, name='dashboard-equipamento'),
    
    # APIs Alertas
    path('api/alertas/', views.api_alertas_list, name='api-alertas-list'),
    path('api/alertas/criterios/', views.api_alertas_criterios, name='api-alertas-criterios'),
    path('api/relatorios/alertas/', views.api_relatorios_alertas, name='api-relatorios-alertas'),
    
    # APIs Configurações (staff only)
    path('api/config/cores/', views.config_cores, name='config-cores'),
    path('api/config/monitoramento/', views.config_monitoramento, name='config-monitoramento'),
    path('api/config/olt/', views.config_olt, name='config-olt'),
    path('api/config/conexao/', views.config_conexao, name='config-conexao'),
    path('api/config/alertas/', views.config_alertas, name='config-alertas'),
    path('api/config/alertas/test/', views.config_alertas_test, name='config-alertas-test'),
    path('api/config/alertas/status/', views.config_alertas_status, name='config-alertas-status'),
    path('api/config/alertas/clear-error/', views.config_alertas_clear_error, name='config-alertas-clear-error'),
    path('api/config/usuarios/', views.config_usuarios_list, name='config-usuarios-list'),
    path('api/config/usuarios/create/', views.config_usuarios_create, name='config-usuarios-create'),
    path('api/config/usuarios/<int:pk>/', views.config_usuarios_detail, name='config-usuarios-detail'),
]
