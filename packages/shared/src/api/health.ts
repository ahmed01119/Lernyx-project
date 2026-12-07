import { z } from 'zod';

// Response of GET /api/v1/health. Shared so the web app and monitoring read the same shape.
export const healthResponseSchema = z.object({
  data: z.object({
    status: z.literal('ok'),
    version: z.string(),
    time: z.iso.datetime(),
  }),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;
