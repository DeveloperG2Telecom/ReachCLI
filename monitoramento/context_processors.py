"""
Context processors para templates (cores do sistema, etc.)
"""

TEMA_DEFAULTS = {
    'cor_cabecalho': '#eb8300',
    'cor_fonte': '#212529',
    'cor_fundo': '#f8f9fa',
}


def configuracao_tema(request):
    """Injeta cores do tema (cabeçalho, fonte, fundo) em todos os templates."""
    from .models import ConfiguracaoSistema
    try:
        cfg = ConfiguracaoSistema.objects.filter(chave='tema').first()
        if cfg:
            return {k: (getattr(cfg, k) or v) for k, v in TEMA_DEFAULTS.items()}
    except Exception:
        pass
    return dict(TEMA_DEFAULTS)
