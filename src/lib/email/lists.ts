import type { RenderContext, Rendered } from "./html.js";
import { renderInline } from "./inline.js";
import type { Theme } from "../palette.js";
import { bodyText } from "./parts.js";

interface List {
    ordered: boolean;
    level: number;
    id: string;
    /** Which item the list sits in, so equal ids under different items count separately. */
    parent: string;
    base: number;
    items: Item[];
}

interface Item {
    key: string;
    content: Rendered;
    lists: List[];
}

function listLevel(value: unknown): number {
    return typeof value === "number" && Number.isInteger(value) && value >= 1 ? value : 1;
}

function listStart(value: unknown): number {
    return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 2_147_483_647 ? value : 1;
}

/**
 * Portable Text stores a list as flat blocks with a level. This follows the rules EmDash uses on the site:
 * a change of type, or of a numbered list's id, starts a new list, and a list hangs off the nearest
 * shallower item, or stands alone when there is none.
 */
function buildLists(blocks: Array<Record<string, unknown>>, c: RenderContext): List[] {
    const roots: List[] = [];
    let open: List[] = [];
    let previous: { level: number; item: Item }[] = [];

    blocks.forEach((block, index) => {
        const level = listLevel(block.level);
        const ordered = block.listItem === "number";
        const id = ordered && typeof block.listId === "string" ? block.listId.trim() : "";
        open = open.filter((list) => list.level <= level);
        previous = previous.filter((entry) => entry.level <= level);

        const parent = previous.filter((entry) => entry.level < level).at(-1)?.item;
        const parentKey = parent?.key ?? "root";
        let list = open.find((candidate) => candidate.level === level);
        if (!list || list.ordered !== ordered || list.id !== id || list.parent !== parentKey) {
            open = open.filter((candidate) => candidate !== list);
            list = { ordered, level, id, parent: parentKey, base: id ? listStart(block.listStart) : 1, items: [] };
            open.push(list);
            (parent?.lists ?? roots).push(list);
        }

        const item: Item = {
            key: `${parentKey}/${index}`,
            content: renderInline(block.children, block.markDefs, c),
            lists: [],
        };
        list.items.push(item);
        previous = [...previous.filter((entry) => entry.level < level), { level, item }];
    });
    return roots;
}

/**
 * The first number of a list. A list with the same id as an earlier one carries on from it: top-level lists
 * anywhere in the body, nested ones only within the same item.
 */
function firstNumber(list: List, c: RenderContext, nestedCounts: Map<string, number>): number {
    if (!list.id) return list.base;
    const counts = list.parent === "root" ? c.listCounts : nestedCounts;
    const key = JSON.stringify([list.parent, list.level, list.id]);
    const count = counts.get(key) ?? 0;
    counts.set(key, count + list.items.length);
    return list.base + count;
}

export const listItemHtml = (html: string) => `<li style="margin:0 0 6px;">${html}</li>`;

export function listHtml(ordered: boolean, start: number, items: string, nested: boolean, t: Theme): string {
    const tag = ordered ? "ol" : "ul";
    // Indented by margin, not padding: classic Outlook ignores the padding of lists.
    const margin = nested ? "6px 0 0 24px" : "0 0 16px 24px";
    return `<${tag}${start === 1 ? "" : ` start="${start}"`} class="em-text" style="margin:${margin};padding:0;${bodyText(t)}">${items}</${tag}>`;
}

function renderList(list: List, c: RenderContext, nestedCounts: Map<string, number>, depth = 0): Rendered {
    const start = list.ordered ? firstNumber(list, c, nestedCounts) : 1;
    const html: string[] = [];
    const text: string[] = [];
    list.items.forEach((item, index) => {
        const nested = item.lists.map((child) => renderList(child, c, nestedCounts, depth + 1));
        html.push(listItemHtml(`${item.content.html}${nested.map((n) => n.html).join("")}`));
        const marker = list.ordered ? `${start + index}.` : "-";
        text.push(`${"  ".repeat(depth)}${marker} ${item.content.text}`, ...nested.map((n) => n.text));
    });
    return {
        html: listHtml(list.ordered, start, html.join(""), depth > 0, c.theme),
        text: text.join("\n"),
    };
}

/** Renders a run of consecutive list items, which may hold several lists. */
export function renderLists(blocks: Array<Record<string, unknown>>, c: RenderContext): Rendered {
    const nestedCounts = new Map<string, number>();
    const lists = buildLists(blocks, c).map((list) => renderList(list, c, nestedCounts));
    return { html: lists.map((l) => l.html).join("\n"), text: lists.map((l) => l.text).join("\n\n") };
}
