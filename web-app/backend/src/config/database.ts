import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import sql from 'mssql';
import { env } from '../config/env';

export type SqlParams = Record<string, unknown>;

export interface DbClient {
  query<T = Record<string, unknown>>(text: string, params?: SqlParams): Promise<T[]>;
  queryOne<T = Record<string, unknown>>(text: string, params?: SqlParams): Promise<T | null>;
  execute(text: string, params?: SqlParams): Promise<{ rowsAffected: number }>;
  insert(
    table: string,
    data: Record<string, unknown>,
    idColumn?: string
  ): Promise<string>;
}

interface SqliteStatement {
  all(...params: unknown[]): unknown[];
  get(...params: unknown[]): unknown;
  run(...params: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
}

interface SqliteDatabase {
  exec(sqlText: string): void;
  prepare(sqlText: string): SqliteStatement;
  close(): void;
}

let mssqlPool: sql.ConnectionPool | null = null;
let sqliteDb: SqliteDatabase | null = null;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeRowValues<T>(row: Record<string, unknown>): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (typeof v === 'string' && UUID_REGEX.test(v)) {
      out[k] = v.toLowerCase();
    } else {
      out[k] = v;
    }
  }
  return out as T;
}

const GENERIC_SQLITE_BOOL_TO_INT = (val: unknown): unknown => {
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (val instanceof Date) return val.toISOString();
  return val;
};

/**
 * Converts named parameters (@paramName) in SQL text into ordered positional '?'
 * bindings for SQLite while extracting matching values.
 */
function prepareSqliteParams(
  sqlText: string,
  params: SqlParams = {}
): { text: string; values: unknown[] } {
  const values: unknown[] = [];
  const text = sqlText.replace(/@([a-zA-Z_][a-zA-Z0-9_]*)/g, (_m, name: string) => {
    if (!(name in params)) {
      throw new Error(`Missing SQL parameter @${name}`);
    }
    values.push(GENERIC_SQLITE_BOOL_TO_INT(params[name]));
    return '?';
  });
  return { text, values };
}

function getSqliteInstance(): SqliteDatabase {
  if (!sqliteDb) {
    const dir = path.dirname(env.sqliteDbPath);
    fs.mkdirSync(dir, { recursive: true });
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { DatabaseSync } = require('node:sqlite') as {
      DatabaseSync: new (filePath: string) => SqliteDatabase;
    };
    sqliteDb = new DatabaseSync(env.sqliteDbPath);
    sqliteDb.exec('PRAGMA foreign_keys = ON;');
    sqliteDb.exec('PRAGMA journal_mode = WAL;');
  }
  return sqliteDb;
}

async function getMssqlPool(): Promise<sql.ConnectionPool> {
  if (!mssqlPool) {
    mssqlPool = await new sql.ConnectionPool({
      server: env.db.host,
      port: env.db.port,
      database: env.db.database,
      user: env.db.user,
      password: env.db.password,
      options: {
        encrypt: env.db.encrypt,
        trustServerCertificate: env.db.trustServerCertificate,
      },
      pool: {
        max: 15,
        min: 1,
        idleTimeoutMillis: 30000,
      },
    }).connect();
  }
  return mssqlPool;
}

function bindMssqlRequest(request: sql.Request, params: SqlParams = {}): sql.Request {
  for (const [key, value] of Object.entries(params)) {
    request.input(key, value === undefined ? null : value);
  }
  return request;
}

