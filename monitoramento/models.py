"""
Modelos Django para o sistema de monitoramento
"""

from django.db import models
from django.core.validators import validate_ipv4_address
from django.core.exceptions import ValidationError


class POP(models.Model):
    """Ponto de Presença - localização física onde equipamentos podem estar"""
    nome = models.CharField(max_length=100)
    localizacao = models.CharField(max_length=255, blank=True, help_text='Endereço ou descrição da localização')
    latitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    longitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    criado_em = models.DateTimeField(auto_now_add=True)
    atualizado_em = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'pops'
        ordering = ['nome']
        verbose_name = 'POP'
        verbose_name_plural = 'POPs'

    def __str__(self):
        return self.nome


class Equipamento(models.Model):
    """Modelo para representar um equipamento de rede"""
    
    CATEGORIA_CHOICES = [
        ('CONCENTRADOR', 'CONCENTRADOR'),
        ('ENERGIA', 'ENERGIA'),
        ('MIKROTIK', 'MIKROTIK'),
        ('OLT', 'OLT'),
        ('RADIO', 'RADIO'),
        ('SERVIDOR', 'SERVIDOR'),
        ('OUTROS', 'OUTROS'),
    ]
    
    OPERACAO_CHOICES = [
        ('ATIVO', 'Ativo'),
        ('INATIVO', 'Inativo'),
        ('MANUTENCAO', 'Em Manutenção'),
        ('RESERVA', 'Reserva'),
    ]

    STATUS_EQUIPAMENTO_CHOICES = [
        ('NORMAL', 'Normal'),
        ('BRIDGE', 'Bridge'),
    ]

    MODO_ACESSO_CHOICES = [
        ('', '—'),
        ('SSH', 'SSH'),
        ('WEB', 'Web'),
        ('WINBOX', 'Winbox'),
        ('TELNET', 'Telnet'),
        ('SFTP', 'SFTP'),
    ]

    categoria = models.CharField(max_length=50, choices=CATEGORIA_CHOICES, null=True, blank=True)
    nome = models.CharField(max_length=255)
    # IP obrigatório exceto quando status_equipamento = BRIDGE
    ip = models.CharField(max_length=45, unique=True, null=True, blank=True)
    status_equipamento = models.CharField(
        max_length=20, choices=STATUS_EQUIPAMENTO_CHOICES, default='NORMAL',
        help_text='Bridge: IP não obrigatório'
    )
    monitorar = models.BooleanField(default=True, help_text='Incluir no monitoramento')
    snmp = models.BooleanField(default=True, help_text='Coletar dados SNMP (telemetria)')
    modo_acesso = models.CharField(
        max_length=20, choices=MODO_ACESSO_CHOICES, null=True, blank=True
    )
    latitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    longitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    
    # Credenciais Telnet (para OLT com modo_acesso=TELNET)
    usuario_telnet = models.CharField(max_length=100, null=True, blank=True)
    senha_telnet = models.CharField(max_length=100, null=True, blank=True)
    senha_enable_telnet = models.CharField(max_length=100, null=True, blank=True, help_text='Senha do enable (modo admin)')
    # Novos campos de identificação do equipamento
    mac = models.CharField(max_length=17, null=True, blank=True, help_text='Endereço MAC (formato: XX:XX:XX:XX:XX:XX)')
    numero_serie = models.CharField(max_length=100, null=True, blank=True, db_column='ns', help_text='Número de série')
    versao_software = models.CharField(max_length=50, null=True, blank=True, help_text='Versão do firmware/software')
    marca = models.CharField(max_length=100, null=True, blank=True, help_text='Fabricante do equipamento')
    modelo = models.CharField(max_length=100, null=True, blank=True, help_text='Modelo do equipamento')
    data_aquisicao = models.DateField(null=True, blank=True, help_text='Data de aquisição do equipamento')
    operacao = models.CharField(max_length=20, choices=OPERACAO_CHOICES, default='ATIVO', help_text='Status operacional')
    pop = models.ForeignKey('POP', on_delete=models.SET_NULL, null=True, blank=True, related_name='equipamentos', help_text='POP (opcional)')
    
    # AJUSTE: Usar created_at e updated_at para corresponder ao banco
    criado_em = models.DateTimeField(null=True, blank=True, db_column='created_at')
    atualizado_em = models.DateTimeField(null=True, blank=True, db_column='updated_at')
    
    class Meta:
        db_table = 'equipamentos'
        ordering = ['categoria', 'nome']
        verbose_name = 'Equipamento'
        verbose_name_plural = 'Equipamentos'
        indexes = [
            models.Index(fields=['ip']),
            models.Index(fields=['categoria']),
            # Removido índice de 'ativo' pois não existe no banco
        ]
        # Não gerenciar automaticamente - o banco já tem created_at/updated_at
        managed = True
    
    def __str__(self):
        return f"{self.nome} ({self.ip or '—'})"
    
    def clean(self):
        """Validação: IP obrigatório exceto para BRIDGE; INATIVO não pode ter IP"""
        if self.operacao == 'INATIVO' and (self.ip or '').strip():
            raise ValidationError({'ip': 'Equipamentos inativos não podem ter IP.'})
        if self.status_equipamento != 'BRIDGE' and self.operacao != 'INATIVO' and not (self.ip or '').strip():
            raise ValidationError({'ip': 'IP é obrigatório quando o status não é Bridge e a operação não é Inativo.'})
    
    def save(self, *args, **kwargs):
        # Não chamar full_clean para evitar problemas com campos do banco
        # self.full_clean()
        super().save(*args, **kwargs)
    
    @property
    def ativo(self):
        """Propriedade para compatibilidade - sempre retorna True"""
        return True


