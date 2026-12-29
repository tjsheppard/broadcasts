import { fileURLToPath } from "node:url";
import { defineConfig } from "astro/config";

/** A website with nothing but the files that site owners copy, which the test puts in it. */
export default defineConfig({
	devToolbar: { enabled: false },
	vite: { resolve: { alias: { emdash: fileURLToPath(new URL("./emdash.js", import.meta.url)) } } },
});
