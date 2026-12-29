import { emdashPluginTest } from "@emdash-cms/plugin-test/config";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
	plugins: [emdashPluginTest()],
	// Those need a browser, and have a config of their own.
	// Some tests set up several sites in a row, which can take GitHub longer than the usual 5 seconds.
	test: { exclude: [...configDefaults.exclude, "tests/a11y/**"], testTimeout: 30_000 },
});
