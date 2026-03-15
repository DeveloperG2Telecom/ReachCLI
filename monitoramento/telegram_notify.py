"""
Envio de notificações para o Telegram quando alertas são criados.
Mensagens prontas; em caso de erro, o último erro fica disponível para exibir em modal sutil.
"""
import logging
import threading

logger = logging.getLogger(__name__)

# Último erro de envio (para exibir em modal no frontend). Thread-safe.
_last_telegram_error = None
_lock = threading.Lock()


def get_last_telegram_error():
    with _lock:
        return _last_telegram_error


def set_last_telegram_error(msg):
    global _last_telegram_error
    with _lock:
        _last_telegram_error = msg
    if msg:
        logger.warning("[TELEGRAM] Erro armazenado para exibição: %s", msg)


def clear_last_telegram_error():
    global _last_telegram_error
    with _lock:
        _last_telegram_error = None


def send_telegram_message(mensagem):
    """
    Envia mensagem ao Telegram usando token e chat_id salvos em ConfiguracaoAlertas.
    Retorna True se enviou com sucesso, False caso contrário (e armazena o erro para modal).
    """
    try:
        from .models import ConfiguracaoAlertas
        import requests
    except ImportError:
        set_last_telegram_error("Módulo requests não disponível")
        return False

    cfg = ConfiguracaoAlertas.objects.first()
    if not cfg or not (cfg.telegram_bot_token and cfg.telegram_chat_id):
        return True  # Não configurado = não é erro, só não envia

    url = f"https://api.telegram.org/bot{cfg.telegram_bot_token}/sendMessage"
    payload = {
        "chat_id": cfg.telegram_chat_id,
        "text": mensagem,
        "disable_web_page_preview": True,
    }
    try:
        r = requests.post(url, json=payload, timeout=10)
        if r.status_code == 200:
            data = r.json()
            if data.get("ok"):
                clear_last_telegram_error()
                return True
            set_last_telegram_error(data.get("description", "Resposta inválida do Telegram"))
            return False
        set_last_telegram_error(f"Telegram retornou HTTP {r.status_code}")
        return False
    except requests.exceptions.Timeout:
        set_last_telegram_error("Timeout ao enviar para o Telegram")
        return False
    except requests.exceptions.RequestException as e:
        set_last_telegram_error(f"Erro de rede: {str(e)[:80]}")
        return False
    except Exception as e:
        set_last_telegram_error(f"Erro ao enviar: {str(e)[:80]}")
        return False
