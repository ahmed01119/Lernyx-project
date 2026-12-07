import { healthResponseSchema } from '@edu/shared';
import { HealthController } from './health.controller.js';

describe('HealthController', () => {
  it('returns a response that matches the shared health schema', () => {
    const response = new HealthController().check();
    expect(healthResponseSchema.safeParse(response).success).toBe(true);
    expect(response.data.status).toBe('ok');
  });
});
