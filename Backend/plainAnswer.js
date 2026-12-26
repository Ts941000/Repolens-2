'use strict';

// Strip presentation markers only from generated prose. Preserve source excerpts verbatim.
module.exports = function plainAnswer(text) {
    if (text.startsWith("Source search ·")) return text;
    let fence = null;
    let headers = null;
    const out = [];
    const clean = line => line
        .replace(/^\*([^*]+)\*\*$/, "$1")
        .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, "$1 ($2)")
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/(^|\s)\*([^*\s](?:[^*]*?\S)?)\*(?=\s|$|[.,)])/g, "$1$2")
        .replace(/\x60([^\x60]+)\x60/g, "$1");
    const cells = line => line.trim().slice(1,-1).split("|").map(cell => clean(cell.trim()));
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const marker = line.trim().match(/^(\x60{3,}|~{3,})/);
        if (fence) {
            if (line.trim() === fence) fence = null;
            else out.push(line);
            continue;
        }
        if (marker) { fence = marker[1]; continue; }
        if (/^\s*\|.*\|\s*$/.test(line)) {
            if (/^\s*\|(?:\s*:?-{3,}:?\s*\|)+\s*$/.test(lines[i+1] || "")) {
                headers = cells(line);
                i++;
                continue;
            }
            if (headers) {
                out.push(cells(line).map((value,j) => headers[j] ? headers[j] + " — " + value : value).join(". "));
                continue;
            }
        }
        headers = null;
        if (/^\s*(?:-{3,}|\*{3,})\s*$/.test(line)) continue;
        out.push(clean(line.replace(/^\s{0,3}(?:#{1,6}|[-*+>])\s+/, "")));
    }
    return out.join("\n");
};

