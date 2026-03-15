"""
Teste de conexão e coleta de dados de ONUs da OLT via Telnet.

Fluxo: login → enable (modo privilegiado) → show onu online (ou comando customizado).
"""

import logging
import re
import socket
import time
from typing import Dict, Any, Optional

logger = logging.getLogger(__name__)


def _extrair_valores_snmpwalk(saida: str) -> list:
    """Extrai da saída do snmpwalk os inteiros 0, 1 ou 2 (loss, online, dying gasp)."""
    valores = []
    for line in saida.splitlines():
        line = line.strip()
        if not line or line.startswith('#'):
            continue
        if '=' in line:
            part = line.split('=', 1)[-1].strip()
        else:
            part = line
        m = re.search(r'(?:INTEGER|Gauge32|Counter32)?\s*:\s*([012])\s*$', part, re.I) or re.search(r'\b([012])\s*$', part)
        if m:
            valores.append(int(m.group(1)))
    return valores


def _contar_onus_show_output(saida: str) -> Optional[int]:
    """
    Conta ONUs na saída de comandos como 'show onu online' ou 'show onu state'.
    Considera linhas com slot/porta/onu (1/1/1), MAC ou padrões típicos de lista de ONU.
    """
    count = 0
    for line in saida.splitlines():
        line = line.strip()
        if not line or len(line) < 3:
            continue
        linha_lower = line.lower()
        if linha_lower.startswith(('show', 'display', '>', '#', 'total', 'onu no', 'no.', 'index')):
            continue
        if re.search(r'\d+\s*/\s*\d+\s*/\s*\d+', line):  # slot/porta/onu (1/1/1)
            count += 1
        elif re.search(r'[0-9a-fA-F]{2}[:\-][0-9a-fA-F]{2}[:\-][0-9a-fA-F]{2}', line):  # MAC
            count += 1
        elif re.search(r'^\s*\d+\s+\d+', line) or re.search(r'^\d+\s+\S+', line):  # número espaço algo
            count += 1
    return count if count > 0 else None


