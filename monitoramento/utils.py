"""
Funções utilitárias para o app monitoramento.
Ping ICMP: timeout configurável; modo rápido (1 tentativa) para Realtime/Ping Ordenado.
"""

import subprocess
import platform
import re
import time
from typing import Tuple

# Cache do sistema operacional (não muda durante execução)
_SISTEMA = platform.system().lower()
_IS_WINDOWS = _SISTEMA == 'windows'

# Padrões de regex pré-compilados (mais rápido)
if _IS_WINDOWS:
    _TIMEOUT_PATTERN = re.compile(r'tempo[=<]\s*(\d+)ms', re.IGNORECASE)
    _TIMEOUT_ERROR_PATTERN = re.compile(r'tempo esgotado|timeout|perdido', re.IGNORECASE)
else:
    _TIMEOUT_PATTERN = re.compile(r'time[=<]\s*(\d+(?:\.\d+)?)\s*ms', re.IGNORECASE)
    _TIMEOUT_ERROR_PATTERN = re.compile(r'100% packet loss|timeout', re.IGNORECASE)


TIMEOUT_PING_PADRAO = 10  # segundos para monitoramento confiável (alertas)
TIMEOUT_PING_RAPIDO = 3   # segundos para Realtime/Ping Ordenado (responsividade)
TENTATIVAS_PARA_OFFLINE = 3


def ping_ip(
    ip: str,
    num_pings: int = 1,
    confirmar_offline: bool = True,
    timeout_segundos: float = None,
) -> Tuple[bool, float, float, float]:
    """
    Faz ping ICMP em um IP. Modo rápido (confirmar_offline=False) para telas interativas.

    Args:
        ip: Endereço IPv4
        num_pings: Número de pings por tentativa (1 = mais rápido)
        confirmar_offline: Se True, 3 tentativas antes de offline (lento). False = 1 tentativa.
        timeout_segundos: Timeout por ping em segundos. None = 10 (padrão) ou 3 (modo rápido)

    Returns:
        (sucesso, latencia_media, jitter_ms, perda_pacote_percent)
    """
    if timeout_segundos is None:
        timeout_segundos = TIMEOUT_PING_RAPIDO if not confirmar_offline else TIMEOUT_PING_PADRAO
    timeout_segundos = max(1, min(30, float(timeout_segundos)))
    timeout_ms = int(timeout_segundos * 1000)
    timeout_total = (num_pings * timeout_segundos) + 2

    def _executar_ping_tentativa():
        try:
            if _IS_WINDOWS:
                cmd = ['ping', '-n', str(num_pings), '-w', str(timeout_ms), ip]
            else:
                cmd = ['ping', '-c', str(num_pings), '-W', str(int(timeout_segundos)), ip]
            
            resultado = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=timeout_total,
                encoding='utf-8',
                errors='ignore'
            )
            
            if resultado.returncode != 0:
                return None
            
            saida = resultado.stdout
            latencias = _TIMEOUT_PATTERN.findall(saida)
            if not latencias:
                if _TIMEOUT_ERROR_PATTERN.search(saida):
                    return None
                return None
            
            latencias_float = [float(lat) for lat in latencias if lat]
            if not latencias_float:
                return None
            
            latencia_media = sum(latencias_float) / len(latencias_float)
            jitter = 0.0
            if len(latencias_float) > 1:
                diferencas = [abs(latencias_float[i+1] - latencias_float[i])
                             for i in range(len(latencias_float) - 1)]
                jitter = sum(diferencas) / len(diferencas) if diferencas else 0.0
            total_recebidos = len(latencias_float)
            perda_pacote = ((num_pings - total_recebidos) / num_pings) * 100
            
            return {
                'sucesso': True,
                'latencia': round(latencia_media, 2),
                'jitter': round(jitter, 2),
                'perda_pacote': round(perda_pacote, 2)
            }
            
        except subprocess.TimeoutExpired:
            return None
        except Exception:
            return None
    
    if not confirmar_offline:
        resultado = _executar_ping_tentativa()
        if resultado:
            return (True, resultado['latencia'], resultado['jitter'], resultado['perda_pacote'])
        return (False, None, None, 100.0)
    
    # Modo confiável: só alarmar offline após 3 tentativas
    for tentativa in range(TENTATIVAS_PARA_OFFLINE):
        resultado = _executar_ping_tentativa()
        if resultado:
            return (True, resultado['latencia'], resultado['jitter'], resultado['perda_pacote'])
        if tentativa < TENTATIVAS_PARA_OFFLINE - 1:
            time.sleep(1)  # 1s entre tentativas (reduzido de 3s para melhor UX)
    return (False, None, None, 100.0)
