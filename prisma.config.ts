import "dotenv/config";

import { defineConfig } from "prisma/config";

// The CLI otherwise asks its maker for updates, and a self-hosted app does not call out on its own.
// Every command reads this file before it decides whether to ask.
process.env.CHECKPOINT_DISABLE = "1";

const databaseUrl =
  process.env.DATABASE_URL ??
  "postgresql://stamporama:stamporama@localhost:5432/stamporama";

export default defineConfig({
  schema: "prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: databaseUrl,
  },
});
