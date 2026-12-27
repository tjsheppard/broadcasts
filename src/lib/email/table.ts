import { isRecord, positiveNumber, records, type RenderContext, type Rendered } from "./html.js";
import { renderInline } from "./inline.js";
import { contentTable, tableCell } from "./parts.js";

/** From this many columns a table gets tight on a phone. */
const WIDE_TABLE_COLUMNS = 5;
const ALIGNMENTS = new Set(["left", "center", "right", "justify"]);

const cellsOf = (row: Record<string, unknown>): unknown[] => (Array.isArray(row.cells) ? row.cells : []);

const spanOf = (value: unknown, max: number) => Math.min(Math.max(1, positiveNumber(value) ?? 1), Math.max(1, max));

function cellContent(cell: unknown, tableDefs: unknown, c: RenderContext, header: boolean): Rendered {
    // Older content can hold plain strings in place of cells or their text.
    const content = isRecord(cell) ? cell.content : cell;
    const children = typeof content === "string" ? [{ _type: "span", text: content }] : content;
    const defs = isRecord(cell) ? [...records(cell.markDefs), ...records(tableDefs)] : [];
    return renderInline(children, defs, c, header ? c.theme.head : c.theme.text);
}

/** Column widths set in the editor, as percentages of the email. Null unless every column has one. */
function columnShares(cells: unknown[]): number[] | null {
    const widths = cells.map((cell) => {
        const parts = isRecord(cell) && Array.isArray(cell.colwidth) ? cell.colwidth.map(positiveNumber) : [];
        return parts.length > 0 && parts.every((part) => part !== null)
            ? parts.reduce<number>((sum, part) => sum + (part ?? 0), 0)
            : null;
    });
    if (widths.length === 0 || widths.some((width) => width === null)) return null;
    const total = widths.reduce<number>((sum, width) => sum + (width ?? 0), 0);
    return widths.map((width) => Math.round(((width ?? 0) / total) * 100));
}

export function renderTable(block: Record<string, unknown>, c: RenderContext): Rendered {
    const rows = records(block.rows);
    const firstRow = rows.findIndex((row) => cellsOf(row).length > 0);
    if (firstRow < 0) return { html: "", text: "" };

    // Imported tables mark the header on the table; the editor marks each cell.
    const promoteHeader =
        block.hasHeaderRow === true && !cellsOf(rows[firstRow]).some((cell) => isRecord(cell) && "isHeader" in cell);
    const shares = columnShares(cellsOf(rows[firstRow]));

    let columns = 0;
    let hasText = false;
    /** The first row whose left column is not taken by a cell that reaches down from above. */
    let leftFree = 0;
    const html: string[] = [];
    const text: string[] = [];
    rows.forEach((row, rowIndex) => {
        let rowColumns = 0;
        const rowText: string[] = [];
        const cells = cellsOf(row).map((cell, cellIndex) => {
            const options = isRecord(cell) ? cell : {};
            const header = options.isHeader === true || (promoteHeader && rowIndex === firstRow);
            const colspan = spanOf(options.colspan, 100);
            const rowspan = spanOf(options.rowspan, rows.length - rowIndex);
            const align =
                typeof options.textAlign === "string" && ALIGNMENTS.has(options.textAlign) ? options.textAlign : "left";
            const content = cellContent(cell, block.markDefs, c, header);
            rowColumns += colspan;
            rowText.push(content.text.replace(/\s*\n\s*/g, " ").trim());
            if (content.text.trim()) hasText = true;

            const attributes = [
                colspan > 1 ? ` colspan="${colspan}"` : "",
                rowspan > 1 ? ` rowspan="${rowspan}"` : "",
                shares && rowIndex === firstRow ? ` width="${shares[cellIndex]}%"` : "",
            ].join("");
            const atLeft = cellIndex === 0 && rowIndex >= leftFree;
            if (atLeft) leftFree = rowIndex + rowspan;
            return tableCell(content.html, c.theme, { header, align, attributes, atTop: rowIndex === firstRow, atLeft });
        });
        columns = Math.max(columns, rowColumns);
        html.push(`<tr>${cells.join("")}</tr>`);
        if (rowText.some(Boolean)) text.push(rowText.join(" | "));
    });
    if (!hasText) return { html: "", text: "" };

    if (columns >= WIDE_TABLE_COLUMNS) {
        c.notes.add(`A table with ${columns} columns may look cramped on phones.`);
    }
    return {
        html: contentTable(html.join(""), c.theme),
        text: text.join("\n"),
    };
}
