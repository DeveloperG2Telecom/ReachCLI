"""
Admin Django para o app monitoramento
"""

from django.contrib import admin
from .models import Equipamento, Telemetria, MonitoramentoHistorico


@admin.register(Equipamento)
class EquipamentoAdmin(admin.ModelAdmin):
    # AJUSTE: Removido 'ativo' pois não existe no banco
    list_display = ['nome', 'ip', 'categoria', 'criado_em', 'atualizado_em']
    list_filter = ['categoria', 'criado_em']
    search_fields = ['nome', 'ip', 'categoria']
    readonly_fields = ['criado_em', 'atualizado_em']
    # Removido list_editable de 'ativo' pois não existe no banco
    
    fieldsets = (
        ('Informações Básicas', {
            'fields': ('nome', 'ip', 'categoria')  # Removido 'ativo'
        }),
        ('Localização', {
            'fields': ('latitude', 'longitude'),
            'classes': ('collapse',)
        }),
        ('Timestamps', {
            'fields': ('criado_em', 'atualizado_em'),
            'classes': ('collapse',)
        }),
    )


@admin.register(Telemetria)
class TelemetriaAdmin(admin.ModelAdmin):
    list_display = ['equipamento', 'cpu', 'temperatura', 'memoria', 'latencia', 'status_snmp', 'coletado_em']
    list_filter = ['status_snmp', 'coletado_em', 'equipamento__categoria']
    search_fields = ['equipamento__nome', 'equipamento__ip']
    readonly_fields = ['coletado_em']
    date_hierarchy = 'coletado_em'
    
    fieldsets = (
        ('Equipamento', {
            'fields': ('equipamento', 'status_snmp')
        }),
        ('Dados SNMP', {
            'fields': ('cpu', 'temperatura', 'memoria', 'uptime')
        }),
        ('Dados de Rede', {
            'fields': ('latencia', 'jitter', 'perda_pacote')
        }),
        ('Timestamp', {
            'fields': ('coletado_em',)
        }),
    )


@admin.register(MonitoramentoHistorico)
class MonitoramentoHistoricoAdmin(admin.ModelAdmin):
    list_display = ['equipamento', 'status', 'latencia', 'http_status', 'https_status', 'verificado_em']
    list_filter = ['status', 'verificado_em', 'equipamento__categoria']
    search_fields = ['equipamento__nome', 'equipamento__ip']
    readonly_fields = ['verificado_em']
    date_hierarchy = 'verificado_em'
