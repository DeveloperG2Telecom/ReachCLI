"""Tratamento de exceções para retornar JSON em erros 500 e registrar traceback."""
import logging
import traceback
from django.conf import settings
from rest_framework.views import exception_handler
from rest_framework.response import Response
from rest_framework import status

logger = logging.getLogger(__name__)


def custom_exception_handler(exc, context):
    """
    Handler customizado: registra traceback completo e retorna JSON em 500.
    Útil para diagnosticar erros em APIs.
    """
    response = exception_handler(exc, context)
    if response is None:
        # Exceção não tratada pelo DRF → 500
        tb = traceback.format_exc()
        logger.error("[API 500] %s\n%s", exc, tb)
        data = {
            'error': str(exc),
            'detail': 'Erro interno do servidor. Verifique os logs do Django.',
        }
        if settings.DEBUG:
            data['traceback'] = tb
        return Response(data, status=status.HTTP_500_INTERNAL_SERVER_ERROR)
    return response
