"""Idempotent SQL migration runner supporting DELIMITER blocks."""

from __future__ import annotations

import hashlib
import logging
import re
from pathlib import Path
from typing import List, Optional

from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine

from db.config import DBSettings, get_settings

logger = logging.getLogger("bearbull.db.migrate")

SQL_DIR = Path(__file__).resolve().parent / "sql"
_MIGRATION_FILE_RE = re.compile(r"^(00[1-7])_.*\.sql$")


def parse_sql_statements(sql_text: str) -> List[str]:
    """
    Splits a MySQL script into individual executable statements while respecting
    DELIMITER directives, quoted string literals, backtick identifiers, and comments.
    """
    statements: List[str] = []
    delimiter = ";"
    buf: List[str] = []
    lines = sql_text.splitlines(keepends=True)

    in_single = False
    in_double = False
    in_backtick = False
    in_block_comment = False

    for line in lines:
        stripped = line.strip()
        if (
            not in_single
            and not in_double
            and not in_backtick
            and not in_block_comment
            and stripped.upper().startswith("DELIMITER ")
        ):
            pending = "".join(buf).strip()
            if pending:
                statements.append(pending)
                buf.clear()
            delimiter = stripped.split(None, 1)[1].strip()
            continue

        i = 0
        n = len(line)
        while i < n:
            ch = line[i]
            nxt = line[i + 1] if i + 1 < n else ""

            if in_block_comment:
                buf.append(ch)
                if ch == "*" and nxt == "/":
                    buf.append(nxt)
                    i += 2
                    in_block_comment = False
                    continue
                i += 1
                continue

            if not in_single and not in_double and not in_backtick:
                # Line comments: -- ... or # ...
                if (ch == "-" and nxt == "-" and (i + 2 >= n or line[i + 2] in (" ", "\t", "\r", "\n"))) or ch == "#":
                    break
                if ch == "/" and nxt == "*":
                    in_block_comment = True
                    buf.append(ch)
                    buf.append(nxt)
                    i += 2
                    continue

                if delimiter and line.startswith(delimiter, i):
                    stmt = "".join(buf).strip()
                    if stmt:
                        statements.append(stmt)
                    buf.clear()
                    i += len(delimiter)
                    continue

            buf.append(ch)
            if ch == "\\" and (in_single or in_double) and i + 1 < n:
                buf.append(line[i + 1])
                i += 2
                continue
            if ch == "'" and not in_double and not in_backtick:
                in_single = not in_single
            elif ch == '"' and not in_single and not in_backtick:
                in_double = not in_double
            elif ch == "`" and not in_single and not in_double:
                in_backtick = not in_backtick
            i += 1

    trailing = "".join(buf).strip()
    if trailing:
        statements.append(trailing)

    return [s for s in statements if s.strip()]


def ensure_database_exists(settings: Optional[DBSettings] = None) -> None:
    """Creates the target database with utf8mb4 if it does not already exist."""
    cfg = settings or get_settings()
    eng = create_engine(cfg.server_url_without_db, future=True)
    try:
        with eng.begin() as conn:
            safe_db = cfg.mysql_database.replace("`", "``")
            conn.execute(
                text(
                    f"CREATE DATABASE IF NOT EXISTS `{safe_db}` "
                    "CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
                )
            )
    finally:
        eng.dispose()


def _ensure_migrations_table(engine: Engine) -> None:
    with engine.begin() as conn:
        conn.execute(
            text(
                """
                CREATE TABLE IF NOT EXISTS schema_migrations (
                    version VARCHAR(64) NOT NULL PRIMARY KEY,
                    filename VARCHAR(255) NOT NULL,
                    checksum CHAR(64) NOT NULL,
                    applied_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
                """
            )
        )


def apply_migrations(
    engine: Engine,
    sql_dir: Optional[Path] = None,
    max_prefix: str = "007",
) -> List[str]:
    """
    Applies numbered SQL migration files (up to `max_prefix`, default 007) in order.
    Skips files already recorded in `schema_migrations`.
    Returns the list of filenames applied in this invocation.
    """
    target_dir = sql_dir or SQL_DIR
    _ensure_migrations_table(engine)

    with engine.connect() as conn:
        applied_rows = conn.execute(text("SELECT version, checksum FROM schema_migrations")).fetchall()
    applied_map = {row[0]: row[1] for row in applied_rows}

    files = sorted(
        p for p in target_dir.glob("*.sql")
        if _MIGRATION_FILE_RE.match(p.name) and p.name[:3] <= max_prefix
    )

    newly_applied: List[str] = []
    raw_conn = engine.raw_connection()
    try:
        for path in files:
            version = path.name.split("_", 1)[0]
            sql_text = path.read_text(encoding="utf-8")
            checksum = hashlib.sha256(sql_text.encode("utf-8")).hexdigest()
            if version in applied_map:
                continue

            statements = parse_sql_statements(sql_text)
            cur = raw_conn.cursor()
            try:
                cur.execute("SET time_zone = '+00:00'")
                for stmt in statements:
                    cur.execute(stmt)
                cur.execute(
                    "INSERT INTO schema_migrations (version, filename, checksum) VALUES (%s, %s, %s)",
                    (version, path.name, checksum),
                )
                raw_conn.commit()
                newly_applied.append(path.name)
                logger.info("Applied migration %s", path.name)
            except Exception:
                raw_conn.rollback()
                raise
            finally:
                cur.close()
    finally:
        raw_conn.close()

    return newly_applied


def main() -> None:  # pragma: no cover
    import argparse

    parser = argparse.ArgumentParser(description="Apply BearBull MySQL migrations.")
    parser.add_argument("--create-db", action="store_true", help="Create database if missing.")
    parser.add_argument("--max-prefix", default="007", help="Highest numeric prefix to apply.")
    args = parser.parse_args()

    settings = get_settings()
    if args.create_db:
        ensure_database_exists(settings)

    eng = create_engine(settings.sqlalchemy_url, future=True)
    try:
        applied = apply_migrations(eng, max_prefix=args.max_prefix)
        print(f"Applied migrations: {applied or 'none (up to date)'}")
    finally:
        eng.dispose()


if __name__ == "__main__":  # pragma: no cover
    main()
