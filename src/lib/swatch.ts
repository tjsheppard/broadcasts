import { isAccentColor, isBaseColor, isFont, isRadius, resolveTheme } from "./palette.js";

/**
 * The pictures of the colours, font and corners in the Appearance tab. EmDash shows a picture as large as its file, unless
 * it is wider than its column. So each one is drawn at twice the size on a wide, see-through canvas, which every column
 * shrinks, and stays sharp. They are PNG files, as a plugin cannot serve SVG.
 */
const WIDTH = 540;
const HEIGHT = 72;
/** Of everything that is drawn, from the left and the top. */
const EDGE = 4;
const SIZE = HEIGHT - 2 * EDGE;

/**
 * "Aa" in each font, as a plugin cannot draw text: how much of each pixel is covered, 72 by 48 of them, compressed and in
 * base64. Drawn by a browser in bold Arial and Georgia at 40 pixels.
 */
const LETTERS = {
    sans: "eNrtllGVxCAMRWshFmIBC1jAAhZioRawgAUs1AIWaoGdHSikwIE5w37sR99fO9Pbx0sI3bZHj/5YELXMOcJbYhEjIiaYRc6eOGFtZXBeHL3EURcmHEsclzlLSWPBLCVNjFMnLTUZa0h/4jOmrNukgXzmn9MSyPi/zTZJO2402AnHpmBknbQNd40dQX78vCctKkxwH6TsS1fDzc6hEERyNuTEKKkYuOy7X38nsIaHacoBy673pbEkSe4NBxzDqqT7PY3ahRkH+Fqg6WmQxIo/4CQLR1TV06KqPE4HYbdRVH0fp4PwLs+tvi6NchOO6XLeSaewvMZ5vcogvMvkVR3AdhpOBuFOWT4nTbk/8/twPAh9Wz99cSzfsTgehNT2ky9eYUM7Gbp75zXmegTb2NRwELpeJxh2qM2Gt+yOp5J06VEvR8ek6f5IZQ06Gj5fGcWI5LcHrVBa4vM59uj/6gdWn7iG",
    serif: "eNrtll/VhCAQxa0wFahABSpMBSpQgQpUoIIVqGAFKvChw79VVjyH72EfvE971P0xXO6MLsurV78qpbWW8xgWdsE0Rx8cNYsBf3C2WY4MJDHJcYlj5zA8ZM05bQtnymmIDifO1WngAlHwJ4WqENB2nWYqOxdWOURtwYPoOa2IsCbSABQRZoeRWL2x5grZo9OMj/O8dus00gVZ4t6u0W0tR2afnE4cQyXvwkFryfbwxYmja8D0Hcen9F2dPs7Ks8q5Mwip8qXnNCqFcQ3AdcyJizp7aOtmGrCm3T5praIm0yCpElct/yJTyqkFZafBJHuBjzjQ9jj/LJ8R1/NyBuZugJnrGGLtFMB6lvqmtdrOzGNR19EfwvKAE+/765ima6JxfcRxpz2nPjoCnorzUH/rm7eN6qVgD3HJN4O837V7VIKyoQXLk69GzisG12QFi6JjzWkq+8//GNk8YMoCY8524iwykR2ffDMBKq0kbVvI+CEh5r8AXr36V/0BXJF36Q==",
};
const LETTERS_WIDE = 72;
const LETTERS_HIGH = 48;

interface Canvas {
    pixels: Uint8Array;
    width: number;
    height: number;
}
const canvas = (width: number, height: number): Canvas => ({ pixels: new Uint8Array(width * height * 4), width, height });

type Colour = [number, number, number];
const colour = (hex: string): Colour => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as Colour;

const through = async (bytes: Uint8Array, stream: CompressionStream | DecompressionStream) =>
    new Uint8Array(await new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream)).arrayBuffer());

/** Puts a colour over a pixel, for the part of it that is `covered`. */
function paint({ pixels, width }: Canvas, x: number, y: number, [r, g, b]: Colour, covered: number): void {
    if (covered <= 0) return;
    const at = (y * width + x) * 4;
    const before = (pixels[at + 3] / 255) * (1 - covered);
    const alpha = covered + before;
    [r, g, b].forEach((part, i) => (pixels[at + i] = Math.round((part * covered + pixels[at + i] * before) / alpha)));
    pixels[at + 3] = Math.round(alpha * 255);
}

/** A circle at the left of the canvas, with a smooth edge from sixteen points in each pixel. */
function circle(to: Canvas, fill: (x: number) => Colour): void {
    const r = SIZE / 2;
    for (let y = 0; y < SIZE; y++) {
        for (let x = 0; x < SIZE; x++) {
            let inside = 0;
            for (let i = 0; i < 16; i++) {
                const dx = x + ((i % 4) + 0.5) / 4 - r;
                const dy = y + (Math.floor(i / 4) + 0.5) / 4 - r;
                if (dx * dx + dy * dy <= r * r) inside++;
            }
            paint(to, EDGE + x, EDGE + y, fill(EDGE + x), inside / 16);
        }
    }
}

const CRC = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
});

