import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { neonConfig, Pool as NeonWsPool } from '@neondatabase/serverless';
import { Socket, type SocketConnectOpts } from 'node:net';
import { Pool } from 'pg';
import { PgDocumentCollection, type SqlPool } from './pg-collection';

/** One IPv4 address. Node's default Happy Eyeballs race also tries IPv6. */
export function neonConnectOptions(
  port: number,
  host?: string,
): SocketConnectOpts {
  return {
    port,
    host,
    family: 4,
    autoSelectFamily: false,
  };
}

const UNREACHABLE = new Set([
  'ETIMEDOUT',
  'ENETUNREACH',
  'ECONNREFUSED',
  'EHOSTUNREACH',
  'EAI_AGAIN',
  'ENOTFOUND',
  'ECONNRESET',
]);

/** True when the driver never completed a TCP session. Authentication errors are not included. */
export function isNeonReachabilityError(err: unknown): boolean {
  if (err == null) return false;
  if (err instanceof AggregateError)
    return err.errors.some((item) => isNeonReachabilityError(item));
  if (!(err instanceof Error)) return false;
  const rawCode = 'code' in err ? err.code : undefined;
  const code =
    typeof rawCode === 'string' || typeof rawCode === 'number'
      ? String(rawCode)
      : '';
  if (UNREACHABLE.has(code)) return true;
  return 'cause' in err && err.cause !== err
    ? isNeonReachabilityError(err.cause)
    : false;
}

interface RawPoolClient {
  query: (
    sql: string,
    params?: unknown[],
  ) => Promise<{
    rows: unknown[];
    rowCount?: number | null;
  }>;
  release: (err?: unknown) => void;
}

function asSqlPool(pool: {
  query: (
    sql: string,
    params?: unknown[],
  ) => Promise<{
    rows: unknown[];
    rowCount?: number | null;
  }>;
  connect?: () => Promise<RawPoolClient>;
  end: () => Promise<void>;
}): SqlPool & {
  end: () => Promise<void>;
  connect?: () => Promise<RawPoolClient>;
} {
  return {
    query: async (sql, params) => {
      const result = await pool.query(sql, params);
      return {
        rows: result.rows as Array<Record<string, unknown>>,
        rowCount: result.rowCount,
      };
    },
    connect: pool.connect ? () => pool.connect!() : undefined,
    end: () => pool.end(),
  };
}

export function createNeonSocket(): Socket {
  const socket = new Socket();
  const connect = socket.connect.bind(socket) as (
    options: SocketConnectOpts,
  ) => Socket;
  socket.connect = (first: unknown, second?: unknown) => {
    if (typeof first === 'number') {
      return connect(
        neonConnectOptions(
          first,
          typeof second === 'string' ? second : undefined,
        ),
      );
    }
    if (typeof first === 'object' && first) {
      return connect({
        ...(first as SocketConnectOpts),
        family: 4,
        autoSelectFamily: false,
      });
    }
    return connect(first as SocketConnectOpts);
  };
  return socket;
}

function safeError(err: unknown): string {
  return String(err instanceof Error ? err.message : err)
    .replace(/postgres(?:ql)?:\/\/\S+/gi, 'postgresql://***')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, 'ipv4')
    .replace(/\b[0-9a-f:]{8,}\b/gi, 'ipv6');
}

/** Sanitized cause chain. pg can reject with an empty message while the code sits on a nested error. */
export function describeDbError(err: unknown): string {
  const parts: string[] = [];
  const visit = (value: unknown) => {
    if (parts.length > 4 || value == null) return;
    if (value instanceof AggregateError) {
      for (const item of value.errors) visit(item);
      return;
    }
    if (value instanceof Error) {
      const rawCode = 'code' in value ? value.code : undefined;
      const code =
        typeof rawCode === 'string' || typeof rawCode === 'number'
          ? String(rawCode)
          : '';
      const rawSyscall = 'syscall' in value ? value.syscall : undefined;
      const syscall =
        typeof rawSyscall === 'string' || typeof rawSyscall === 'number'
          ? String(rawSyscall)
          : '';
      const message = safeError(value);
      if (code || syscall || message)
        parts.push([code, syscall, message].filter(Boolean).join(' '));
      const nested = 'cause' in value ? value.cause : undefined;
      if (nested && nested !== value) visit(nested);
      return;
    }
    const message = safeError(value);
    if (message && message !== 'undefined') parts.push(message);
  };
  visit(err);
  return parts.join('; ') || 'unknown database error';
}

