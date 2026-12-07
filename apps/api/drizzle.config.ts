import { defineConfig } from 'drizzle-kit';

// Migrations are generated from the Drizzle schema, then reviewed and extended by hand with what
// Drizzle cannot express (row-level security, partitioning, grants). See docs/requirements.md, 8.5.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/database/schema.ts',
  out: './drizzle',
  casing: 'snake_case',
});
