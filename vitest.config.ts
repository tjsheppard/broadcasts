import { emdashPluginTest } from "@emdash-cms/plugin-test/config";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
	plugins: [emdashPluginTest()],
	// Those need a browser, and have a config of their own.
	test: { exclude: [...configDefaults.exclude, "tests/a11y/**"] },
});