@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name);
  private pool:
    | (SqlPool & {
        end: () => Promise<void>;
        connect?: () => Promise<RawPoolClient>;
      })
    | null = null;
  private connected = false;
  private connectPromise: Promise<void> | null = null;
  private reconnectPromise: Promise<boolean> | null = null;
  private readonly gates = new Map<string, Promise<unknown>>();

  constructor(private readonly config: ConfigService) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.connect();
    } catch (err) {
      this.logger.warn(
        `Neon initial connect failed; will retry on health/data access: ${describeDbError(err)}`,
      );
      this.connected = false;
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.close();
  }

  get isConnected(): boolean {
    return this.connected;
  }

  get dbName(): string {
    return this.config.get<string>('database.name') || 'neondb';
  }

  get articlesCollectionName(): string {
    return this.config.get<string>('database.articlesCollection') || 'articles';
  }

  async connect(): Promise<void> {
    const uri = this.config.get<string>('database.uri') || '';
    if (!uri) {
      this.logger.warn('NEON_DATABASE_URL missing — skipping database connect');
      this.connected = false;
      return;
    }

    if (this.connectPromise) {
      await this.connectPromise;
      return;
    }

    this.connectPromise = (async () => {
      if (!this.pool) this.pool = await this.openPool(uri.trim());
      await this.pool.query('SELECT 1');
      await this.pool.query('CREATE SCHEMA IF NOT EXISTS mediasphere');
      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS mediasphere.documents (
          collection text NOT NULL,
          doc_id text NOT NULL,
          doc jsonb NOT NULL,
          exported_at timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY (collection, doc_id)
        )
      `);
      this.connected = true;
      this.logger.log('Neon connected (schema=mediasphere)');
    })();

    try {
      await this.connectPromise;
    } catch (err) {
      this.connected = false;
      throw new Error(describeDbError(err));
    } finally {
      this.connectPromise = null;
    }
  }

  private async openPool(uri: string) {
    const tcp = new Pool({
      connectionString: uri,
      ssl: { rejectUnauthorized: true },
      max: 15,
      connectionTimeoutMillis: 30000,
      idleTimeoutMillis: 60000,
      keepAlive: true,
      // pg connects by hostname, and Node 24 races AAAA records. Railway has
      // no IPv6 route, so that race reports ENETUNREACH plus IPv4 timeouts.
      stream: () => createNeonSocket(),
    });
    try {
      await tcp.query('SELECT 1');
      this.logger.log('Neon connected over IPv4');
      return asSqlPool(tcp);
    } catch (err) {
      await tcp.end().catch(() => undefined);
      if (!isNeonReachabilityError(err)) throw err;
      this.logger.warn(
        `Neon TCP unreachable; using the TLS websocket proxy: ${describeDbError(err)}`,
      );
      return this.openWebSocketPool(uri);
    }
  }

  private async openWebSocketPool(uri: string) {
    // wss provides the TLS session. Do not disable certificate checks.
    neonConfig.useSecureWebSocket = true;
    const pool = new NeonWsPool({
      connectionString: uri,
      max: 15,
      connectionTimeoutMillis: 30000,
      idleTimeoutMillis: 60000,
    });
    await pool.query('SELECT 1');
    this.logger.log('Neon connected over TLS websocket');
    return asSqlPool(pool);
  }

  private isTransientConnectionError(err: unknown): boolean {
    if (isNeonReachabilityError(err)) return true;
    const msg = err instanceof Error ? err.message : String(err ?? '');
    return /Connection terminated|connection error|terminating connection|57P01|57P02|57P03|08006|08003|WebSocket/i.test(
      msg,
    );
  }

  async close(): Promise<void> {
    const current = this.pool;
    this.pool = null;
    this.connected = false;
    if (!current) return;
    try {
      await current.end();
    } catch (err) {
      this.logger.warn('Neon close error: ' + safeError(err));
    }
  }

  async ensureConnected(verify = false): Promise<boolean> {
    if (this.pool && this.connected && !verify) {
      return true;
    }
    if (this.reconnectPromise) return this.reconnectPromise;
    try {
      if (!this.pool) {
        await this.connect();
      } else if (verify) {
        await this.pool.query('SELECT 1');
      }
      this.connected = Boolean(this.pool);
      return this.connected;
    } catch {
      this.connected = false;
      this.reconnectPromise = (async () => {
        try {
          await this.close();
          await this.connect();
          return this.connected;
        } catch {
          this.connected = false;
          return false;
        } finally {
          this.reconnectPromise = null;
        }
      })();
      return this.reconnectPromise;
    }
  }

  private async runWithPoolRecovery<T>(
    work: (pool: NonNullable<DatabaseService['pool']>) => Promise<T>,
  ): Promise<T> {
    await this.ensureConnected();
    if (!this.pool) throw new Error('Neon database is not initialized');
    try {
      return await work(this.pool);
    } catch (err) {
      if (!this.isTransientConnectionError(err)) throw err;
      this.connected = false;
      const reconnected = await this.ensureConnected(true);
      if (!reconnected || !this.pool) throw err;
      return work(this.pool);
    }
  }

  collection(name: string): PgDocumentCollection {
    const delegatingPool: SqlPool = {
      query: (sql, params) =>
        this.runWithPoolRecovery((pool) => pool.query(sql, params)),
    };
    return new PgDocumentCollection(delegatingPool, name, (fn) =>
      this.exclusive(name, fn),
    );
  }

  /** Plain SQL for tables outside the document store (for example uploaded file bytes). */
  async query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
  ): Promise<T[]> {
    const result = await this.runWithPoolRecovery((pool) =>
      pool.query(sql, params),
    );
    return result.rows as T[];
  }

  /** Runs a PostgreSQL transaction on a single checked-out client when supported. */
  async withTransaction<T>(
    fn: (collection: (name: string) => PgDocumentCollection) => Promise<T>,
  ): Promise<T> {
    await this.ensureConnected();
    if (!this.pool) throw new Error('Neon database is not initialized');
    if (typeof this.pool.connect !== 'function') {
      return fn((name) => this.collection(name));
    }
    const client = await this.pool.connect();
    const txPool: SqlPool = {
      query: async (sql, params) => {
        const result = await client.query(sql, params);
        return {
          rows: result.rows as Array<Record<string, unknown>>,
          rowCount: result.rowCount,
        };
      },
    };
    const txCollection = (name: string) =>
      new PgDocumentCollection(txPool, name, (work) => work());
    try {
      await client.query('BEGIN');
      const result = await fn(txCollection);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  articles(): PgDocumentCollection {
    return this.collection(this.articlesCollectionName);
  }

  async ping(): Promise<{ ok: boolean; latencyMs: number }> {
    const started = Date.now();
    const ok = await this.ensureConnected(true);
    if (!ok || !this.pool) throw new Error('Neon database unavailable');
    return {
      ok: true,
      latencyMs: Math.round((Date.now() - started) * 100) / 100,
    };
  }

  private exclusive<T>(name: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.gates.get(name) ?? Promise.resolve();
    const run = previous.then(fn, fn);
    this.gates.set(
      name,
      run.then(
        () => undefined,
        () => undefined,
      ),
    );
    return run;
  }
}
