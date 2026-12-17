import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MODULES } from "../../src/lib/modules";
import { prismaSchemaFiles } from "../fixtures/prisma-schema";

// **The Prisma schema is one file per module** (#3305, ADR-0092). `prisma/schema.prisma` keeps the
// generator and the datasource and nothing else; every model and enum lives in
// `prisma/models/<module>.prisma`, named after a module of `src/lib/modules.ts`. A table goes in the
// file of the module that mainly writes it, an enum beside its main user — that part is judgement and
// is not checked here; the shape of the folder is.

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const MODULE_NAMES = new Set<string>(MODULES.map((module) => module.name));

describe("the Prisma schema folder (#3305)", () => {
  const files = prismaSchemaFiles().map((file) =>
    path.relative(ROOT, file).split(path.sep).join("/"),
  );

  it("keeps only the generator and the datasource in prisma/schema.prisma", () => {
    const root = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8");
    const blocks = [...root.matchAll(/^(\w+) (\w+) \{/gm)].map(
      ([, kind]) => kind,
    );
    assert.deepEqual(blocks.sort(), ["datasource", "generator"]);
  });

  it("names every other schema file after a module", () => {
    for (const file of files.slice(1)) {
      const match = /^prisma\/models\/([\w-]+)\.prisma$/.exec(file);
      assert.ok(match, `${file} is not prisma/models/<module>.prisma`);
      assert.ok(
        MODULE_NAMES.has(match[1]),
        `${file} names no module of src/lib/modules.ts`,
      );
    }
  });

  it("declares each model and enum once", () => {
    const seen = new Map<string, string>();
    for (const file of files) {
      const text = readFileSync(path.join(ROOT, file), "utf8");
      for (const [, , name] of text.matchAll(/^(model|enum) (\w+) \{/gm)) {
        assert.ok(
          !seen.has(name),
          `${name} is in both ${seen.get(name)} and ${file}`,
        );
        seen.set(name, file);
      }
    }
    assert.ok(seen.size > 0);
  });
});
