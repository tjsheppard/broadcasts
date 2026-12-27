import type { Block } from "@emdash-cms/blocks";
import { ACCENT_SWATCHES, BASE_SWATCHES, type Swatch } from "./palette.js";

const ROW_HEIGHT = 26;
/** Percentages of the width. The wider gap separates light mode from dark mode. */
const NAMES_WIDTH = 20;
const GAP = 0.5;
const MODE_GAP = 2.5;

const hidden = { show: false };
const bare = { axisLine: hidden, axisTick: hidden };

/**
 * EmDash has no colour swatch, so this is a chart without any data: one row for each name, and one empty grid for each
 * column of colours. The grids' axes paint the rows from a plain list, which takes far fewer of the 2,000 values
 * EmDash allows in a page than a bar for each colour.
 */
function swatches(rows: Swatch[], parts: string[], headingHeight: number): Block {
    const headings = ["Light", "Dark"].flatMap((mode) => parts.map((part) => `${mode}\n${part}`.trim()));
    const step = (100 - NAMES_WIDTH - MODE_GAP) / headings.length;
    return {
        type: "chart",
        config: {
            chart_type: "custom",
            height: rows.length * ROW_HEIGHT + headingHeight,
            options: {
                grid: headings.map((_, index) => ({
                    left: `${NAMES_WIDTH + index * step + (index < parts.length ? 0 : MODE_GAP)}%`,
                    width: `${step - GAP}%`,
                    top: headingHeight,
                    bottom: 0,
                })),
                xAxis: headings.map((heading, gridIndex) => ({
                    gridIndex,
                    type: "category",
                    position: "top",
                    data: [heading],
                    ...bare,
                })),
                yAxis: [
                    { type: "category", inverse: true, data: rows.map((row) => row.label), axisLabel: { interval: 0 }, ...bare },
                    ...headings.map((_, gridIndex) => ({
                        gridIndex,
                        inverse: true,
                        min: 0,
                        max: rows.length,
                        interval: 1,
                        axisLabel: hidden,
                        splitLine: hidden,
                        splitArea: { show: true, areaStyle: { color: rows.map((row) => row.colors[gridIndex]) } },
                    })),
                ],
            },
        },
    };
}

/** Shows what the colour names in the branding form look like. Closed at first, as it is only needed when choosing. */
export const colourGuide = (): Block => ({
    type: "accordion",
    label: "See what the colours look like",
    blocks: [
        { type: "context", text: "Base colours, for the page background and all text." },
        swatches(BASE_SWATCHES, ["page", "text", "small\ntext"], 52),
        { type: "context", text: "Accent colours, for buttons and the lines under links." },
        swatches(ACCENT_SWATCHES, [""], 28),
    ],
});