def _parsear_resumo_pon_total_working(saida: str) -> Optional[list]:
    """
    Extrai o resumo do final da saída 'show onu state':
    Formatos suportados:
    - "pon: 1 total: 64 working: 59" (VSOL/ITBS)
    - Variações: pon:1 total:64, PON 1 Total 64 Working 59, etc.
    - Tabela com header PON Total Working
    - Linhas "1/1  64  59" ou "GPON0/1  64  59"
    - Contagem a partir da lista de ONUs (GPON0/1:67 working)
    Retorna lista de dict: {pon, total, working, loss} por porta PON.
    """
    saida = saida.replace('\r\n', '\n').replace('\r', '\n')
    linhas = [l.strip() for l in saida.splitlines() if l.strip()]
    resultado = []

    # Normalizar texto para buscas (todo em uma string para regex em blocos)
    saida_lower = saida.lower()
    saida_compacta = re.sub(r'\s+', ' ', saida_lower)

    # --- Estratégia 0: Múltiplos padrões para "pon X total Y working Z" ---
    # Padrão principal: pon: 1 total: 64 working: 59 (e variações)
    for m in re.finditer(r'pon\s*:?\s*(\d+)\s+total\s*:?\s*(\d+)\s+working\s*:?\s*(\d+)', saida_compacta, re.IGNORECASE):
        pon_num, total, working = m.group(1), int(m.group(2)), int(m.group(3))
        if 0 < total <= 256 and 0 <= working <= total:
            pon = f'0/{pon_num}'
            resultado.append({'pon': pon, 'total': total, 'working': working, 'loss': max(0, total - working)})
    if resultado:
        return resultado

    # Padrão tabela: "1/1  64  59" ou "0/1  64  59" (pon total working)
    for line in reversed(linhas):
        m = re.match(r'^\s*(\d+)/(\d+)\s+(\d+)\s+(\d+)\s*$', line.strip())
        if m:
            slot, port, total, working = m.group(1), m.group(2), int(m.group(3)), int(m.group(4))
            if 0 < total <= 256 and 0 <= working <= total:
                pon = f'{slot}/{port}'
                resultado.insert(0, {'pon': pon, 'total': total, 'working': working, 'loss': max(0, total - working)})
    if resultado:
        return resultado

    # --- Estratégia 0b: Linha por linha, padrões flexíveis (incl. sem "pon" explícito) ---
    for line in linhas:
        line_lower = line.lower().strip()
        m = re.search(r'pon\s*:?\s*(\d+)\s+total\s*:?\s*(\d+)\s+working\s*:?\s*(\d+)', line_lower)
        if m:
            pon_num, total, working = m.group(1), int(m.group(2)), int(m.group(3))
            pon = f'0/{pon_num}'
            loss = max(0, total - working)
            resultado.append({'pon': pon, 'total': total, 'working': working, 'loss': loss})
    if resultado:
        return resultado

    # --- Estratégia 0b2: total e working (buscar nas últimas linhas para evitar falsos positivos) ---
    ultimas_str = ' '.join(linhas[-15:]).lower()
    total_m = re.search(r'total\s*:?\s*(\d+)', ultimas_str)
    working_m = re.search(r'working\s*:?\s*(\d+)', ultimas_str)
    pon_m = re.search(r'pon\s*:?\s*(\d+)', ultimas_str)
    if total_m and working_m:
        total = int(total_m.group(1))
        working = int(working_m.group(1))
        if 0 < total <= 256 and 0 <= working <= total:
            pon = f'0/{pon_m.group(1)}' if pon_m else '0/1'
            return [{'pon': pon, 'total': total, 'working': working, 'loss': max(0, total - working)}]

    # --- Estratégia 0c: Extrair da lista de ONUs (GPON0/1:67 ... working) ---
    por_porta = {}
    for line in linhas:
        line_lower = line.lower()
        mobj = re.search(r'gpon\s*(\d+)/(\d+)\s*:\s*(\d+)', line_lower)
        if mobj:
            slot, port = mobj.group(1), mobj.group(2)
            porta = f'{slot}/{port}'
            if porta not in por_porta:
                por_porta[porta] = {'total': 0, 'working': 0}
            por_porta[porta]['total'] += 1
            if re.search(r'\bworking\b', line_lower):
                por_porta[porta]['working'] += 1
    if por_porta:
        for porta in sorted(por_porta.keys()):
            p = por_porta[porta]
            total = p['total']
            working = p.get('working', total)
            resultado.append({'pon': porta, 'total': total, 'working': working, 'loss': max(0, total - working)})
        return resultado

    if not linhas:
        return None

    # Priorizar as últimas linhas (resumo costuma estar no final)
    ultimas = linhas[-50:] if len(linhas) > 50 else linhas

    # Estratégia 1: Encontrar header e mapear colunas por nome
    header_idx = -1
    col_pon = 0
    col_total = -1
    col_working = -1
    col_online = -1
    col_offline = -1
    col_loss = -1

    for i, line in enumerate(ultimas):
        linha_lower = line.lower().strip()
        cols_header = re.split(r'\s+', linha_lower)
        if not cols_header:
            continue
        # Header contém "pon" e ("total" ou "working" ou "online")
        if 'pon' in linha_lower and any(x in linha_lower for x in ['total', 'working', 'online']):
            header_idx = i
            for j, c in enumerate(cols_header):
                c = c.strip(':|')
                if c == 'pon' or c == 'port':
                    col_pon = j
                elif c == 'total':
                    col_total = j
                elif c == 'working':
                    col_working = j
                elif c == 'online':
                    col_online = j
                elif c == 'offline':
                    col_offline = j
                elif c == 'loss':
                    col_loss = j
            break

    if header_idx >= 0:
        for line in ultimas[header_idx + 1:]:
            parts = re.split(r'\s+', line.strip(), maxsplit=10)
            if len(parts) < 2:
                continue
            if not re.match(r'^\d+/\d+$', parts[0].strip()):
                continue
            pon = parts[0].strip()
            nums = []
            for p in parts[1:]:
                try:
                    nums.append(int(p))
                except (ValueError, TypeError):
                    break
            if len(nums) < 2:
                continue
            idx_total = (col_total - 1) if col_total > 0 else 0
            idx_working = idx_offline = -1
            if col_working > 0 and (col_working - 1) < len(nums):
                idx_working = col_working - 1
            elif col_online > 0 and (col_online - 1) < len(nums):
                idx_working = col_online - 1
            elif len(nums) >= 2:
                idx_working = 1
            if col_offline > 0 and (col_offline - 1) < len(nums):
                idx_offline = col_offline - 1
            elif col_loss > 0 and (col_loss - 1) < len(nums):
                idx_offline = col_loss - 1
            total = nums[idx_total] if 0 <= idx_total < len(nums) else nums[0]
            working = nums[idx_working] if idx_working >= 0 and idx_working < len(nums) else total
            loss = nums[idx_offline] if idx_offline >= 0 and idx_offline < len(nums) else max(0, total - working)
            resultado.append({'pon': pon, 'total': total, 'working': working, 'loss': loss})
        if resultado:
            return resultado

    # Estratégia 2: Linhas com padrão pon + 2 ou mais inteiros (prioridade: fim da saída)
    for line in reversed(ultimas):
        line = line.strip()
        m = re.match(r'^(\d+/\d+)\s+(\d+)\s+(\d+)(?:\s+(\d+))?\s*$', line)
        if m:
            pon, n1, n2 = m.group(1), int(m.group(2)), int(m.group(3))
            n3 = int(m.group(4)) if m.group(4) else None
            total = n1
            working = n2
            loss = n3 if n3 is not None else (n1 - n2)
            resultado.insert(0, {'pon': pon, 'total': total, 'working': working, 'loss': max(0, loss)})

    # Estratégia 3: Buscar em toda a saída (fallback)
    if not resultado:
        for line in reversed(linhas):
            line = line.strip()
            m = re.match(r'^(\d+/\d+)\s+(\d+)\s+(\d+)(?:\s+(\d+))?\s*$', line)
            if m:
                pon, n1, n2 = m.group(1), int(m.group(2)), int(m.group(3))
                n3 = int(m.group(4)) if m.group(4) else None
                total = n1
                working = n2
                loss = n3 if n3 is not None else (n1 - n2)
                resultado.insert(0, {'pon': pon, 'total': total, 'working': working, 'loss': max(0, loss)})

    return list(resultado) if resultado else None