class Telemetria(models.Model):
    """Modelo para armazenar dados de telemetria dos equipamentos"""
    
    equipamento = models.ForeignKey(
        Equipamento,
        on_delete=models.CASCADE,
        related_name='telemetrias'
    )
    
    # Dados SNMP
    cpu = models.FloatField(null=True, blank=True, help_text='Percentual de uso de CPU')
    temperatura = models.FloatField(null=True, blank=True, help_text='Temperatura em graus Celsius')
    memoria = models.FloatField(null=True, blank=True, help_text='Percentual de uso de memória')
    uptime = models.CharField(max_length=100, null=True, blank=True, help_text='Tempo de atividade')
    
    # Dados de Ping
    latencia = models.FloatField(null=True, blank=True, help_text='Latência média em ms')
    jitter = models.FloatField(null=True, blank=True, help_text='Jitter em ms')
    perda_pacote = models.FloatField(null=True, blank=True, help_text='Percentual de perda de pacotes')
    
    # Dados específicos da Central de Monitoramento (JSON)
    # Armazena: status_alarme, sensor_temperatura, sensor_umidade, voltagem_entrada,
    # voltagem_bateria, status_ac, status_sensor[], contador_sensor[], status_rele[], status_sirene
    dados_central = models.JSONField(null=True, blank=True, help_text='Dados específicos da Central de Monitoramento')
    
    # Status
    status_snmp = models.CharField(
        max_length=20,
        choices=[('OK', 'OK'), ('SEM SNMP', 'SEM SNMP')],
        default='SEM SNMP'
    )
    
    # Timestamps
    coletado_em = models.DateTimeField(auto_now_add=True)
    
    class Meta:
        db_table = 'telemetria'
        ordering = ['-coletado_em']
        verbose_name = 'Telemetria'
        verbose_name_plural = 'Telemetrias'
        indexes = [
            models.Index(fields=['equipamento', '-coletado_em']),
            models.Index(fields=['coletado_em']),
            models.Index(fields=['status_snmp']),
        ]
    
    def __str__(self):
        return f"Telemetria {self.equipamento.nome} - {self.coletado_em}"


