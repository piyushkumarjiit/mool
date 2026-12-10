import js from "@eslint/js";
import eslintConfigPrettier from "eslint-config-prettier";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: ["node_modules/**", "dist/**", "build/**", "coverage/**", ".expo/**"],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // Metro loads its config as CommonJS under Node.
    files: ["app/metro.config.js"],
    languageOptions: {
      sourceType: "commonjs",
      globals: { require: "readonly", module: "writable", __dirname: "readonly" },
    },
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
  eslintConfigPrettier,
);
