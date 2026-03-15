#!/usr/bin/env python
"""
Teste rápido de conexão com o banco e carregamento de dados.
Execute na raiz do projeto: py test_conexao_banco.py
"""
import os
import sys
from pathlib import Path

# Garantir que o projeto está no path
ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
os.chdir(ROOT)

# Carregar .env antes de tudo
from dotenv import load_dotenv
load_dotenv()

def main():
    print("=" * 60)
    print("  TESTE DE CONEXÃO E DADOS - ReachCLI")
    print("=" * 60)
    
    # 1. Variáveis de ambiente (.env)
    print("\n[1] VARIÁVEIS DE AMBIENTE (.env)")
    print("-" * 40)
    vars_db = ["user", "password", "host", "port", "dbname"]
    env_ok = True
    for v in vars_db:
        val = os.getenv(v)
        status = "OK" if val else "FALTANDO"
        if not val:
            env_ok = False
        # Mascarar senha
        exibir = "(definido)" if v == "password" and val else (val or "-")
        print(f"  {v}: {exibir}  [{status}]")
    
    if not env_ok:
        print("\n  [!] .env incompleto. Supabase não será usado (fallback SQLite).")
    
    # 2. Conexão direta com Supabase (services.database)
    print("\n[2] CONEXÃO SUPABASE (PostgreSQL)")
    print("-" * 40)
    try:
        from services.database import db
        if db is None:
            print("  [ERRO] db = None (falha na inicialização)")
        elif not getattr(db, "_configurado", False):
            print("  [AVISO] DatabaseService não configurado (variáveis faltando)")
        else:
            eqs = []
            try:
                eqs = db.read("equipamentos", order_by="id ASC")
                print(f"  [OK] Conexão estabelecida!")
                print(f"  [OK] Equipamentos no Supabase: {len(eqs)}")
            except Exception as read_err:
                print(f"  [ERRO] Conexão OK mas leitura falhou: {read_err}")
            if eqs:
                print("\n  Primeiros 5 registros (id, nome, ip, monitorar):")
                for e in eqs[:5]:
                    print(f"    - id={e.get('id')} | {e.get('nome', '-')} | {e.get('ip', '-')} | monitorar={e.get('monitorar')}")
    except Exception as e:
        print(f"  [ERRO] {type(e).__name__}: {e}")
        import traceback
        traceback.print_exc()
    
    # 3. Django / SQLite
    print("\n[3] DJANGO + SQLITE LOCAL")
    print("-" * 40)
    try:
        os.environ.setdefault("DJANGO_SETTINGS_MODULE", "reachcli_web.settings")
        import django
        django.setup()
        from monitoramento.models import Equipamento
        count = Equipamento.objects.count()
        print(f"  [OK] Equipamentos no SQLite (Django ORM): {count}")
        if count > 0:
            for eq in Equipamento.objects.all()[:5]:
                print(f"    - id={eq.id} | {eq.nome} | {eq.ip} | monitorar={getattr(eq, 'monitorar', '?')}")
    except Exception as e:
        print(f"  [ERRO] {type(e).__name__}: {e}")
    
    # 4. Cache da API (get_equipamentos_cache)
    print("\n[4] CACHE DA API (get_equipamentos_cache)")
    print("-" * 40)
    try:
        os.environ.setdefault("DJANGO_SETTINGS_MODULE", "reachcli_web.settings")
        import django
        if not django.apps.apps.ready:
            django.setup()
        from monitoramento.views import get_equipamentos_cache, carregar_equipamentos_supabase
        # Forçar recarga do Supabase
        print("  Recarregando do Supabase...")
        ok = carregar_equipamentos_supabase()
        print(f"  carregar_equipamentos_supabase(): {'OK' if ok else 'Falhou (usando SQLite)'}")
        cache = get_equipamentos_cache()
        print(f"  Itens no cache: {len(cache)}")
        if cache:
            for c in cache[:3]:
                print(f"    - {c.get('id')} | {c.get('nome')} | {c.get('ip')}")
    except Exception as e:
        print(f"  [ERRO] {type(e).__name__}: {e}")
        import traceback
        traceback.print_exc()
    
    print("\n" + "=" * 60)
    print("  Fim do teste.")
    print("=" * 60)

if __name__ == "__main__":
    main()