class MonitoramentoHistorico(models.Model):
    """Modelo para histórico de monitoramento (ping, HTTP/HTTPS)"""
    
    equipamento = models.ForeignKey(
        Equipamento,
        on_delete=models.CASCADE,
        related_name='historico_monitoramento'
    )
    
    status = models.CharField(
        max_length=20,
        choices=[
            ('Online', 'Online'),
            ('Offline', 'Offline'),
            ('Desconhecido', 'Desconhecido'),
        ],
        default='Desconhecido'
    )
    
    latencia = models.FloatField(null=True, blank=True)
    
    http_status = models.CharField(max_length=100, null=True, blank=True)
    https_status = models.CharField(max_length=100, null=True, blank=True)
    
    verificado_em = models.DateTimeField(auto_now_add=True)
    
    class Meta:
        db_table = 'monitoramento_historico'
        ordering = ['-verificado_em']
        verbose_name = 'Histórico de Monitoramento'
        verbose_name_plural = 'Histórico de Monitoramento'
        indexes = [
            models.Index(fields=['equipamento', '-verificado_em']),
            models.Index(fields=['status']),
            models.Index(fields=['verificado_em']),
        ]
    
    def __str__(self):
        return f"Monitoramento {self.equipamento.nome} - {self.status} - {self.verificado_em}"


class MonitoramentoPingBuffer(models.Model):
    """
    Buffer local de pings antes de salvar no histórico principal.
    A cada 3 pings por equipamento, os registros são migrados para MonitoramentoHistorico.
    """
    equipamento = models.ForeignKey(
        Equipamento,
        on_delete=models.CASCADE,
        related_name='ping_buffer'
    )
    status = models.CharField(max_length=20, default='Desconhecido')
    latencia = models.FloatField(null=True, blank=True)
    verificado_em = models.DateTimeField(auto_now_add=True)
    ordem = models.PositiveSmallIntegerField(default=1)  # 1, 2 ou 3

    class Meta:
        db_table = 'monitoramento_ping_buffer'
        ordering = ['equipamento', 'ordem']
        indexes = [models.Index(fields=['equipamento'])]
        verbose_name = 'Buffer de Ping'
        verbose_name_plural = 'Buffer de Pings'

    def __str__(self):
        return f"Buffer Ping {self.equipamento.nome} #{self.ordem}"


class TelemetriaBuffer(models.Model):
    """
    Buffer local de telemetrias antes de salvar no banco principal.
    A cada 3 coletas por equipamento, os registros são migrados para Telemetria.
    """
    equipamento = models.ForeignKey(
        Equipamento,
        on_delete=models.CASCADE,
        related_name='telemetria_buffer'
    )
    cpu = models.FloatField(null=True, blank=True)
    temperatura = models.FloatField(null=True, blank=True)
    memoria = models.FloatField(null=True, blank=True)
    uptime = models.CharField(max_length=100, null=True, blank=True)
    status_snmp = models.CharField(max_length=20, default='SEM SNMP')
    dados_central = models.JSONField(null=True, blank=True)
    coletado_em = models.DateTimeField(auto_now_add=True)
    ordem = models.PositiveSmallIntegerField(default=1)  # 1, 2 ou 3

    class Meta:
        db_table = 'telemetria_buffer'
        ordering = ['equipamento', 'ordem']
        indexes = [models.Index(fields=['equipamento'])]
        verbose_name = 'Buffer de Telemetria'
        verbose_name_plural = 'Buffer de Telemetrias'

    def __str__(self):
        return f"Buffer Telemetria {self.equipamento.nome} #{self.ordem}"


class ConfiguracaoSistema(models.Model):
    """Configurações visuais e tema do sistema (cores). Singleton por chave."""
    chave = models.CharField(max_length=50, unique=True)
    cor_cabecalho = models.CharField(max_length=20, default='#eb8300')
    cor_fonte = models.CharField(max_length=20, default='#212529')
    cor_fundo = models.CharField(max_length=20, default='#f8f9fa')
    atualizado_em = models.DateTimeField(auto_now=True)
    # Desconto de latência (ms): subtraído do ping exibido. Ex.: ping 8ms, desconto 6 → exibe 2ms.
    desconto_latencia_ms = models.PositiveIntegerField(default=0, null=True, blank=True)

    class Meta:
        db_table = 'configuracao_sistema'
        verbose_name = 'Configuração do Sistema'
        verbose_name_plural = 'Configurações do Sistema'

    def __str__(self):
        return self.chave


