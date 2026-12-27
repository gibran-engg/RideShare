import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
    { ignores: ["**/node_modules/**", "data/**", "src/admin/public/**", "coverage/**"] },
    js.configs.recommended,
    ...tseslint.configs.recommended,
    {
        files: ["**/*.ts"],
        rules: {
            "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
            "@typescript-eslint/consistent-type-imports": "error",
            "no-console": "off",
            eqeqeq: ["error", "smart"]
        }
    },
    {
        // Everything touching the database is asynchronous: a forgotten `await` returns a Promise where a row was
        // meant (always truthy, never a value), and these two rules are what catch it.
        files: ["src/**/*.ts", "scripts/**/*.ts", "tests/**/*.ts"],
        languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
        rules: {
            "@typescript-eslint/no-floating-promises": "error",
            "@typescript-eslint/no-misused-promises": ["error", { checksVoidReturn: false }]
        }
    },
    {
        // node:test's top-level test() calls are started on purpose and reported by the runner.
        files: ["tests/**/*.ts"],
        rules: { "@typescript-eslint/no-floating-promises": "off" }
    }
);
