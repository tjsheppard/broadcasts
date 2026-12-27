import type { Block } from "@emdash-cms/blocks";
import { ACCENT_SWATCHES, BASE_SWATCHES, type Swatch } from "./palette.js";

const ROW_HEIGHT = 26;
/** Percentages of the width. */
const NAMES = 22;
const GAP = 1;

/**
 * EmDash has no colour swatch, so this is a chart without any data: one row for each name, and one empty grid for each
 * column of colours. The grids' axes paint the rows from a plain list, which takes far fewer of the 2,000 values
 * EmDash allows in a page than a bar for each colour.
 */
function swatches(rows: Swatch[]): Block {
    const columns = rows[0].colors.map((_, index) => rows.map((row) => row.colors[index]));
    const width = (100 - NAMES) / columns.length;
    const hidden = { show: false };
    const bare = { axisLine: hidden, axisTick: hidden };
    return {
        type: "chart",
        config: {
            chart_type: "custom",
            height: rows.length * ROW_HEIGHT,
            options: {
                grid: columns.map((_, index) => ({
                    left: `${NAMES + index * width}%`,
                    width: `${width - GAP}%`,
                    top: 0,
                    bottom: 0,
                })),
                xAxis: columns.map((_, gridIndex) => ({ gridIndex, show: false })),
                yAxis: [
                    { type: "category", inverse: true, data: rows.map((row) => row.label), ...bare },
                    ...columns.map((color, gridIndex) => ({
                        gridIndex,
                        inverse: true,
                        min: 0,
                        max: rows.length,
                        interval: 1,
                        axisLabel: hidden,
                        splitLine: hidden,
                        splitArea: { show: true, areaStyle: { color } },
                        ...bare,
                    })),
                ],
            },
        },
    };
}

/** Shows what the colour names in the branding form look like. */
export const colourGuide = (): Block => ({
    type: "columns",
    columns: [
        [
            { type: "section", text: "Colour guide" },
            { type: "context", text: "Base colours, from their lighter to their darker shades." },
            swatches(BASE_SWATCHES),
        ],
        [
            {
                type: "context",
                text: "Accent colours. From left to right: links, buttons, and links in dark mode. Pale colours use a darker shade for links, so they stay readable.",
            },
            swatches(ACCENT_SWATCHES),
        ],
    ],
});