class CriterioAlerta(models.Model):
    """Critérios de alerta: limites laranja/vermelho, mínimo/máximo por tipo de métrica (global)."""
    TIPO_METRICA_CHOICES = [
        ('latencia', 'Latência (ms)'),
        ('cpu', 'CPU (%)'),
        ('temperatura', 'Temperatura (°C)'),
        ('memoria', 'Memória (%)'),
        ('offline', 'Equipamento Offline'),
        ('olt_temperatura_pon', 'OLT – Temperatura PON (°C)'),
        ('olt_pon_offline', 'OLT – PON Up→Down'),
        ('olt_tx_power', 'OLT – Potência TX (dBm)'),
    ]
    tipo_metrica = models.CharField(max_length=30, choices=TIPO_METRICA_CHOICES, unique=True)
    # Acima destes valores = alerta (para latência, CPU, temp, memória: valor > limite_laranja = laranja, > limite_vermelho = vermelho)
    limite_laranja = models.FloatField(null=True, blank=True, help_text='Acima: alerta laranja (atenção)')
    limite_vermelho = models.FloatField(null=True, blank=True, help_text='Acima: alerta vermelho (crítico)')
    # Opcional: faixa válida (mínimo/máximo) para exibição ou validação
    valor_minimo = models.FloatField(null=True, blank=True, help_text='Valor mínimo esperado (opcional)')
    valor_maximo = models.FloatField(null=True, blank=True, help_text='Valor máximo esperado (opcional)')
    ativo = models.BooleanField(default=True)
    atualizado_em = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'criterio_alerta'
        ordering = ['tipo_metrica']
        verbose_name = 'Critério de Alerta'
        verbose_name_plural = 'Critérios de Alerta'

    def __str__(self):
        return f"{self.get_tipo_metrica_display()} (laranja≥{self.limite_laranja}, vermelho≥{self.limite_vermelho})"


class Alerta(models.Model):
    """Registro de alarme acionado (ping, telemetria ou regra)."""
    SEVERIDADE_CHOICES = [
        ('info', 'Info'),
        ('laranja', 'Alerta (atenção)'),
        ('vermelho', 'Crítico'),
    ]
    equipamento = models.ForeignKey(
        Equipamento,
        on_delete=models.CASCADE,
        related_name='alertas',
        null=True,
        blank=True,
        help_text='Equipamento relacionado (pode ser null para alerta global)',
    )
    tipo_metrica = models.CharField(max_length=30)  # latencia, cpu, temperatura, memoria, offline
    severidade = models.CharField(max_length=20, choices=SEVERIDADE_CHOICES, default='laranja')
    mensagem = models.CharField(max_length=500)
    valor_atual = models.FloatField(null=True, blank=True, help_text='Valor que disparou o alerta')
    criado_em = models.DateTimeField(auto_now_add=True)
    atualizado_em = models.DateTimeField(auto_now=True, null=True, blank=True, help_text='Última vez que o sistema atualizou este alerta')

    class Meta:
        db_table = 'alerta'
        ordering = ['-criado_em']
        verbose_name = 'Alerta'
        verbose_name_plural = 'Alertas'
        indexes = [
            models.Index(fields=['-criado_em']),
            models.Index(fields=['equipamento', '-criado_em']),
            models.Index(fields=['severidade']),
        ]

    def __str__(self):
        eq = self.equipamento.nome if self.equipamento else 'Sistema'
        return f"{eq} – {self.mensagem} ({self.criado_em})"


class ConfiguracaoConexao(models.Model):
    """
    Configuração de conexão padrão do sistema: community SNMP.
    Singleton (uma única instância). Usado pela telemetria para solicitações SNMP.
    """
    snmp_community_padrao = models.CharField(
        max_length=128,
        default='VERIFICA',
        blank=True,
        help_text='Community SNMP padrão para consultas (telemetria e demais coletas)'
    )
    atualizado_em = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'configuracao_conexao'
        verbose_name = 'Configuração de Conexão'
        verbose_name_plural = 'Configurações de Conexão'

    def __str__(self):
        return 'Configuração de Conexão'


