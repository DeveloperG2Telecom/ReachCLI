"""
Serviço de teste de conectividade HTTP/HTTPS
Prioriza confiabilidade: retries e timeout adequados.
"""

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry
from typing import Dict, Optional
from urllib3.exceptions import InsecureRequestWarning

# Suprime avisos de SSL não verificado
requests.packages.urllib3.disable_warnings(InsecureRequestWarning)


class HTTPTester:
    """Classe responsável por testar conectividade HTTP/HTTPS em IPs."""
    
    _session = None
    
    @classmethod
    def _get_session(cls):
        """Session reutilizável com retries para maior confiabilidade."""
        if cls._session is None:
            cls._session = requests.Session()
            retries = Retry(total=2, backoff_factor=0.5, status_forcelist=[500, 502, 503, 504])
            adapter = HTTPAdapter(
                pool_connections=20,
                pool_maxsize=20,
                max_retries=retries,
            )
            cls._session.mount('http://', adapter)
            cls._session.mount('https://', adapter)
        return cls._session
    
    def __init__(self, porta: int = 8080, timeout: int = 5, verificar_ssl: bool = False):
        """
        Inicializa o testador HTTP.
        
        Args:
            porta: Porta de destino para os testes
            timeout: Timeout em segundos (padrão 5 para maior confiabilidade)
            verificar_ssl: Se deve verificar certificados SSL
        """
        self.porta = porta
        self.timeout = timeout
        self.verificar_ssl = verificar_ssl
        self.session = self._get_session()
    
    def testar_ip(self, ip: str) -> Dict[str, str]:
        """
        Testa conectividade HTTP e HTTPS para um IP específico.
        
        Args:
            ip: Endereço IPv4 a ser testado
            
        Returns:
            Dicionário com resultados dos testes HTTP e HTTPS
            Formato: {'http': 'resultado', 'https': 'resultado'}
        """
        resultados = {
            'ip': ip,
            'http': None,
            'https': None
        }
        
        # Testa HTTP
        resultados['http'] = self._testar_protocolo(ip, 'http')
        
        # Testa HTTPS
        resultados['https'] = self._testar_protocolo(ip, 'https')
        
        return resultados
    
    def _testar_protocolo(self, ip: str, protocolo: str) -> str:
        """
        Testa um protocolo específico (HTTP ou HTTPS) para um IP.
        
        Args:
            ip: Endereço IPv4
            protocolo: 'http' ou 'https'
            
        Returns:
            String descrevendo o resultado do teste
        """
        url = f"{protocolo}://{ip}:{self.porta}"
        
        try:
            # Usar session para connection pooling (mais rápido)
            resposta = self.session.get(
                url,
                timeout=self.timeout,
                verify=self.verificar_ssl,
                allow_redirects=False
            )
            
            # Sucesso - retorna código HTTP
            return f"OK ({resposta.status_code})"
            
        except requests.exceptions.ConnectTimeout:
            return "Timeout"
            
        except requests.exceptions.ConnectionError as e:
            # Tenta identificar o tipo específico de erro de conexão
            erro_str = str(e).lower()
            if 'refused' in erro_str or 'connection refused' in erro_str:
                return "Conexão recusada"
            elif 'timed out' in erro_str or 'timeout' in erro_str:
                return "Timeout"
            else:
                return "Erro de conexão"
            
        except requests.exceptions.SSLError:
            return "Erro SSL"
            
        except requests.exceptions.Timeout:
            return "Timeout"
            
        except requests.exceptions.TooManyRedirects:
            return "Muitos redirecionamentos"
            
        except Exception as e:
            tipo_erro = type(e).__name__
            return f"Erro: {tipo_erro}"