def _parsear_optical_transceiver(saida: str) -> Optional[list]:
    """
    Extrai da saída 'show pon optical transceiver all' (VSOL/ITBS):
    Tabela: pon | Temperature(C) | Voltage(V) | TxBias(mA) | TxPower(dBm) [| RxPower(dBm)]
    Separador: -------------------------------------------
    Dados: 1  50.844  3.266  13.664  6.653  [-15.2]
    Suporta 5 ou 6 colunas; RxPower opcional (algumas OLTs).
    Retorna lista de dict por porta PON. Número de itens = num_portas_pon da OLT (1, 4 ou 8).
    """
    saida = saida.replace('\r\n', '\n').replace('\r', '\n')
    linhas = [l.strip() for l in saida.splitlines() if l.strip()]
    resultado = []
    apos_separador = False

    for line in linhas:
        linha_lower = line.lower()
        if re.match(r'^-+$', line.strip()):
            apos_separador = True
            continue
        if 'temperature' in linha_lower or 'txpower' in linha_lower or ('pon' in linha_lower and 'temp' in linha_lower):
            apos_separador = True
            continue
        if 'pon' in linha_lower and 'voltage' not in linha_lower and 'temp' not in linha_lower:
            apos_separador = True
            continue
        parts = re.split(r'\s+', line.strip())
        if len(parts) < 5:
            continue
        if not re.match(r'^\d+$', parts[0]):
            continue
        try:
            temp = float(parts[1].replace(',', '.'))
            voltage = float(parts[2].replace(',', '.'))
            tx_bias = float(parts[3].replace(',', '.'))
            tx_power = float(parts[4].replace(',', '.'))
            rx_power = None
            if len(parts) >= 6:
                try:
                    rx_power = round(float(parts[5].replace(',', '.')), 3)
                    if not (-50 < rx_power < 50):
                        rx_power = None
                except (ValueError, TypeError):
                    pass
            if -50 < temp < 100 and -50 < tx_power < 50:
                item = {
                    'pon': f'0/{parts[0]}',
                    'temperatura': round(temp, 2),
                    'voltage': round(voltage, 3),
                    'tx_bias': round(tx_bias, 3),
                    'tx_power': round(tx_power, 3),
                }
                if rx_power is not None:
                    item['rx_power'] = rx_power
                resultado.append(item)
        except (ValueError, TypeError, IndexError):
            continue
    return resultado if resultado else None


def _parsear_interface_state(saida: str) -> Optional[str]:
    """
    Extrai da saída 'show interface gpon 0/X' a linha: gpon0/X current state : Up ou Down.
    Retorna 'Up', 'Down' ou None se não encontrar.
    """
    saida_lower = saida.lower()
    m = re.search(r'current\s+state\s*:?\s*(up|down)', saida_lower)
    return m.group(1).capitalize() if m else None