function createMssqlClient(source: sql.ConnectionPool | sql.Transaction): DbClient {
  const makeReq = () => source.request();
  return {
    async query<T = Record<string, unknown>>(text: string, params?: SqlParams): Promise<T[]> {
      const req = bindMssqlRequest(makeReq(), params);
      const result = await req.query<Record<string, unknown>>(text);
      return (result.recordset || []).map((r) => normalizeRowValues<T>(r));
    },
    async queryOne<T = Record<string, unknown>>(text: string, params?: SqlParams): Promise<T | null> {
      const rows = await this.query<T>(text, params);
      return rows[0] ?? null;
    },
    async execute(text: string, params?: SqlParams): Promise<{ rowsAffected: number }> {
      const req = bindMssqlRequest(makeReq(), params);
      const result = await req.query(text);
      const total = (result.rowsAffected || []).reduce((sum, n) => sum + n, 0);
      return { rowsAffected: total };
    },
    async insert(table: string, data: Record<string, unknown>, idColumn?: string): Promise<string> {
      const pkCol = idColumn || `${table}_id`;
      const uuid =
        typeof data[pkCol] === 'string' && data[pkCol]
          ? String(data[pkCol]).toLowerCase()
          : crypto.randomUUID();
      const payload = { [pkCol]: uuid, ...data };
      const keys = Object.keys(payload);
      const cols = keys.join(', ');
      const vals = keys.map((k) => `@${k}`).join(', ');
      const text = `INSERT INTO dbo.${table} (${cols}) VALUES (${vals})`;
      const req = bindMssqlRequest(makeReq(), payload);
      await req.query(text);
      return uuid;
    },
  };
}

function createSqliteClient(dbInstance: SqliteDatabase): DbClient {
  return {
    async query<T = Record<string, unknown>>(text: string, params?: SqlParams): Promise<T[]> {
      const { text: q, values } = prepareSqliteParams(text, params);
      return dbInstance.prepare(q).all(...values) as T[];
    },
    async queryOne<T = Record<string, unknown>>(text: string, params?: SqlParams): Promise<T | null> {
      const { text: q, values } = prepareSqliteParams(text, params);
      const row = dbInstance.prepare(q).get(...values);
      return (row as T | undefined) ?? null;
    },
    async execute(text: string, params?: SqlParams): Promise<{ rowsAffected: number }> {
      const { text: q, values } = prepareSqliteParams(text, params);
      const res = dbInstance.prepare(q).run(...values);
      return { rowsAffected: Number(res.changes) };
    },
    async insert(table: string, data: Record<string, unknown>, idColumn?: string): Promise<string> {
      const pkCol = idColumn || `${table}_id`;
      const uuid =
        typeof data[pkCol] === 'string' && data[pkCol]
          ? String(data[pkCol]).toLowerCase()
          : crypto.randomUUID();
      const payload = { [pkCol]: uuid, ...data };
      const keys = Object.keys(payload);
      const cols = keys.join(', ');
      const placeholders = keys.map((k) => `@${k}`).join(', ');
      const { text: q, values } = prepareSqliteParams(
        `INSERT INTO ${table} (${cols}) VALUES (${placeholders})`,
        payload
      );
      dbInstance.prepare(q).run(...values);
      return uuid;
    },
  };
}

export async function getDb(): Promise<DbClient> {
  if (env.dbDriver === 'sqlite') {
    return createSqliteClient(getSqliteInstance());
  }
  const pool = await getMssqlPool();
  return createMssqlClient(pool);
}

export async function withTransaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
  if (env.dbDriver === 'sqlite') {
    const instance = getSqliteInstance();
    const client = createSqliteClient(instance);
    instance.exec('BEGIN IMMEDIATE;');
    try {
      const result = await fn(client);
      instance.exec('COMMIT;');
      return result;
    } catch (err) {
      instance.exec('ROLLBACK;');
      throw err;
    }
  }

  const pool = await getMssqlPool();
  const transaction = new sql.Transaction(pool);
  await transaction.begin();
  try {
    const client = createMssqlClient(transaction);
    const result = await fn(client);
    await transaction.commit();
    return result;
  } catch (err) {
    await transaction.rollback();
    throw err;
  }
}

export async function testDatabaseConnection(): Promise<{ driver: string; ok: boolean }> {
  const client = await getDb();
  await client.query('SELECT 1 AS ok');
  return { driver: env.dbDriver, ok: true };
}

export function closeDatabase(): void {
  if (sqliteDb) {
    sqliteDb.close();
    sqliteDb = null;
  }
  if (mssqlPool) {
    mssqlPool.close().catch(() => undefined);
    mssqlPool = null;
  }
}
