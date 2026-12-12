import postgres from 'postgres';

export type DbClient = postgres.Sql;

export function createDbClient(databaseUrl: string): DbClient {
  const usesTransactionPooler =
    databaseUrl.includes('-pooler') || databaseUrl.includes('pgbouncer=true');
  return postgres(databaseUrl, {
    max: 10,
    ...(usesTransactionPooler ? { prepare: false } : {}),
    onnotice: () => {}
  });
}
