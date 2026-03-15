"""
Serviço de conexão e operações CRUD com banco de dados Supabase PostgreSQL
"""

import logging
import os
import threading
import time
from contextlib import contextmanager
from typing import Dict, List, Optional, Any

import psycopg2
from psycopg2 import pool
from psycopg2.extras import RealDictCursor
from dotenv import load_dotenv

load_dotenv()

logger = logging.getLogger(__name__)

# Cache: ensure_equipamentos_extra_columns executado uma vez por processo
_ensure_equipamentos_columns_done = False

# Tabelas permitidas (evita SQL injection via nome de tabela)
_ALLOWED_TABLES = frozenset({'equipamentos'})


def _validar_tabela(table: str) -> bool:
    """Valida se o nome da tabela está na whitelist."""
    return table and table.strip().lower() in _ALLOWED_TABLES


class DatabaseService:
    """Classe para gerenciar conexões e operações CRUD no banco de dados"""
    
    # Pool de conexões compartilhado (thread-safe)
    _connection_pool = None
    _pool_lock = threading.Lock()
    _ipv4_cache = None
    _ipv4_cache_at = 0
    _ipv4_fail_at = 0
    _ipv4_lock = threading.Lock()
    
    def __init__(self):
        """Inicializar com credenciais do .env"""
        self.user = os.getenv("user")
        self.password = os.getenv("password")
        self.host = os.getenv("host")
        self.port = os.getenv("port")
        self.dbname = os.getenv("dbname")
        
        # Validar se todas as variáveis estão configuradas
        if not all([self.user, self.password, self.host, self.port, self.dbname]):
            logger.warning("[DATABASE] Configurações do banco de dados incompletas. Usando fallback para SQLite local.")
            self._configurado = False
            return
        
        self._configurado = True
        # Pool criado sob demanda no primeiro uso (evita travar login/import)
    
    def _tentar_criar_pool(self):
        """Tenta criar o pool de conexões com retry e timeout maior"""
        if not self._configurado:
            return
        
        import socket
        from concurrent.futures import ThreadPoolExecutor
        
        # Estratégia: tentar IPv4 primeiro (com timeout), depois hostname direto
        tentativas = []
        
        # 1. Tentar resolver IPv4 (timeout curto para não travar)
        ipv4 = self._resolve_ipv4(timeout_sec=1.0)
        if ipv4:
            tentativas.append(('IPv4', ipv4))
            logger.info("[DATABASE] Resolvido %s -> %s (IPv4)", self.host, ipv4)
        
        # 2. Tentar hostname direto (pode funcionar se o DNS resolver corretamente)
        tentativas.append(('Hostname', self.host))
        
        # Tentar cada método até um funcionar
        for metodo, host_to_use in tentativas:
            try:
                logger.info("[DATABASE] Tentando conectar via %s (%s)...", metodo, host_to_use)
                
                DatabaseService._connection_pool = psycopg2.pool.ThreadedConnectionPool(
                    minconn=1,  # Mínimo de conexões no pool
                    maxconn=10,  # Máximo de conexões no pool
                    user=self.user,
                    password=self.password,
                    host=host_to_use,
                    port=self.port,
                    dbname=self.dbname,
                    connect_timeout=5,   # Falhar rápido se rede lenta
                    keepalives=1,
                    keepalives_idle=30,
                    keepalives_interval=10,
                    keepalives_count=5
                )
                logger.info("[DATABASE] Pool de conexões criado com sucesso via %s!", metodo)
                return  # Sucesso!
                
            except psycopg2.OperationalError as e:
                logger.warning("[DATABASE] Falha via %s: %s", metodo, e)
                if DatabaseService._connection_pool:
                    try:
                        DatabaseService._connection_pool.closeall()
                    except Exception:
                        pass
                    DatabaseService._connection_pool = None
                continue  # Tentar próximo método
            except Exception as e:
                logger.warning("[DATABASE] Erro inesperado via %s: %s", metodo, e)
                if DatabaseService._connection_pool:
                    try:
                        DatabaseService._connection_pool.closeall()
                    except Exception:
                        pass
                    DatabaseService._connection_pool = None
                continue  # Tentar próximo método
        
        # Se chegou aqui, todas as tentativas falharam
        logger.warning(
            "[DATABASE] Todas as tentativas de conexão falharam. Possíveis causas: "
            "firewall bloqueando 5432, rede sem IPv6, roteador bloqueando. Usando SQLite local."
        )
        DatabaseService._connection_pool = None
    
    @contextmanager
    def get_connection(self):
        """
        Context manager para conexão com o banco de dados usando pool
        Garante que a conexão seja fechada automaticamente
        
        Uso:
            with db.get_connection() as conn:
                cursor = conn.cursor()
                cursor.execute("SELECT * FROM table")
        """
        if not self._configurado:
            raise ConnectionError("DatabaseService não configurado. Verifique variáveis de ambiente.")
        
        # Criar pool sob demanda (lazy) na primeira conexão
        with DatabaseService._pool_lock:
            if DatabaseService._connection_pool is None:
                self._tentar_criar_pool()
        
        conn = None
        try:
            # Tentar usar pool primeiro
            if DatabaseService._connection_pool:
                try:
                    conn = DatabaseService._connection_pool.getconn()
                    if conn:
                        # Verificar se conexão ainda está ativa
                        try:
                            with conn.cursor() as test_cursor:
                                test_cursor.execute("SELECT 1")
                        except Exception:
                            # Conexão morta, tentar nova
                            DatabaseService._connection_pool.putconn(conn, close=True)
                            conn = DatabaseService._connection_pool.getconn()
                except Exception as pool_error:
                    # Pool pode ter sido fechado, tentar recriar
                    logger.warning("[DATABASE] Erro ao obter conexão do pool: %s", pool_error)
                    DatabaseService._connection_pool = None
                    self._tentar_criar_pool()
                    if DatabaseService._connection_pool:
                        conn = DatabaseService._connection_pool.getconn()
            
            # Fallback: conexão direta se pool não estiver disponível
            if not conn:
                import socket
                tentativas_direta = []
                
                # Tentar IPv4 primeiro (timeout curto)
                ipv4 = self._resolve_ipv4(timeout_sec=1.0)
                if ipv4:
                    tentativas_direta.append(('IPv4', ipv4))
                
                # Tentar hostname direto
                tentativas_direta.append(('Hostname', self.host))
                
                for metodo, host_to_use in tentativas_direta:
                    try:
                        conn = psycopg2.connect(
                            user=self.user,
                            password=self.password,
                            host=host_to_use,
                            port=self.port,
                            dbname=self.dbname,
                            connect_timeout=5   # Falhar rápido
                        )
                        logger.info("[DATABASE] Conexão direta estabelecida via %s", metodo)
                        break  # Sucesso!
                    except Exception as direct_error:
                        if metodo == tentativas_direta[-1][0]:  # Última tentativa
                            raise ConnectionError(f"Não foi possível conectar ao banco após {len(tentativas_direta)} tentativas: {direct_error}")
                        continue  # Tentar próximo método
            
            yield conn
            conn.commit()
        except Exception as e:
            if conn:
                try:
                    conn.rollback()
                except Exception:
                    pass
            raise e
        finally:
            if conn:
                try:
                    if DatabaseService._connection_pool:
                        DatabaseService._connection_pool.putconn(conn)
                    else:
                        conn.close()
                except Exception:
                    pass

    def _resolve_ipv4(self, timeout_sec: float = 1.0) -> Optional[str]:
        """Resolve IPv4 com timeout e cache para evitar travas de DNS."""
        if os.getenv("DB_SKIP_IPV4", "").strip() in ("1", "true", "yes", "on"):
            return None
        now = time.time()
        with DatabaseService._ipv4_lock:
            if DatabaseService._ipv4_cache and (now - DatabaseService._ipv4_cache_at) < 600:
                return DatabaseService._ipv4_cache
            if DatabaseService._ipv4_fail_at and (now - DatabaseService._ipv4_fail_at) < 300:
                return None
        import socket
        from concurrent.futures import ThreadPoolExecutor
        try:
            with ThreadPoolExecutor(max_workers=1) as ex:
                f = ex.submit(socket.gethostbyname, self.host)
                ipv4 = f.result(timeout=timeout_sec)
            with DatabaseService._ipv4_lock:
                DatabaseService._ipv4_cache = ipv4
                DatabaseService._ipv4_cache_at = time.time()
            return ipv4
        except Exception:
            with DatabaseService._ipv4_lock:
                DatabaseService._ipv4_fail_at = time.time()
            return None
    
    def create(self, table: str, data: Dict[str, Any]) -> Optional[Dict]:
        """
        CREATE - Inserir um novo registro na tabela
        
        Args:
            table: Nome da tabela
            data: Dicionário com coluna: valor para inserir
        
        Returns:
            Dicionário com os dados inseridos (incluindo ID gerado) ou None em caso de erro
        
        Example:
            db.create("equipamentos", {
                "nome": "Servidor 01",
                "ip": "192.168.1.1",
                "status": "online"
            })
        """
        if not _validar_tabela(table):
            logger.warning("Tabela não permitida: %s", table)
            return None
        try:
            with self.get_connection() as conn:
                with conn.cursor(cursor_factory=RealDictCursor) as cursor:
                    # Construir query INSERT
                    columns = ", ".join(data.keys())
                    placeholders = ", ".join([f"%({key})s" for key in data.keys()])
                    query = f"INSERT INTO {table} ({columns}) VALUES ({placeholders}) RETURNING *"
                    
                    cursor.execute(query, data)
                    result = cursor.fetchone()
                    
                    return dict(result) if result else None
                    
        except Exception as e:
            logger.exception("Erro ao criar registro em %s: %s", table, e)
            return None
    
    def read(self, table: str, where: Optional[Dict[str, Any]] = None, 
             order_by: Optional[str] = None, limit: Optional[int] = None,
             select_columns: Optional[List[str]] = None) -> List[Dict]:
        """
        READ - Ler registros da tabela
        
        Args:
            table: Nome da tabela
            where: Dicionário com condições WHERE (ex: {"id": 1, "status": "online"})
            order_by: Coluna para ordenação (ex: "id DESC" ou "created_at ASC")
            limit: Número máximo de registros a retornar
            select_columns: Lista de colunas específicas (ex: ["id", "nome"]). None = todas
        
        Returns:
            Lista de dicionários com os registros encontrados
        
        Examples:
            # Ler todos
            db.read("equipamentos")
            
            # Ler com filtro
            db.read("equipamentos", where={"status": "online"})
            
            # Ler com ordenação e limite
            db.read("equipamentos", order_by="id DESC", limit=10)
            
            # Ler colunas específicas
            db.read("equipamentos", select_columns=["id", "nome", "ip"])
        """
        try:
            with self.get_connection() as conn:
                with conn.cursor(cursor_factory=RealDictCursor) as cursor:
                    # Construir SELECT
                    if select_columns:
                        columns = ", ".join(select_columns)
                    else:
                        columns = "*"
                    
                    query = f"SELECT {columns} FROM {table}"
                    params = {}
                    
                    # Adicionar WHERE
                    if where:
                        conditions = []
                        for key, value in where.items():
                            if isinstance(value, (list, tuple)):
                                # Para IN clause: {"id": [1, 2, 3]}
                                placeholders = ", ".join([f"%({key}_{i})s" for i in range(len(value))])
                                conditions.append(f"{key} IN ({placeholders})")
                                for i, v in enumerate(value):
                                    params[f"{key}_{i}"] = v
                            else:
                                conditions.append(f"{key} = %({key})s")
                                params[key] = value
                        
                        if conditions:
                            query += " WHERE " + " AND ".join(conditions)
                    
                    # Adicionar ORDER BY
                    if order_by:
                        query += f" ORDER BY {order_by}"
                    
                    # Adicionar LIMIT
                    if limit:
                        query += f" LIMIT {limit}"
                    
                    cursor.execute(query, params)
                    results = cursor.fetchall()
                    
                    return [dict(row) for row in results]
                    
        except Exception as e:
            logger.exception("Erro ao ler registros de %s: %s", table, e)
            return []
    
    def read_one(self, table: str, where: Dict[str, Any]) -> Optional[Dict]:
        """
        READ ONE - Ler um único registro
        
        Args:
            table: Nome da tabela
            where: Dicionário com condições WHERE (deve ser único, ex: {"id": 1})
        
        Returns:
            Dicionário com o registro ou None se não encontrado
        
        Example:
            db.read_one("equipamentos", {"id": 1})
        """
        results = self.read(table, where=where, limit=1)
        return results[0] if results else None
    
    def update(self, table: str, where: Dict[str, Any], data: Dict[str, Any]) -> int:
        """
        UPDATE - Atualizar registros
        
        Args:
            table: Nome da tabela
            where: Dicionário com condições WHERE (ex: {"id": 1})
            data: Dicionário com coluna: novo_valor para atualizar
        
        Returns:
            Número de linhas afetadas
        
        Example:
            db.update("equipamentos", {"id": 1}, {"status": "offline", "updated_at": "NOW()"})
        """
        if not data:
            return 0
        if not _validar_tabela(table):
            logger.warning("Tabela não permitida: %s", table)
            return 0
        try:
            with self.get_connection() as conn:
                with conn.cursor() as cursor:
                    # Construir SET clause
                    set_clause = ", ".join([f"{key} = %({key})s" for key in data.keys()])
                    
                    # Construir WHERE clause
                    where_conditions = []
                    where_params = {}
                    for key, value in where.items():
                        where_conditions.append(f"{key} = %(where_{key})s")
                        where_params[f"where_{key}"] = value
                    
                    # Combinar parâmetros
                    params = {**data, **where_params}
                    
                    query = f"UPDATE {table} SET {set_clause} WHERE {' AND '.join(where_conditions)}"
                    
                    cursor.execute(query, params)
                    rows_affected = cursor.rowcount
                    
                    return rows_affected
                    
        except Exception as e:
            logger.exception("Erro ao atualizar registro em %s: %s", table, e)
            return 0
    
    def delete(self, table: str, where: Dict[str, Any]) -> int:
        """
        DELETE - Deletar registros
        
        Args:
            table: Nome da tabela
            where: Dicionário com condições WHERE (ex: {"id": 1})
        
        Returns:
            Número de linhas deletadas
        
        Example:
            db.delete("equipamentos", {"id": 1})
        """
        if not _validar_tabela(table):
            logger.warning("Tabela não permitida: %s", table)
            return 0
        try:
            with self.get_connection() as conn:
                with conn.cursor() as cursor:
                    # Construir WHERE clause
                    where_conditions = []
                    params = {}
                    for key, value in where.items():
                        where_conditions.append(f"{key} = %({key})s")
                        params[key] = value
                    
                    query = f"DELETE FROM {table} WHERE {' AND '.join(where_conditions)}"
                    
                    cursor.execute(query, params)
                    rows_deleted = cursor.rowcount
                    
                    return rows_deleted
                    
        except Exception as e:
            logger.exception("Erro ao deletar registro de %s: %s", table, e)
            return 0
    
    def execute_ddl(self, sql: str) -> bool:
        """
        Executa DDL (ALTER TABLE, CREATE, etc). Usado para criar colunas no Supabase.
        Retorna True se executou com sucesso.
        """
        if not self._configurado:
            return False
        try:
            with self.get_connection() as conn:
                with conn.cursor() as cursor:
                    cursor.execute(sql)
            return True
        except Exception as e:
            logger.exception("Erro ao executar DDL: %s", e)
            return False

    def ensure_equipamentos_monitorar_column(self) -> bool:
        """
        Garante que a tabela equipamentos no Supabase tem a coluna monitorar (BOOLEAN).
        Cria a coluna se não existir.
        """
        return self.execute_ddl(
            "ALTER TABLE equipamentos ADD COLUMN IF NOT EXISTS monitorar BOOLEAN DEFAULT TRUE"
        )

    def ensure_equipamentos_snmp_column(self) -> bool:
        """
        Garante que a tabela equipamentos no Supabase tem a coluna snmp (BOOLEAN).
        Cria a coluna se não existir. TRUE = coletar SNMP na telemetria.
        """
        return self.execute_ddl(
            "ALTER TABLE equipamentos ADD COLUMN IF NOT EXISTS snmp BOOLEAN DEFAULT TRUE"
        )

    def ensure_equipamentos_modo_acesso_column(self) -> bool:
        """
        Garante que a tabela equipamentos no Supabase tem a coluna modo_acesso (VARCHAR).
        Cria a coluna se não existir.
        """
        return self.execute_ddl(
            "ALTER TABLE equipamentos ADD COLUMN IF NOT EXISTS modo_acesso VARCHAR(20) DEFAULT NULL"
        )

    def ensure_equipamentos_status_equipamento_column(self) -> bool:
        """
        Garante que a tabela equipamentos no Supabase tem a coluna status_equipamento (VARCHAR).
        Cria a coluna se não existir (NORMAL ou BRIDGE).
        """
        return self.execute_ddl(
            "ALTER TABLE equipamentos ADD COLUMN IF NOT EXISTS status_equipamento VARCHAR(20) DEFAULT 'NORMAL'"
        )

    def ensure_equipamentos_usuario_telnet_column(self) -> bool:
        """
        Garante que a tabela equipamentos no Supabase tem a coluna usuario_telnet (VARCHAR).
        """
        return self.execute_ddl(
            "ALTER TABLE equipamentos ADD COLUMN IF NOT EXISTS usuario_telnet VARCHAR(100) DEFAULT NULL"
        )

    def ensure_equipamentos_senha_telnet_column(self) -> bool:
        """
        Garante que a tabela equipamentos no Supabase tem a coluna senha_telnet (VARCHAR).
        """
        return self.execute_ddl(
            "ALTER TABLE equipamentos ADD COLUMN IF NOT EXISTS senha_telnet VARCHAR(100) DEFAULT NULL"
        )

    def ensure_equipamentos_senha_enable_telnet_column(self) -> bool:
        """
        Garante que a tabela equipamentos no Supabase tem a coluna senha_enable_telnet (VARCHAR).
        """
        return self.execute_ddl(
            "ALTER TABLE equipamentos ADD COLUMN IF NOT EXISTS senha_enable_telnet VARCHAR(100) DEFAULT NULL"
        )

    def ensure_equipamentos_pop_id_column(self) -> bool:
        """Garante que equipamentos tem coluna pop_id no Supabase."""
        return self.execute_ddl(
            "ALTER TABLE equipamentos ADD COLUMN IF NOT EXISTS pop_id BIGINT DEFAULT NULL"
        )

    def ensure_equipamentos_ip_nullable(self) -> bool:
        """
        Garante que a coluna ip aceita NULL no Supabase (equipamentos BRIDGE podem não ter IP).
        Necessário para salvar equipamentos com status_equipamento = BRIDGE sem IP.
        """
        return self.execute_ddl(
            "ALTER TABLE equipamentos ALTER COLUMN ip DROP NOT NULL"
        )

    def ensure_equipamentos_extra_columns(self) -> None:
        """Garante colunas extras de equipamentos no Supabase.
        Executado apenas uma vez por processo para evitar round-trips desnecessários."""
        global _ensure_equipamentos_columns_done
        if _ensure_equipamentos_columns_done:
            return
        self.ensure_equipamentos_monitorar_column()
        self.ensure_equipamentos_snmp_column()
        self.ensure_equipamentos_modo_acesso_column()
        self.ensure_equipamentos_status_equipamento_column()
        self.ensure_equipamentos_usuario_telnet_column()
        self.ensure_equipamentos_senha_telnet_column()
        self.ensure_equipamentos_senha_enable_telnet_column()
        self.ensure_equipamentos_pop_id_column()
        self.ensure_equipamentos_ip_nullable()
        _ensure_equipamentos_columns_done = True


# Instância global para facilitar o uso
# Inicialização lazy - não falha se não conseguir conectar
try:
    db = DatabaseService()
except Exception as e:
    logger.exception("[DATABASE] Erro ao inicializar DatabaseService: %s. Usando SQLite local.", e)
    db = None