class ConfiguracaoOlt(models.Model):
    """Configuração OLT Telnet/SSH: comandos, limites de alarme e credenciais para coleta automática. Singleton."""
    usuario_telnet = models.CharField(
        max_length=100, null=True, blank=True,
        help_text='Usuário Telnet para coleta automática (usado em todas as OLTs junto com a telemetria)'
    )
    senha_telnet = models.CharField(
        max_length=100, null=True, blank=True,
        help_text='Senha Telnet para coleta automática'
    )
    senha_enable_telnet = models.CharField(
        max_length=100, null=True, blank=True,
        help_text='Senha do enable para coleta automática (opcional)'
    )
    usuario_ssh = models.CharField(
        max_length=100, null=True, blank=True,
        help_text='Usuário SSH padrão para acesso às OLTs'
    )
    senha_ssh = models.CharField(
        max_length=100, null=True, blank=True,
        help_text='Senha SSH padrão para acesso às OLTs'
    )
    comando_pon_online = models.CharField(
        max_length=200, default='show onu online',
        help_text='Comando Telnet para listar ONUs online'
    )
    comando_pon_offline = models.CharField(
        max_length=200, default='show onu state',
        help_text='Comando Telnet para listar PON total/working'
    )
    comando_transceiver = models.CharField(
        max_length=200, default='show pon optical transceiver all',
        help_text='Comando Telnet para temperatura e dBm por porta PON'
    )
    comandos_por_marca = models.JSONField(
        null=True, blank=True,
        help_text='Comandos por marca OLT: {"ZTE": {...}, "VSOL": {...}, "HUAWEI": {...}, "NOKIA": {...}}'
    )
    limite_dbm_alerta = models.FloatField(
        default=-27, null=True, blank=True,
        help_text='dBm abaixo deste valor gera alarme (ex: -27 = alarmar se < -27 dBm)'
    )
    limite_temp_pon_alerta = models.FloatField(
        default=60, null=True, blank=True,
        help_text='Temperatura (°C) da PON acima deste valor gera alarme'
    )
    atualizado_em = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'configuracao_olt'
        verbose_name = 'Configuração OLT'
        verbose_name_plural = 'Configurações OLT'

    def __str__(self):
        return 'Configuração OLT'


class DadosOlt(models.Model):
    """Dados coletados via Telnet de OLTs para exibição no dashboard."""
    equipamento = models.ForeignKey(
        Equipamento,
        on_delete=models.CASCADE,
        related_name='dados_olt'
    )
    onu_total = models.IntegerField(null=True, blank=True)
    onu_online = models.IntegerField(null=True, blank=True)
    onu_offline = models.IntegerField(null=True, blank=True)
    transceiver_por_porta = models.JSONField(
        null=True, blank=True,
        help_text='Lista com pon, temperatura, tx_power, interface_state por porta'
    )
    saida_raw = models.TextField(null=True, blank=True)
    erro = models.CharField(max_length=500, null=True, blank=True)
    coletado_em = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'dados_olt'
        ordering = ['-coletado_em']
        verbose_name = 'Dados OLT'
        verbose_name_plural = 'Dados OLT'
        indexes = [
            models.Index(fields=['equipamento', '-coletado_em']),
        ]


class ConfiguracaoAlertas(models.Model):
    """Configuração de notificações (ex.: Telegram). Singleton: uma única instância."""
    telegram_bot_token = models.CharField(
        max_length=255, blank=True, default='',
        help_text='Token do bot do Telegram (obtido com @BotFather)'
    )
    telegram_chat_id = models.CharField(
        max_length=100, blank=True, default='',
        help_text='ID do chat/canal ou grupo para onde enviar os alertas'
    )
    atualizado_em = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'configuracao_alertas'
        verbose_name = 'Configuração de Alertas'
        verbose_name_plural = 'Configurações de Alertas'

    def __str__(self):
        return 'Configuração de Alertas (Telegram)'


class VersaoBanco(models.Model):
    """
    Versionamento do banco de equipamentos.
    Incrementa quando equipamentos são criados, atualizados ou deletados.
    Singleton: uma única linha (id=1).
    """
    versao = models.PositiveBigIntegerField(default=1)
    atualizado_em = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'versao_banco'
        verbose_name = 'Versão do Banco'
        verbose_name_plural = 'Versões do Banco'

    def __str__(self):
        return f'v{self.versao}'
