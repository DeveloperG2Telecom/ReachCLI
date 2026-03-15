"""
Serializers DRF para o app monitoramento
"""

from rest_framework import serializers
from .models import Equipamento, POP


class POPSerializer(serializers.ModelSerializer):
    """Serializer para POP"""
    equipamentos_count = serializers.SerializerMethodField()

    class Meta:
        model = POP
        fields = ['id', 'nome', 'localizacao', 'latitude', 'longitude', 'criado_em', 'atualizado_em', 'equipamentos_count']
        read_only_fields = ['id', 'criado_em', 'atualizado_em']
        extra_kwargs = {
            'localizacao': {'allow_blank': True, 'allow_null': True, 'required': False, 'default': ''},
            'latitude': {'allow_null': True, 'required': False},
            'longitude': {'allow_null': True, 'required': False},
        }

    def validate(self, data):
        """Converte null em '' para localizacao (CharField não aceita null)."""
        if data.get('localizacao') is None:
            data = {**data, 'localizacao': ''}
        return data

    def get_equipamentos_count(self, obj):
        return getattr(obj, '_equipamentos_count', obj.equipamentos.count())


class EquipamentoSerializer(serializers.ModelSerializer):
    """Serializer para Equipamento"""
    pop_id = serializers.PrimaryKeyRelatedField(
        queryset=POP.objects.all(), required=False, allow_null=True, source='pop'
    )
    pop_nome = serializers.CharField(source='pop.nome', read_only=True)

    class Meta:
        model = Equipamento
        fields = ['id', 'categoria', 'nome', 'ip', 'status_equipamento', 'monitorar', 'snmp', 'modo_acesso',
                  'latitude', 'longitude', 'mac', 'numero_serie', 'versao_software', 'marca', 'modelo',
                  'data_aquisicao', 'operacao', 'usuario_telnet', 'senha_telnet', 'senha_enable_telnet',
                  'pop_id', 'pop_nome', 'criado_em', 'atualizado_em']
        read_only_fields = ['id', 'criado_em', 'atualizado_em', 'pop_nome']

    def validate(self, data):
        inst = self.instance
        status = data.get('status_equipamento')
        ip = data.get('ip')
        operacao = data.get('operacao')
        if self.partial and inst:
            if status is None:
                status = getattr(inst, 'status_equipamento', None)
            if 'ip' not in data:
                ip = getattr(inst, 'ip', None)
            if operacao is None:
                operacao = getattr(inst, 'operacao', 'ATIVO')
        status = status or 'NORMAL'
        operacao = operacao or 'ATIVO'
        ip = (ip or '').strip() if ip is not None else ''
        # Equipamentos inativos não podem ter IP
        if operacao == 'INATIVO' and ip:
            raise serializers.ValidationError({'ip': 'Equipamentos inativos não podem ter IP.'})
        # IP obrigatório exceto para BRIDGE e INATIVO
        if status != 'BRIDGE' and operacao != 'INATIVO' and not ip:
            raise serializers.ValidationError({'ip': 'IP é obrigatório quando o status não é Bridge e a operação não é Inativo.'})
        return data

    def to_representation(self, instance):
        """Adicionar campo ativo sempre como True para compatibilidade"""
        data = super().to_representation(instance)
        data['ativo'] = True  # Sempre True pois não existe no banco
        pop = getattr(instance, 'pop', None)
        data['pop_id'] = pop.id if pop else None
        data['pop_nome'] = pop.nome if pop else None
        return data