def _parsear_onus_por_porta(saida: str) -> list:
    """
    Extrai ONUs por porta PON da saída de 'show onu state' ou similar.
    Retorna lista de dict: {porta, onu_id, status, linha}
    portas agrupadas (ex: 1/1, 1/2) com contagem de online/offline.
    """
    resultado = []
    linha_num = 0
    for line in saida.splitlines():
        line = line.strip()
        linha_num += 1
        if not line or len(line) < 4:
            continue
        linha_lower = line.lower()
        if linha_lower.startswith(('show', 'display', '>', '#', 'command')):
            continue
        # Padrão slot/porta/onu (1/1/1, 1/1/1:1, gpon-onu_1/1/1:1)
        m = re.search(r'(\d+)\s*/\s*(\d+)\s*/\s*(\d+)(?::(\d+))?', line)
        if m:
            slot, port, onu, sub = m.group(1), m.group(2), m.group(3), m.group(4)
            porta = f'{slot}/{port}'
            onu_id = f'{slot}/{port}/{onu}' + (f':{sub}' if sub else '')
            status = 'unknown'
            if any(x in linha_lower for x in ['enable', 'online', 'ok', 'working', 'up']):
                status = 'online'
            elif any(x in linha_lower for x in ['disable', 'offline', 'loss', 'down']):
                status = 'offline'
            elif any(x in linha_lower for x in ['dying', 'gasp']):
                status = 'dying_gasp'
            resultado.append({'porta': porta, 'onu_id': onu_id, 'status': status, 'linha': line})
    return resultado


