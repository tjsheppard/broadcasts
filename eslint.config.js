import astro from "eslint-plugin-astro";
import tsParser from "./tests/a11y/parser.js";

/**
 * Only the files that site owners copy, as those have to pass the lint of their site too. These are the rules for Astro files and
 * for accessibility that most sites have. What they cannot see, such as colours, is in tests/a11y.
 */
export default [
	{ ignores: ["**/*", "!examples", "!examples/**"] },
	...astro.configs["flat/recommended"],
	...astro.configs["flat/jsx-a11y-recommended"],
	{ files: ["**/*.astro"], languageOptions: { parserOptions: { parser: tsParser, extraFileExtensions: [".astro"] } } },
	// The preview page is in src/pages/ once it is copied.
	{ files: ["examples/email-preview.astro"], rules: { "astro/no-prerender-export-outside-pages": "off" } },
	{ files: ["**/*.ts"], languageOptions: { parser: tsParser } },
];
