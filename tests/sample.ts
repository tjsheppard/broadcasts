import page from "../examples/email-preview.astro?raw";

/** The blocks of the sample email, which the preview page holds and sends to the plugin. */
export const SAMPLE_BODY: Array<Record<string, unknown>> = JSON.parse(/<script type="application\/json" id="sample" is:inline>([\s\S]*?)<\/script>/.exec(page)![1]);
