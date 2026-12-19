import { defineConfig } from "vite-plus";

const ignorePatterns = ["**/.output/**", "**/.wxt/**", "**/.wrangler/**", "**/dist/**", ".local/**"];
export default defineConfig({
  fmt: { ignorePatterns, printWidth: 120, trailingComma: "none", sortPackageJson: false },
  lint: { ignorePatterns, options: { typeAware: true, typeCheck: true } },
  test: { testTimeout: 15000 }
});
