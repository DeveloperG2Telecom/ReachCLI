"""
Serviço de coleta de dados SNMP - pysnmp 7.x
Usa API assíncrona do pysnmp com wrapper síncrono
"""

import asyncio
import logging
from typing import Dict, Any, List, Optional

logger = logging.getLogger(__name__)


class SNMPCollector:
    """Coletor SNMP compatível com pysnmp 7.x"""
    
    COMMUNITY = "VERIFICA"
    
    # OIDs padrão
    OID_UPTIME = '1.3.6.1.2.1.1.3.0'           # sysUpTime
    OID_CPU = '1.3.6.1.2.1.25.3.3.1.2.1'       # hrProcessorLoad
    OID_TEMP = '1.3.6.1.4.1.14988.1.1.3.10.0'  # MikroTik temperature
    OID_MEM_TOTAL = '1.3.6.1.2.1.25.2.3.1.5.65536'  # hrStorageSize
    OID_MEM_USED = '1.3.6.1.2.1.25.2.3.1.6.65536'   # hrStorageUsed
    
    # OIDs Central de Monitoramento (VOLT Tecnologia - MIB 296)
    # Base: 1.3.6.1.4.1.57072 (volt = enterprises 57072)
    # voltInfo ::= { volt 1 } = 1.3.6.1.4.1.57072.1
    # product  ::= { voltInfo 1 } = 1.3.6.1.4.1.57072.1.1
    # control  ::= { voltInfo 3 } = 1.3.6.1.4.1.57072.1.3
    VOLT_BASE = '1.3.6.1.4.1.57072'
    VOLT_INFO = f'{VOLT_BASE}.1'  # voltInfo
    VOLT_PRODUCT = f'{VOLT_INFO}.1'  # product = voltInfo.1
    VOLT_CONTROL = f'{VOLT_INFO}.3'  # control = voltInfo.3
    
    # Product OIDs (todos terminam com .0)
    OID_VOLT_NAME = f'{VOLT_PRODUCT}.1.0'        # name
    OID_VOLT_VERSION = f'{VOLT_PRODUCT}.2.0'     # version
    OID_VOLT_DATE = f'{VOLT_PRODUCT}.3.0'        # date
    
    # Control OIDs (todos terminam com .0 conforme descoberto no walk)
    OID_VOLT_STATUS_ALARME = f'{VOLT_CONTROL}.8.0'      # statusalarme
    OID_VOLT_TEMPERATURA = f'{VOLT_CONTROL}.9.0'        # temperatura
    OID_VOLT_SENSOR_TEMP = f'{VOLT_CONTROL}.10.0'      # sensortemperatura
    OID_VOLT_SENSOR_UMIDADE = f'{VOLT_CONTROL}.11.0'    # sensorumidade
    OID_VOLT_VOLTAGEM_ENTRADA = f'{VOLT_CONTROL}.12.0'  # voltagementrada
    OID_VOLT_VOLTAGEM_BATERIA = f'{VOLT_CONTROL}.13.0'  # voltagembateria ⚡ CORRIGIDO!
    OID_VOLT_STATUS_AC = f'{VOLT_CONTROL}.14.0'         # statusac
    OID_VOLT_STATUS_SENSOR1 = f'{VOLT_CONTROL}.15.0'    # statussensor1
    OID_VOLT_STATUS_SENSOR2 = f'{VOLT_CONTROL}.16.0'    # statussensor2
    OID_VOLT_STATUS_SENSOR3 = f'{VOLT_CONTROL}.17.0'    # statussensor3
    OID_VOLT_STATUS_SENSOR4 = f'{VOLT_CONTROL}.18.0'    # statussensor4
    OID_VOLT_STATUS_SENSOR5 = f'{VOLT_CONTROL}.19.0'    # statussensor5
    OID_VOLT_STATUS_SENSOR6 = f'{VOLT_CONTROL}.20.0'   # statussensor6
    OID_VOLT_CONTADOR_SENSOR1 = f'{VOLT_CONTROL}.21.0'  # contadorsensor1
    OID_VOLT_CONTADOR_SENSOR2 = f'{VOLT_CONTROL}.22.0'  # contadorsensor2
    OID_VOLT_CONTADOR_SENSOR3 = f'{VOLT_CONTROL}.23.0'  # contadorsensor3
    OID_VOLT_CONTADOR_SENSOR4 = f'{VOLT_CONTROL}.24.0'  # contadorsensor4
    OID_VOLT_CONTADOR_SENSOR5 = f'{VOLT_CONTROL}.25.0'  # contadorsensor5
    OID_VOLT_CONTADOR_SENSOR6 = f'{VOLT_CONTROL}.26.0'  # contadorsensor6
    OID_VOLT_STATUS_RELE1 = f'{VOLT_CONTROL}.27.0'      # statusrele1
    OID_VOLT_STATUS_RELE2 = f'{VOLT_CONTROL}.28.0'      # statusrele2
    OID_VOLT_STATUS_RELE3 = f'{VOLT_CONTROL}.29.0'      # statusrele3
    OID_VOLT_STATUS_RELE4 = f'{VOLT_CONTROL}.30.0'      # statusrele4
    OID_VOLT_STATUS_RELE5 = f'{VOLT_CONTROL}.31.0'      # statusrele5
    OID_VOLT_STATUS_RELE6 = f'{VOLT_CONTROL}.32.0'       # statusrele6
    OID_VOLT_STATUS_SIRENE = f'{VOLT_CONTROL}.33.0'      # statussirene

    # OLT VSOL / Fiberhome (GEPON-OLT-COMMON-MIB)
    # Performance: 1.3.6.1.4.1.5875.800.3.8 = ftthPerformance, .6.1 = utilization
    OID_OLT_CPU = '1.3.6.1.4.1.5875.800.3.8.6.1.1'           # cpuUtilization
    OID_OLT_MEM = '1.3.6.1.4.1.5875.800.3.8.6.1.2'           # memUtilization
    OID_OLT_TEMP = '1.3.6.1.4.1.5875.800.3.8.6.1.3'          # currentTemperature
    # authOnuList (3.10.1.1): slot(2), pon(3), onuid(4), type(5), ip(6), name(7), snLoid(8), snPwd(9), mac(10), onuStatus(11), swVer(12), hwVer(13), fwVer(14)
    OID_OLT_ONU_STATUS = '1.3.6.1.4.1.5875.800.3.10.1.1.11'   # onuStatus: 0=offline, 1=online (alguns firmware: 2=dying gasp)
    OID_OLT_ONU_STATUS_BASE = '1.3.6.1.4.1.5875.800.3.10.1.1.11'

    def __init__(self, community: str = None, timeout: float = 5.0, debug: bool = False):
        self.community = community or self.COMMUNITY
        self.timeout = timeout
        self.debug = debug
    
    def coletar_dados(self, ip: str) -> Dict[str, Any]:
        """Coleta dados SNMP de um equipamento (wrapper síncrono)"""
        try:
            # Criar novo event loop para esta thread
            loop = asyncio.new_event_loop()
            asyncio.set_event_loop(loop)
            try:
                resultado = loop.run_until_complete(
                    asyncio.wait_for(self._coletar_async(ip), timeout=self.timeout + 2)
                )
            finally:
                # Cancelar tasks pendentes antes de fechar o loop
                pending = asyncio.all_tasks(loop)
                for task in pending:
                    task.cancel()
                # Aguardar cancelamento
                if pending:
                    loop.run_until_complete(asyncio.gather(*pending, return_exceptions=True))
                loop.close()
            return resultado
        except asyncio.TimeoutError:
            return {'cpu': None, 'temperatura': None, 'memoria': None, 'uptime': None}
        except Exception as e:
            return {'cpu': None, 'temperatura': None, 'memoria': None, 'uptime': None}
    
    async def _coletar_async(self, ip: str) -> Dict[str, Any]:
        """Coleta assíncrona de dados SNMP"""
        from pysnmp.hlapi.v3arch.asyncio import (
            get_cmd, SnmpEngine, CommunityData, 
            UdpTransportTarget, ContextData, ObjectType, ObjectIdentity
        )
        
        resultado = {'cpu': None, 'temperatura': None, 'memoria': None, 'uptime': None}
        
        try:
            engine = SnmpEngine()
            
            # Primeiro testar uptime para verificar se SNMP responde
            uptime_val = await self._get_oid_async(
                engine, ip, self.OID_UPTIME
            )
            
            if uptime_val is None:
                if self.debug:
                    logger.debug("[SNMP] %s: Sem resposta SNMP", ip)
                return resultado
            
            resultado['uptime'] = self._formatar_uptime(uptime_val)
            if self.debug:
                logger.debug("[SNMP] %s: Uptime = %s", ip, resultado['uptime'])
            
            # Coletar CPU
            cpu_val = await self._get_oid_async(engine, ip, self.OID_CPU)
            if cpu_val is not None and 0 <= cpu_val <= 100:
                resultado['cpu'] = float(cpu_val)
            
            # Coletar Temperatura (MikroTik)
            temp_val = await self._get_oid_async(engine, ip, self.OID_TEMP)
            if temp_val is not None and temp_val > 0:
                # MikroTik retorna em décimos de grau
                resultado['temperatura'] = round(temp_val / 10.0, 1) if temp_val >= 100 else float(temp_val)
            
            # Coletar Memória
            mem_total = await self._get_oid_async(engine, ip, self.OID_MEM_TOTAL)
            mem_used = await self._get_oid_async(engine, ip, self.OID_MEM_USED)
            if mem_total and mem_used and mem_total > 0:
                pct = (mem_used / mem_total) * 100
                if 0 <= pct <= 100:
                    resultado['memoria'] = round(pct, 1)
            
        except Exception as e:
            pass
        
        return resultado
    
    async def _get_oid_async(self, engine, ip: str, oid: str, return_string: bool = False):
        """
        Obtém valor de um OID via SNMP
        return_string=True retorna string, False tenta retornar int
        """
        from pysnmp.hlapi.v3arch.asyncio import (
            get_cmd, CommunityData, UdpTransportTarget, 
            ContextData, ObjectType, ObjectIdentity
        )
        
        try:
            # Criar target com timeout (aumentar retries para equipamentos ENERGIA)
            retries = 2 if self.community == "VERIFIC" else 1
            target = await UdpTransportTarget.create((ip, 161), timeout=self.timeout, retries=retries)
            
            # Executar GET
            error_indication, error_status, error_index, var_binds = await get_cmd(
                engine,
                CommunityData(self.community),
                target,
                ContextData(),
                ObjectType(ObjectIdentity(oid))
            )
            
            if error_indication:
                return None
            
            if error_status:
                return None
            
            # Extrair valor
            for var_bind in var_binds:
                oid_resp, val = var_bind
                val_str = str(val.prettyPrint())
                
                # Verificar se é "noSuchObject" ou similar
                if 'nosuch' in val_str.lower() or 'noinstance' in val_str.lower():
                    return None
                
                if return_string:
                    return val_str.strip()
                
                try:
                    return int(val_str)
                except (ValueError, TypeError):
                    return None
                    
        except asyncio.TimeoutError:
            return None
        except Exception as e:
            return None
        
        return None
    
    def _formatar_uptime(self, ticks: int) -> str:
        """Formata uptime de ticks (centésimos de segundo) para string"""
        if not ticks:
            return None
        
        segundos = ticks // 100
        dias = segundos // 86400
        segundos %= 86400
        horas = segundos // 3600
        segundos %= 3600
        minutos = segundos // 60
        
        partes = []
        if dias > 0:
            partes.append(f"{dias}d")
        if horas > 0:
            partes.append(f"{horas}h")
        partes.append(f"{minutos}m")
        
        return " ".join(partes)
    
    def coletar_dados_central_monitoramento(self, ip: str) -> Dict[str, Any]:
        """
        Coleta dados SNMP específicos da Central de Monitoramento (VOLT Tecnologia)
        Retorna dicionário com todos os dados da central
        """
        try:
            loop = asyncio.new_event_loop()
            asyncio.set_event_loop(loop)
            try:
                resultado = loop.run_until_complete(
                    asyncio.wait_for(self._coletar_central_async(ip), timeout=self.timeout + 5)
                )
            finally:
                pending = asyncio.all_tasks(loop)
                for task in pending:
                    task.cancel()
                if pending:
                    loop.run_until_complete(asyncio.gather(*pending, return_exceptions=True))
                loop.close()
            return resultado
        except asyncio.TimeoutError:
            return self._resultado_central_vazio()
        except Exception as e:
            return self._resultado_central_vazio()
    
    def _resultado_central_vazio(self) -> Dict[str, Any]:
        """Retorna estrutura vazia para dados da central"""
        return {
            'uptime': None,
            'name': None,
            'version': None,
            'date': None,
            'status_alarme': None,
            'temperatura': None,
            'sensor_temperatura': None,
            'sensor_umidade': None,
            'voltagem_entrada': None,
            'voltagem_bateria': None,
            'status_ac': None,
            'status_sensor': [None] * 6,
            'contador_sensor': [None] * 6,
            'status_rele': [None] * 6,
            'status_sirene': None,
        }
    
    async def _coletar_central_async(self, ip: str) -> Dict[str, Any]:
        """Coleta assíncrona de dados da Central de Monitoramento"""
        from pysnmp.hlapi.v3arch.asyncio import (
            get_cmd, SnmpEngine, CommunityData, 
            UdpTransportTarget, ContextData, ObjectType, ObjectIdentity
        )
        
        resultado = self._resultado_central_vazio()
        
        try:
            engine = SnmpEngine()
            
            # Tentar uptime padrão primeiro, mas não bloquear se falhar
            uptime_val = await self._get_oid_async(engine, ip, self.OID_UPTIME)
            if uptime_val is not None:
                resultado['uptime'] = self._formatar_uptime(uptime_val)
            
            # Coletar informações do produto (strings)
            resultado['name'] = await self._get_oid_async(engine, ip, self.OID_VOLT_NAME, return_string=True)
            resultado['version'] = await self._get_oid_async(engine, ip, self.OID_VOLT_VERSION, return_string=True)
            resultado['date'] = await self._get_oid_async(engine, ip, self.OID_VOLT_DATE, return_string=True)
            
            # Coletar dados de controle (inteiros)
            resultado['status_alarme'] = await self._get_oid_async(engine, ip, self.OID_VOLT_STATUS_ALARME)
            resultado['temperatura'] = await self._get_oid_async(engine, ip, self.OID_VOLT_TEMPERATURA)
            resultado['sensor_temperatura'] = await self._get_oid_async(engine, ip, self.OID_VOLT_SENSOR_TEMP)
            resultado['sensor_umidade'] = await self._get_oid_async(engine, ip, self.OID_VOLT_SENSOR_UMIDADE)
            
            # Voltagens (dividir por 10 para converter de dezenas para volts)
            voltagem_entrada_raw = await self._get_oid_async(engine, ip, self.OID_VOLT_VOLTAGEM_ENTRADA)
            resultado['voltagem_entrada'] = voltagem_entrada_raw / 10.0 if voltagem_entrada_raw is not None else None
            
            voltagem_bateria_raw = await self._get_oid_async(engine, ip, self.OID_VOLT_VOLTAGEM_BATERIA)
            resultado['voltagem_bateria'] = voltagem_bateria_raw / 10.0 if voltagem_bateria_raw is not None else None
            
            resultado['status_ac'] = await self._get_oid_async(engine, ip, self.OID_VOLT_STATUS_AC)
            resultado['status_sirene'] = await self._get_oid_async(engine, ip, self.OID_VOLT_STATUS_SIRENE)
            
            # Coletar status dos sensores (1-6)
            sensor_oids = [
                self.OID_VOLT_STATUS_SENSOR1, self.OID_VOLT_STATUS_SENSOR2,
                self.OID_VOLT_STATUS_SENSOR3, self.OID_VOLT_STATUS_SENSOR4,
                self.OID_VOLT_STATUS_SENSOR5, self.OID_VOLT_STATUS_SENSOR6
            ]
            for i, oid in enumerate(sensor_oids):
                resultado['status_sensor'][i] = await self._get_oid_async(engine, ip, oid)
            
            # Coletar contadores dos sensores (1-6)
            contador_oids = [
                self.OID_VOLT_CONTADOR_SENSOR1, self.OID_VOLT_CONTADOR_SENSOR2,
                self.OID_VOLT_CONTADOR_SENSOR3, self.OID_VOLT_CONTADOR_SENSOR4,
                self.OID_VOLT_CONTADOR_SENSOR5, self.OID_VOLT_CONTADOR_SENSOR6
            ]
            for i, oid in enumerate(contador_oids):
                resultado['contador_sensor'][i] = await self._get_oid_async(engine, ip, oid)
            
            # Coletar status dos relés (1-6)
            rele_oids = [
                self.OID_VOLT_STATUS_RELE1, self.OID_VOLT_STATUS_RELE2,
                self.OID_VOLT_STATUS_RELE3, self.OID_VOLT_STATUS_RELE4,
                self.OID_VOLT_STATUS_RELE5, self.OID_VOLT_STATUS_RELE6
            ]
            for i, oid in enumerate(rele_oids):
                resultado['status_rele'][i] = await self._get_oid_async(engine, ip, oid)
            
            
        except Exception as e:
            pass
        
        return resultado

    async def _walk_oid_async(self, engine, ip: str, base_oid: str):
        """
        Faz SNMP walk a partir de base_oid. Retorna lista de valores (int) para cada instância.
        Usa nextCmd em loop até sair da subárvore base_oid.
        """
        from pysnmp.hlapi.v3arch.asyncio import (
            next_cmd, CommunityData, UdpTransportTarget,
            ContextData, ObjectType, ObjectIdentity
        )

        valores = []
        try:
            target = await UdpTransportTarget.create((ip, 161), timeout=self.timeout, retries=1)
            next_oid = base_oid
            max_iter = 5000
            while next_oid and max_iter > 0:
                max_iter -= 1
                error_indication, error_status, error_index, var_binds = await next_cmd(
                    engine,
                    CommunityData(self.community),
                    target,
                    ContextData(),
                    ObjectType(ObjectIdentity(next_oid))
                )
                if error_indication or error_status:
                    break
                if not var_binds:
                    break
                oid_resp, val = var_binds[0]
                oid_str = str(oid_resp)
                if not oid_str.startswith(base_oid):
                    break
                try:
                    v = int(str(val.prettyPrint()))
                    valores.append(v)
                except (ValueError, TypeError):
                    pass
                next_oid = oid_str
            return valores
        except Exception:
            return []

    def coletar_dados_olt(self, ip: str) -> Dict[str, Any]:
        """
        Coleta dados SNMP de uma OLT: CPU, temperatura, memória, uptime (padrão ou OIDs VSOL)
        + walk no OID onuStatus para contar ONUs: loss (0), online (1), dying gasp (2).
        """
        from pysnmp.hlapi.v3arch.asyncio import SnmpEngine

        resultado = self.coletar_dados(ip)
        resultado['onu_total'] = None
        resultado['onu_online'] = None
        resultado['onu_loss'] = None
        resultado['onu_dying_gasp'] = None
        try:
            engine = SnmpEngine()
            loop = asyncio.new_event_loop()
            asyncio.set_event_loop(loop)

            async def _olt_async():
                # Utilização OLT VSOL (CPU, mem, temp) se padrão não veio
                olt_cpu = await self._get_oid_async(engine, ip, self.OID_OLT_CPU)
                olt_mem = await self._get_oid_async(engine, ip, self.OID_OLT_MEM)
                olt_temp = await self._get_oid_async(engine, ip, self.OID_OLT_TEMP)
                valores = await self._walk_oid_async(engine, ip, self.OID_OLT_ONU_STATUS_BASE)
                return olt_cpu, olt_mem, olt_temp, valores

            try:
                olt_cpu, olt_mem, olt_temp, valores = loop.run_until_complete(
                    asyncio.wait_for(_olt_async(), timeout=self.timeout + 5)
                )
            finally:
                pending = asyncio.all_tasks(loop)
                for task in pending:
                    task.cancel()
                if pending:
                    loop.run_until_complete(asyncio.gather(*pending, return_exceptions=True))
                loop.close()

            if resultado.get('cpu') is None and olt_cpu is not None and 0 <= olt_cpu <= 100:
                resultado['cpu'] = float(olt_cpu)
            if resultado.get('memoria') is None and olt_mem is not None and 0 <= olt_mem <= 100:
                resultado['memoria'] = round(float(olt_mem), 1)
            if resultado.get('temperatura') is None and olt_temp is not None and olt_temp > 0:
                resultado['temperatura'] = round(float(olt_temp), 1)

            if valores:
                resultado['onu_total'] = len(valores)
                resultado['onu_online'] = sum(1 for v in valores if v == 1)
                resultado['onu_loss'] = sum(1 for v in valores if v == 0)
                resultado['onu_dying_gasp'] = sum(1 for v in valores if v == 2)
        except asyncio.TimeoutError:
            pass
        except Exception as e:
            if self.debug:
                logger.debug("[SNMP OLT] %s: %s", ip, e)
        return resultado
