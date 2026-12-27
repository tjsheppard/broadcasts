/** What classic Outlook reads of an email, and what every other client reads. */
export function outlookView(html: string): string {
    return html
        .replace(/<!--\[if !mso\]><!-->[\s\S]*?<!--<!\[endif\]-->/g, "")
        .replace(/<!--\[if mso\]>([\s\S]*?)<!\[endif\]-->/g, "$1");
}

export function modernView(html: string): string {
    return html
        .replace(/<!--\[if !mso\]><!-->([\s\S]*?)<!--<!\[endif\]-->/g, "$1")
        .replace(/<!--\[if mso\]>[\s\S]*?<!\[endif\]-->/g, "");
}
