import { APP_NAME, healthResponseSchema, type HealthResponse } from '@tandem/shared';

const placeholderStatus: HealthResponse = healthResponseSchema.parse({
  status: 'ok',
  service: APP_NAME,
  database: 'ok'
});

export function App() {
  return (
    <main>
      <h1>{placeholderStatus.service}</h1>
      <p>Workspace ready</p>
    </main>
  );
}
