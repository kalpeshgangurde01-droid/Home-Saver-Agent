import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

export const getDbConfig = () => {
  const host = process.env['SQL_HOST'] || process.env['POSTGRES_HOST'];
  const user = process.env['SQL_USER'] || process.env['POSTGRES_USER'];
  const password = process.env['SQL_PASSWORD'] || process.env['POSTGRES_PASSWORD'];
  const database = process.env['SQL_DB_NAME'] || process.env['POSTGRES_DATABASE'];
  const port = process.env['SQL_PORT'] ? Number(process.env['SQL_PORT']) : undefined;
  const sslEnabled =
    process.env['SQL_SSL'] === 'true' ||
    (!process.env['SQL_HOST'] && Boolean(process.env['POSTGRES_HOST']));

  return { host, user, password, database, port, sslEnabled };
};

export const createPool = () => {
  if (!global._postgresPool) {
    const cfg = getDbConfig();
    global._postgresPool = new Pool({
      host: cfg.host,
      port: cfg.port,
      user: cfg.user,
      password: cfg.password,
      database: cfg.database,
      ssl: cfg.sslEnabled ? { rejectUnauthorized: true } : false,
      max: 10,
      connectionTimeoutMillis: 15000,
    });

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

const pool = createPool();
export const db = drizzle(pool, { schema });