def coletar_onu_via_telnet(
    host: str,
    username: str,
    password: str,
    port: int = 23,
    timeout: float = 15.0,
    enable_password: Optional[str] = None,
    comando: Optional[str] = None,
    comando_transceiver: Optional[str] = None,
    snmp_community: str = 'VERIFICA',
    apenas_conectar: bool = False,
    incluir_transceiver: bool = False,
) -> Dict[str, Any]:
    """
    Conecta na OLT via Telnet: login → enable → configure terminal → show pon optical transceiver all.
    Extrai temperatura, tensão, TxBias e TxPower de cada porta PON.

    Args:
        host: IP ou hostname da OLT
        username: Usuário Telnet
        password: Senha Telnet (e enable, se enable_password não informado)
        port: Porta Telnet (padrão 23)
        timeout: Timeout em segundos
        enable_password: Senha do enable (opcional; usa password se não informado)
        comando: Comando a executar após enable (padrão: "show onu online")
        snmp_community: Usado se comando for snmpwalk
        apenas_conectar: Se True, apenas testa a conexão

    Returns:
        dict com: conexao_ok, erro, saida_raw, transceiver_por_porta (pon, temperatura, voltage, tx_bias, tx_power)
    """
    resultado = {
        'onu_total': None,
        'onu_online': None,
        'onu_loss': None,
        'onu_dying_gasp': None,
        'erro': None,
        'conexao_ok': None,
        'detalhe': None,
        'saida_raw': None,
        'transceiver_por_porta': None,
        'saida_transceiver_raw': None,
    }

    if not host or not username:
        resultado['erro'] = 'Host e usuário são obrigatórios.'
        return resultado
    if not password:
        resultado['erro'] = 'Senha é obrigatória para Telnet.'
        return resultado

    try:
        import telnetlib
    except ImportError:
        # Python 3.13+ removeu telnetlib; usar socket para teste de conexão
        if apenas_conectar:
            try:
                sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                sock.settimeout(timeout or 15)
                sock.connect((host, port))
                sock.close()
                resultado['conexao_ok'] = True
                resultado['detalhe'] = f'Conexão Telnet OK em {host}:{port}'
                resultado['erro'] = None
            except Exception as e:
                resultado['erro'] = f'Conexão falhou: {e}'
                resultado['conexao_ok'] = False
            return resultado
        resultado['erro'] = 'Módulo telnetlib não disponível (Python 3.13+). Use apenas o teste de conexão ou atualize o sistema.'
        return resultado

    tn = None
    try:
        tn = telnetlib.Telnet(host, port, timeout=int(timeout or 15))

        if apenas_conectar:
            resultado['conexao_ok'] = True
            resultado['detalhe'] = f'Conexão Telnet OK em {host}:{port}'
            resultado['erro'] = None
            return resultado

        # Aguardar prompt de login (comum em OLTs: "login:", "Login:", "Username:")
        idx, _, text = tn.expect([rb'[Ll]ogin\s*:?\s*', rb'[Uu]ser\s*name\s*:?\s*', rb'>', rb'#'], timeout=10)
        tn.write(username.encode('ascii', errors='replace') + b'\n')

        # Aguardar prompt de senha
        idx, _, text = tn.expect([rb'[Pp]assword\s*:?\s*', rb'>', rb'#'], timeout=10)
        if idx != 0:
            resultado['erro'] = 'Não encontrou prompt de senha. A OLT pode usar outro fluxo de login.'
            return resultado
        tn.write(password.encode('ascii', errors='replace') + b'\n')

        time.sleep(0.5)
        saida_pre = tn.read_very_eager().decode('utf-8', errors='replace')
        if 'denied' in saida_pre.lower() or 'fail' in saida_pre.lower() or 'incorrect' in saida_pre.lower():
            resultado['erro'] = 'Usuário ou senha incorretos.'
            return resultado

        # Enable (modo privilegiado) - muitas OLTs exigem isso antes de comandos
        time.sleep(0.3)
        tn.write(b'enable\n')
        time.sleep(0.5)
        out_en = tn.read_very_eager().decode('utf-8', errors='replace')
        if 'password' in out_en.lower() or 'senha' in out_en.lower() or ':' in out_en:
            senha_en = (enable_password or password) or ''
            tn.write(senha_en.encode('ascii', errors='replace') + b'\n')
            time.sleep(0.5)

        # Configure terminal (exigido por algumas OLTs após o enable)
        time.sleep(0.3)
        tn.write(b'configure terminal\n')
        time.sleep(0.5)
        tn.read_very_eager()

        # Executar comando transceiver (dados por porta PON: temp, dBm, etc)
        cmd_trans = (comando_transceiver or 'show pon optical transceiver all').strip()
        time.sleep(0.3)
        tn.write((cmd_trans + '\n').encode('ascii', errors='replace'))
        time.sleep(2)
        saida = tn.read_very_eager().decode('utf-8', errors='replace')
        time.sleep(2)
        saida += tn.read_very_eager().decode('utf-8', errors='replace')
        time.sleep(1)
        saida += tn.read_very_eager().decode('utf-8', errors='replace')

        resultado['saida_raw'] = saida.strip() or None
        resultado['conexao_ok'] = True

        # Extrair dados do transceiver óptico por porta PON
        # O número de linhas retornadas = num_portas_pon (OLTs podem ter 1, 4 ou 8 portas)
        transceiver = _parsear_optical_transceiver(saida)
        if transceiver:
            resultado['transceiver_por_porta'] = transceiver
            resultado['num_portas_pon'] = len(transceiver)
            resultado['erro'] = None

            # Para cada PON descoberta, executar "show interface gpon 0/X" e extrair current state (Up/Down)
            for item in transceiver:
                pon = item.get('pon', '')
                if not pon or '/' not in pon:
                    continue
                try:
                    time.sleep(0.3)
                    cmd_if = f'show interface gpon {pon}\n'
                    tn.write(cmd_if.encode('ascii', errors='replace'))
                    time.sleep(2)
                    saida_if = tn.read_very_eager().decode('utf-8', errors='replace')
                    state = _parsear_interface_state(saida_if)
                    item['interface_state'] = state if state else '-'
                except Exception as ex:
                    logger.debug("[OLT Telnet] Erro ao obter interface gpon %s: %s", pon, ex)
                    item['interface_state'] = '-'
        else:
            resultado['detalhe'] = 'Comando executado. Veja a saída abaixo.'

        return resultado

    except socket.timeout:
        resultado['erro'] = f'Timeout ao conectar em {host}:{port}. Verifique IP, porta e firewall.'
        resultado['conexao_ok'] = False
        return resultado
    except (ConnectionRefusedError, socket.gaierror, OSError) as e:
        resultado['erro'] = f'Conexão falhou ({host}:{port}): {e}. Verifique se o Telnet está habilitado na OLT.'
        resultado['conexao_ok'] = False
        resultado['detalhe'] = type(e).__name__
        return resultado
    except Exception as e:
        logger.exception('[OLT Telnet] %s: %s', host, e)
        resultado['erro'] = f'{type(e).__name__}: {e}'
        resultado['conexao_ok'] = False
        return resultado
    finally:
        if tn:
            try:
                tn.close()
            except Exception:
                pass
