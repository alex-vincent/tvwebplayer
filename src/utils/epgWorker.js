/**
 * EPG worker: downloads and parses an XMLTV file off the main thread.
 *
 * Input:  { url, keys: string[], from: ms, to: ms, pastKeys?: string[], pastFrom?: ms }
 * Output: { ok: true, data: { channelKey: [{ title, description, startMs, endMs }] }, programmes }
 *      or { ok: false, error }
 *
 * Only channels whose id is in `keys` (when given) and programmes overlapping
 * [from, to] are kept, which keeps memory and storage small. Channels in `pastKeys` (those with
 * catch-up) keep programmes from pastFrom instead.
 */

const PROGRAMME_RE = /<programme\b([^>]*)>([\s\S]*?)<\/programme>/g;
const TITLE_RE = /<title\b[^>]*>([\s\S]*?)<\/title>/;
const DESC_RE = /<desc\b[^>]*>([\s\S]*?)<\/desc>/;
const SUB_TITLE_RE = /<sub-title\b[^>]*>([\s\S]*?)<\/sub-title>/;
const TIME_RE = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*(?:([+-])(\d{2}):?(\d{2}))?/;
const MAX_DESC = 300;

const attr = (attrs, name) => {
    const m = attrs.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`));
    return m ? decode(m[1] ?? m[2]) : null;
};

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (text) => {
    if (!text) return '';
    return text
        .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
        .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code) => {
            if (code[0] === '#') {
                const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
                return Number.isFinite(n) ? String.fromCodePoint(n) : match;
            }
            return ENTITIES[code.toLowerCase()] ?? match;
        })
        .trim();
};

/** Parses XMLTV time "YYYYMMDDHHmmss +HHMM" to epoch ms (no offset = UTC). */
const parseTime = (value) => {
    const m = value && value.match(TIME_RE);
    if (!m) return NaN;
    let t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
    if (m[7]) {
        const offset = (+m[8] * 60 + +m[9]) * 60000;
        t += m[7] === '+' ? -offset : offset;
    }
    return t;
};

const readText = async (response) => {
    const buffer = new Uint8Array(await response.arrayBuffer());
    // Raw .gz file (not decoded by the browser): decompress it
    if (buffer[0] === 0x1f && buffer[1] === 0x8b && typeof DecompressionStream !== 'undefined') {
        const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
        return new Response(stream).text();
    }
    return new TextDecoder().decode(buffer);
};

const parse = (xml, keys, from, to, pastKeys, pastFrom) => {
    const wanted = keys && keys.length ? new Set(keys) : null;
    const past = pastKeys && pastKeys.length && pastFrom < from ? new Set(pastKeys) : null;
    const data = {};
    let programmes = 0;

    PROGRAMME_RE.lastIndex = 0;
    let match;
    while ((match = PROGRAMME_RE.exec(xml))) {
        const attrs = match[1];
        const channel = attr(attrs, 'channel');
        if (!channel || (wanted && !wanted.has(channel))) continue;

        const startMs = parseTime(attr(attrs, 'start'));
        const endMs = parseTime(attr(attrs, 'stop'));
        if (!Number.isFinite(startMs)) continue;
        const end = Number.isFinite(endMs) ? endMs : startMs;
        if (end < (past?.has(channel) ? pastFrom : from) || startMs > to) continue;

        const body = match[2];
        const title = decode(body.match(TITLE_RE)?.[1]);
        let description = decode(body.match(DESC_RE)?.[1]);
        if (description.length > MAX_DESC) description = description.slice(0, MAX_DESC) + '…';

        // Sub-titles often name the teams ("Vikings at Patriots"): the sports page uses them
        const subTitle = decode(body.match(SUB_TITLE_RE)?.[1]);
        const programme = { title, description, startMs, endMs: end };
        if (subTitle && subTitle !== title) programme.subTitle = subTitle;
        (data[channel] ||= []).push(programme);
        programmes++;
    }

    for (const list of Object.values(data)) {
        list.sort((a, b) => a.startMs - b.startMs);
    }
    return { data, programmes };
};

self.onmessage = async (event) => {
    const { url, keys, from, to, pastKeys, pastFrom } = event.data;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 120000);

    try {
        let response;
        try {
            response = await fetch(url, {
                signal: controller.signal,
                headers: { Accept: 'application/xml, text/xml, */*' },
            });
        } catch (err) {
            if (err.name === 'AbortError') throw new Error('Request timed out. The EPG file may be too large. Please try again.');
            throw new Error(`Failed to fetch EPG: ${err.message || 'Network error'}. The EPG server may not allow requests from this site (CORS).`);
        }

        if (!response.ok) {
            throw new Error(`EPG server returned HTTP ${response.status}`);
        }

        const xml = await readText(response);
        if (!/<tv[\s>]/.test(xml) && !xml.includes('<programme')) {
            throw new Error(`Response does not appear to be XMLTV: ${xml.slice(0, 120)}`);
        }

        const { data, programmes } = parse(xml, keys, from, to, pastKeys, pastFrom);
        self.postMessage({ ok: true, data, programmes });
    } catch (err) {
        self.postMessage({ ok: false, error: err.message || String(err) });
    } finally {
        clearTimeout(timeout);
    }
};
