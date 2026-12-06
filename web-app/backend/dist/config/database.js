"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getDb = getDb;
exports.withTransaction = withTransaction;
exports.testDatabaseConnection = testDatabaseConnection;
exports.buildLimitClauses = buildLimitClauses;
exports.parseDataTableQuery = parseDataTableQuery;
exports.queryPaged = queryPaged;
exports.closeDatabase = closeDatabase;
const crypto_1 = __importDefault(require("crypto"));
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const mssql_1 = __importDefault(require("mssql"));
const env_1 = require("../config/env");
let mssqlPool = null;
let sqliteDb = null;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function normalizeRowValues(row) {
    const out = {};
    for (const [k, v] of Object.entries(row)) {
        if (typeof v === 'string' && UUID_REGEX.test(v)) {
            out[k] = v.toLowerCase();
        }
        else {
            out[k] = v;
        }
    }
    return out;
}
const GENERIC_SQLITE_BOOL_TO_INT = (val) => {
    if (typeof val === 'boolean')
        return val ? 1 : 0;
    if (val instanceof Date)
        return val.toISOString();
    return val;
};
/**
 * Converts named parameters (@paramName) in SQL text into ordered positional '?'
 * bindings for SQLite while extracting matching values.
 */
function prepareSqliteParams(sqlText, params = {}) {
    const values = [];
    const text = sqlText.replace(/@([a-zA-Z_][a-zA-Z0-9_]*)/g, (_m, name) => {
        if (!(name in params)) {
            throw new Error(`Missing SQL parameter @${name}`);
        }
        values.push(GENERIC_SQLITE_BOOL_TO_INT(params[name]));
        return '?';
    });
    return { text, values };
}
function getSqliteInstance() {
    if (!sqliteDb) {
        const dir = path_1.default.dirname(env_1.env.sqliteDbPath);
        fs_1.default.mkdirSync(dir, { recursive: true });
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const { DatabaseSync } = require('node:sqlite');
        sqliteDb = new DatabaseSync(env_1.env.sqliteDbPath);
        sqliteDb.exec('PRAGMA foreign_keys = ON;');
        sqliteDb.exec('PRAGMA journal_mode = WAL;');
    }
    return sqliteDb;
}
async function getMssqlPool() {
    if (!mssqlPool) {
        mssqlPool = await new mssql_1.default.ConnectionPool({
            server: env_1.env.db.host,
            port: env_1.env.db.port,
            database: env_1.env.db.database,
            user: env_1.env.db.user,
            password: env_1.env.db.password,
            options: {
                encrypt: env_1.env.db.encrypt,
                trustServerCertificate: env_1.env.db.trustServerCertificate,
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
function bindMssqlRequest(request, params = {}) {
    for (const [key, value] of Object.entries(params)) {
        request.input(key, value === undefined ? null : value);
    }
    return request;
}
function createMssqlClient(source) {
    const makeReq = () => source.request();
    return {
        async query(text, params) {
            const req = bindMssqlRequest(makeReq(), params);
            const result = await req.query(text);
            return (result.recordset || []).map((r) => normalizeRowValues(r));
        },
        async queryOne(text, params) {
            const rows = await this.query(text, params);
            return rows[0] ?? null;
        },
        async execute(text, params) {
            const req = bindMssqlRequest(makeReq(), params);
            const result = await req.query(text);
            const total = (result.rowsAffected || []).reduce((sum, n) => sum + n, 0);
            return { rowsAffected: total };
        },
        async insert(table, data, idColumn) {
            const pkCol = idColumn || `${table}_id`;
            const uuid = typeof data[pkCol] === 'string' && data[pkCol]
                ? String(data[pkCol]).toLowerCase()
                : crypto_1.default.randomUUID();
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
function createSqliteClient(dbInstance) {
    return {
        async query(text, params) {
            const { text: q, values } = prepareSqliteParams(text, params);
            return dbInstance.prepare(q).all(...values);
        },
        async queryOne(text, params) {
            const { text: q, values } = prepareSqliteParams(text, params);
            const row = dbInstance.prepare(q).get(...values);
            return row ?? null;
        },
        async execute(text, params) {
            const { text: q, values } = prepareSqliteParams(text, params);
            const res = dbInstance.prepare(q).run(...values);
            return { rowsAffected: Number(res.changes) };
        },
        async insert(table, data, idColumn) {
            const pkCol = idColumn || `${table}_id`;
            const uuid = typeof data[pkCol] === 'string' && data[pkCol]
                ? String(data[pkCol]).toLowerCase()
                : crypto_1.default.randomUUID();
            const payload = { [pkCol]: uuid, ...data };
            const keys = Object.keys(payload);
            const cols = keys.join(', ');
            const placeholders = keys.map((k) => `@${k}`).join(', ');
            const { text: q, values } = prepareSqliteParams(`INSERT INTO ${table} (${cols}) VALUES (${placeholders})`, payload);
            dbInstance.prepare(q).run(...values);
            return uuid;
        },
    };
}
async function getDb() {
    if (env_1.env.dbDriver === 'sqlite') {
        return createSqliteClient(getSqliteInstance());
    }
    const pool = await getMssqlPool();
    return createMssqlClient(pool);
}
async function withTransaction(fn) {
    if (env_1.env.dbDriver === 'sqlite') {
        const instance = getSqliteInstance();
        const client = createSqliteClient(instance);
        instance.exec('BEGIN IMMEDIATE;');
        try {
            const result = await fn(client);
            instance.exec('COMMIT;');
            return result;
        }
        catch (err) {
            instance.exec('ROLLBACK;');
            throw err;
        }
    }
    const pool = await getMssqlPool();
    const transaction = new mssql_1.default.Transaction(pool);
    await transaction.begin();
    try {
        const client = createMssqlClient(transaction);
        const result = await fn(client);
        await transaction.commit();
        return result;
    }
    catch (err) {
        await transaction.rollback();
        throw err;
    }
}
async function testDatabaseConnection() {
    const client = await getDb();
    await client.query('SELECT 1 AS ok');
    return { driver: env_1.env.dbDriver, ok: true };
}
function buildLimitClauses(rawLimit, maxLimit = 500) {
    if (rawLimit === undefined || rawLimit === null || rawLimit === '') {
        return { topClause: '', limitClause: '' };
    }
    const n = Math.min(Math.max(Math.floor(Number(rawLimit) || 10), 1), maxLimit);
    return env_1.env.dbDriver === 'mssql'
        ? { topClause: `TOP (${n}) `, limitClause: '' }
        : { topClause: '', limitClause: ` LIMIT ${n}` };
}
function parseDataTableQuery(query, defaultSortBy, defaultSortDir = 'DESC', defaultLimit = 50, maxLimit = 200) {
    const limit = query.limit !== undefined && query.limit !== ''
        ? Math.min(Math.max(Math.floor(Number(query.limit) || defaultLimit), 1), maxLimit)
        : defaultLimit;
    const page = query.page !== undefined && query.page !== ''
        ? Math.max(Math.floor(Number(query.page) || 1), 1)
        : 1;
    const offset = (page - 1) * limit;
    const search = typeof query.search === 'string' ? query.search.trim() : '';
    const rawDir = typeof query.sort_dir === 'string' ? query.sort_dir.trim().toUpperCase() : '';
    const sortDir = rawDir === 'ASC' || rawDir === 'DESC' ? rawDir : defaultSortDir;
    const sortBy = typeof query.sort_by === 'string' && query.sort_by.trim()
        ? query.sort_by.trim()
        : defaultSortBy;
    return { page, limit, offset, search, sortBy, sortDir };
}
async function queryPaged(db, opts) {
    const offset = (opts.page - 1) * opts.limit;
    let dataSql;
    if (env_1.env.dbDriver === 'mssql') {
        if (offset === 0) {
            dataSql = `SELECT TOP (${opts.limit}) ${opts.selectSql} ${opts.fromWhereSql} ORDER BY ${opts.orderBySql}`;
        }
        else {
            dataSql = `SELECT ${opts.selectSql} ${opts.fromWhereSql} ORDER BY ${opts.orderBySql} OFFSET ${offset} ROWS FETCH NEXT ${opts.limit} ROWS ONLY`;
        }
    }
    else {
        dataSql = `SELECT ${opts.selectSql} ${opts.fromWhereSql} ORDER BY ${opts.orderBySql} LIMIT ${opts.limit} OFFSET ${offset}`;
    }
    const [rows, countRow] = await Promise.all([
        db.query(dataSql, opts.params),
        db.queryOne(`SELECT COUNT(*) AS total ${opts.fromWhereSql}`, opts.params),
    ]);
    const total = Number(countRow?.total ?? rows.length);
    const total_pages = Math.max(1, Math.ceil(total / opts.limit));
    return { rows, total, page: opts.page, limit: opts.limit, total_pages };
}
function closeDatabase() {
    if (sqliteDb) {
        sqliteDb.close();
        sqliteDb = null;
    }
    if (mssqlPool) {
        mssqlPool.close().catch(() => undefined);
        mssqlPool = null;
    }
}
