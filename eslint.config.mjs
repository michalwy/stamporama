import nextCoreWebVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

/** `no-restricted-syntax` takes one list per file, so what holds for all of `src/` has a name. */
const EVERYWHERE_IN_SRC = [
  {
    selector: "MemberExpression[object.name='process'][property.name=/^(stdout|stderr)$/]",
    message: "Write to the log with src/lib/platform/server-log.ts."
  },
  {
    selector:
      "CallExpression[callee.name=/^log(Info|Warning|Error)$/] :matches(MemberExpression[property.name=/^(message|stack|detail)$/], CallExpression[callee.name='String'])",
    message: "Hand the error over as the last argument: its message can hold what somebody typed."
  },
  {
    selector:
      "CallExpression[callee.name=/^log(Info|Warning|Error)$/] > TemplateLiteral.arguments > Identifier.expressions[name=/^(e|err|error)$/]",
    message: "Hand the error over as the last argument: its message can hold what somebody typed."
  },
  {
    selector:
      "NewExpression[callee.name='Error'] > :matches(Literal[value=/not found/i], TemplateLiteral:has(TemplateElement[value.raw=/not found/i])).arguments",
    message: "Throw a NotFoundError (src/lib/platform/not-found.ts): a route answers a plain Error as a fault."
  }
];

const IN_ROUTES = [
  {
    selector: "CatchClause > BlockStatement > ReturnStatement Literal[value=404]",
    message: "This answers 404 whatever was thrown, and nobody learns of a fault. Return routeError(error) (src/lib/platform/route-error.ts)."
  },
  {
    selector: "CatchClause > BlockStatement:not(:has(CallExpression[callee.name='logError'])) > ReturnStatement Literal[value=500]",
    message: "A fault is logged. Return routeError(error) (src/lib/platform/route-error.ts), or call logError first."
  }
];

const eslintConfig = [
  ...nextCoreWebVitals,
  ...nextTypescript,
  {
    // `eslint-config-next` sets `react.version: "detect"`, and on ESLint 10 that one word crashes
    // the whole run: `eslint-plugin-react` 7.37.5 detects the version through
    // `context.getFilename()`, which ESLint 10 removed, and it only takes that path when the value
    // is literally `"detect"` (#1052). Naming the version skips it. This is the workaround
    // vercel/next.js#89764 points at while jsx-eslint/eslint-plugin-react#3977 is open.
    //
    // It must match the `react` in `package.json`: a stale value only changes which version-gated
    // rule branches run, so it would go wrong quietly, and `tests/unit/eslint-react-version.test.ts`
    // is what makes it loud. Delete this object once an `eslint-plugin-react` that declares ESLint 10 reaches the lockfile.
    settings: {
      react: {
        version: "19.3"
      }
    }
  },
  {
    // The extension is a separate workspace package with its own tsconfig, chrome globals, and
    // typecheck (`extension/`); the app's Next lint config does not apply to it.
    // `.claude/**` holds agent scratch space — plans and git worktrees, whose copies of the repo
    // would otherwise be linted a second time (and under paths the `extension/**` ignore misses).
    ignores: [
      ".next/**",
      // The typecheck's copy of `.next/types` and of `next-env.d.ts`, made by
      // `scripts/static-checks.sh` (#881) and generated code like their originals.
      ".next-typecheck/**",
      "out/**",
      "build/**",
      "next-env.d.ts",
      "extension/**",
      ".claude/**"
    ]
  },
  {
    // No `files:`, so this reaches everything ESLint reads — which is what is wanted, and what is
    // safe here: `@typescript-eslint` is registered by `typescript-eslint`'s own `base` config,
    // which carries no `files:` either, so the rule below resolves for every extension.
    linterOptions: {
      reportUnusedDisableDirectives: "error"
    },
    rules: {
      "@typescript-eslint/no-unused-vars": "error"
    }
  },
  {
    // The server's log holds nothing that somebody typed (#3653): every line goes through
    // `src/lib/platform/server-log.ts`, which takes an error as its last argument and leaves its message
    // out unless it is known. `tests/unit/server-log-guard.test.ts` holds these rules.
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/lib/platform/server-log.ts"],
    rules: {
      "no-console": "error",
      "no-restricted-syntax": ["error", ...EVERYWHERE_IN_SRC]
    }
  },
  {
    // A route tells what is not there from a fault (#3686): `routeError` in `src/lib/platform/route-error.ts`.
    // Said again in full, because this list replaces the one above. `tests/unit/route-error.test.ts` holds it.
    files: ["src/app/api/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": ["error", ...EVERYWHERE_IN_SRC, ...IN_ROUTES]
    }
  },
  {
    // `react-hooks` is the one plugin referenced here that is *not* registered for everything:
    // `eslint-config-next`'s `next` config object registers it under this exact glob, and `cjs` is
    // not in it (`cts` is). A rule naming a plugin that is not registered for the file being linted
    // is a **configuration error** rather than a violation, so it aborts the whole run with exit 2
    // before a line of code is read — an *empty* `.cjs` file anywhere under a linted path was
    // enough, which is what made this a config defect rather than a lint failure (#1126).
    //
    // Of the two candidate fixes this is the narrow one: scope the rule to where its plugin exists,
    // rather than widen the glob `eslint-config-next` registers its plugins under. Widening would
    // run all 67 of that config's React/Next rules over CommonJS scripts that have no React in
    // them, and would mean either reaching into the upstream array's shape or taking a direct
    // dependency on `eslint-plugin-react-hooks` to register it ourselves.
    //
    // `tests/fixtures/lint/commonjs-regression.cjs` is what keeps `pnpm lint` exercising this at
    // all; there is no other `.cjs` file in the repository.
    files: ["**/*.{js,jsx,mjs,ts,tsx,mts,cts}"],
    rules: {
      "react-hooks/exhaustive-deps": "error"
    }
  }
];

export default eslintConfig;