function chunk(type: string, data: Uint8Array): Uint8Array {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(new TextEncoder().encode(type), 4);
    out.set(data, 8);
    let crc = 0xffffffff;
    for (const byte of out.subarray(4, 8 + data.length)) crc = CRC[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    view.setUint32(8 + data.length, (crc ^ 0xffffffff) >>> 0);
    return out;
}

async function png({ pixels, width, height }: Canvas): Promise<Uint8Array> {
    const head = new Uint8Array(13);
    const view = new DataView(head.buffer);
    view.setUint32(0, width);
    view.setUint32(4, height);
    head.set([8, 6], 8);
    // Each row starts with the way it is filtered, which is not at all.
    const rows = new Uint8Array((width * 4 + 1) * height);
    for (let y = 0; y < height; y++) rows.set(pixels.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
    const parts = [
        Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
        chunk("IHDR", head),
        chunk("IDAT", await through(rows, new CompressionStream("deflate"))),
        chunk("IEND", new Uint8Array(0)),
    ];
    return new Uint8Array(await new Blob(parts as BlobPart[]).arrayBuffer());
}

/** A grey that reads in EmDash's light and dark mode, as a picture cannot follow which one is on. */
const GREY = colour("#7b7b84");

/**
 * One corner, as the preview page draws it: the top and left edge of a square, meeting in a curve. That page has it at 18
 * pixels with a 2 pixel line, and this is the same shape, larger.
 */
function corner(to: Canvas, radius: number): void {
    const line = 6;
    const outer = Math.min(radius * (SIZE / 18), SIZE);
    const inner = Math.max(outer - line, 0);
    /** Whether a point is below and right of a top left corner with this radius, `from` in from the left and top. */
    const within = (px: number, py: number, from: number, r: number) => {
        if (px < from || py < from) return false;
        const [dx, dy] = [Math.max(from + r - px, 0), Math.max(from + r - py, 0)];
        return dx * dx + dy * dy <= r * r;
    };
    for (let y = 0; y < SIZE; y++) {
        for (let x = 0; x < SIZE; x++) {
            let inside = 0;
            for (let i = 0; i < 16; i++) {
                const px = x + ((i % 4) + 0.5) / 4;
                const py = y + (Math.floor(i / 4) + 0.5) / 4;
                if (within(px, py, 0, outer) && !within(px, py, line, inner)) inside++;
            }
            paint(to, EDGE + x, EDGE + y, GREY, inside / 16);
        }
    }
}

/** How far a point is from the line between two others. */
function fromLine(px: number, py: number, [ax, ay]: [number, number], [bx, by]: [number, number]): number {
    const [dx, dy] = [bx - ax, by - ay];
    const along = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(px - ax - along * dx, py - ay - along * dy);
}

/**
 * Where the logo or icon would be: a dashed frame with the outline of a picture in it. It is narrower than the others, as
 * the column that it is in is too.
 */
function empty(role: "logo" | "icon"): Canvas {
    const to = canvas(340, 64);
    const [wide, high] = [role === "logo" ? 200 : 64, 64];
    const [cx, cy] = [wide / 2, high / 2];
    // Mountains and a sun.
    const peaks: Array<[number, number]> = [[cx - 16, cy + 12], [cx - 5, cy - 1], [cx + 2, cy + 6], [cx + 7, cy + 1], [cx + 16, cy + 12]];
    const drawn = (px: number, py: number) => {
        const across = py < 3 || py >= high - 3;
        const down = px < 3 || px >= wide - 3;
        // Dashes of 10 with gaps of 6, ending in a corner on each side.
        if ((across && px % 18 < 12) || (down && py % 17.3 < 12)) return true;
        if (Math.hypot(px - cx - 8, py - cy + 9) <= 4) return true;
        return peaks.slice(1).some((point, i) => fromLine(px, py, peaks[i], point) <= 1.8);
    };
    for (let y = 0; y < high; y++) {
        for (let x = 0; x < wide; x++) {
            let inside = 0;
            for (let i = 0; i < 16; i++) if (drawn(x + ((i % 4) + 0.5) / 4, y + (Math.floor(i / 4) + 0.5) / 4)) inside++;
            paint(to, x, y, GREY, inside / 16);
        }
    }
    return to;
}

/** The picture of one choice, or null when there is no such choice. */
export async function drawSwatch(show: unknown, value: unknown): Promise<Uint8Array | null> {
    if (show === "none") return value === "logo" || value === "icon" ? png(empty(value)) : null;
    const pixels = canvas(WIDTH, HEIGHT);
    // Both halves of a colour, as the preview page shows them: light mode on the left and dark mode on the right.
    const halves = (light: string, dark: string) => circle(pixels, (x) => colour(x < EDGE + SIZE / 2 ? light : dark));
    if (show === "base" && isBaseColor(value)) {
        const theme = resolveTheme(value);
        halves(theme.muted, theme.dark.muted);
    } else if (show === "accent" && isAccentColor(value)) {
        const theme = resolveTheme(undefined, value);
        halves(theme.accent, theme.dark.accent);
    } else if (show === "radius" && isRadius(value)) {
        corner(pixels, parseInt(resolveTheme(undefined, undefined, undefined, value).radius.button, 10));
    } else if (show === "font" && isFont(value)) {
        const letters = await through(Uint8Array.from(atob(LETTERS[value as keyof typeof LETTERS]), (char) => char.charCodeAt(0)), new DecompressionStream("deflate"));
        // The samples have room around the letters. Without it they start where the other pictures do.
        const columns = [...letters.keys()].filter((i) => letters[i] > 0).map((i) => i % LETTERS_WIDE);
        const [left, top] = [EDGE - Math.min(...columns), EDGE + (SIZE - LETTERS_HIGH) / 2];
        letters.forEach((covered, i) => {
            if (covered > 0) paint(pixels, left + (i % LETTERS_WIDE), top + Math.floor(i / LETTERS_WIDE), GREY, covered / 255);
        });
    } else {
        return null;
    }
    return png(pixels);
}
