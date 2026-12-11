import postgres from 'postgres';

export type DbClient = postgres.Sql;

export function createDbClient(databaseUrl: string): DbClient {
  return postgres(databaseUrl, {
    max: 10,
    onnotice: () => {}
  });
}
