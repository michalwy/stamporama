import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The Prisma schema is a folder (#3305): `prisma.config.ts` points Prisma at `prisma/`, which reads
// every `.prisma` file under it — `prisma/schema.prisma` holds the generator and the datasource, and
// the models live in `prisma/models/<module>.prisma`. A test that reads the schema as text reads all
// of it through here, so a model moved between module files never drops out of a check.

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const PRISMA = path.join(ROOT, "prisma");

/** Every `.prisma` file Prisma reads, as absolute paths in a stable order (the root file first). */
export function prismaSchemaFiles(): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (full !== path.join(PRISMA, "migrations")) walk(full);
      } else if (entry.name.endsWith(".prisma")) found.push(full);
    }
  };
  walk(PRISMA);
  const root = path.join(PRISMA, "schema.prisma");
  return [root, ...found.filter((file) => file !== root).sort()];
}

/** The whole schema as one text: every file Prisma reads, joined by a blank line. */
export function readPrismaSchema(): string {
  return prismaSchemaFiles()
    .map((file) => readFileSync(file, "utf8"))
    .join("\n\n");
}
