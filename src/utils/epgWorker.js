/**
 * EPG worker: downloads and parses an XMLTV file off the main thread.
 *
 * Input:  { url, keys: string[], from: ms, to: ms, pastKeys?: string[], pastFrom?: ms, expectedBytes?: number }
 * Output: { ok: true, data: { channelKey: [{ title, description, startMs, endMs }] }, programmes, bytes }
 *      or { ok: false, error }
 * While it works: { progress: { percent: 0–100 or null when the size isn't known, bytes } }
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

// Share of the percent the download takes; reading the guide takes the rest
const DOWNLOAD_SHARE = 0.95;

/** Posts progress, at most once a percent (or every 250 ms when the size isn't known). */
const makeReporter = () => {
    let lastPercent = -1;
    let lastAt = 0;
    return (percent, bytes) => {
        const now = Date.now();
        if (percent != null ? percent === lastPercent : now - lastAt < 250) return;
        lastPercent = percent ?? -1;
        lastAt = now;
        self.postMessage({ progress: { percent, bytes } });
    };
};

const readText = async (response, report, expectedBytes, arm) => {
    // Content-Length is the size on the wire: when the browser unzips the response as it
    // arrives, more bytes come in than it says. Most servers hide that they compress, so the
    // last download's size (expectedBytes) is used when it's bigger; with neither to go by,
    // running past the length shows only the size so far.
    const encoding = (response.headers.get('Content-Encoding') || 'identity').toLowerCase();
    const length = encoding === 'identity' ? Number(response.headers.get('Content-Length')) || 0 : 0;
    const total = Math.max(length, expectedBytes || 0);
    let buffer;
    if (response.body?.getReader) {
        const reader = response.body.getReader();
        const chunks = [];
        let received = 0;
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            arm(); // still arriving: give it more time
            chunks.push(value);
            received += value.length;
            // Past the expected size (the guide grew since last time): hold just short of done
            const share = total && (received <= total || expectedBytes) ? Math.min(received / total, 0.99) : null;
            const percent = share == null ? null : Math.floor(share * DOWNLOAD_SHARE * 100);
            report(percent, received);
        }
        buffer = new Uint8Array(received);
        let offset = 0;
        for (const chunk of chunks) {
            buffer.set(chunk, offset);
            offset += chunk.length;
        }
    } else {
        arm(WHOLE_FILE_MS); // no way to see it arrive: allow the whole download
        buffer = new Uint8Array(await response.arrayBuffer());
    }
    // Raw .gz file (not decoded by the browser): decompress it
    if (buffer[0] === 0x1f && buffer[1] === 0x8b && typeof DecompressionStream !== 'undefined') {
        const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
        return { text: await new Response(stream).text(), bytes: buffer.length };
    }
    return { text: new TextDecoder().decode(buffer), bytes: buffer.length };
};

const parse = (xml, keys, from, to, pastKeys, pastFrom, report) => {
    const wanted = keys && keys.length ? new Set(keys) : null;
    const past = pastKeys && pastKeys.length && pastFrom < from ? new Set(pastKeys) : null;
    const data = {};
    let programmes = 0;

    PROGRAMME_RE.lastIndex = 0;
    let match;
    let seen = 0;
    while ((match = PROGRAMME_RE.exec(xml))) {
        if (++seen % 2000 === 0) {
            report(Math.floor((DOWNLOAD_SHARE + (PROGRAMME_RE.lastIndex / xml.length) * (1 - DOWNLOAD_SHARE)) * 100), xml.length);
        }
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

// Big guides can take minutes to download, so it gives up only when nothing arrives for this long
const STALL_MS = 45000;
const WHOLE_FILE_MS = 10 * 60000;
const TIMEOUT_MESSAGE = 'The guide server stopped sending data. Please try again.';

self.onmessage = async (event) => {
    const { url, keys, from, to, pastKeys, pastFrom, expectedBytes } = event.data;
    const controller = new AbortController();
    let timeout;
    const arm = (ms = STALL_MS) => {
        clearTimeout(timeout);
        timeout = setTimeout(() => controller.abort(), ms);
    };
    arm();

    try {
        let response;
        try {
            response = await fetch(url, {
                signal: controller.signal,
                headers: { Accept: 'application/xml, text/xml, */*' },
            });
        } catch (err) {
            if (err.name === 'AbortError') throw new Error(TIMEOUT_MESSAGE);
            throw new Error(`Failed to fetch EPG: ${err.message || 'Network error'}. The EPG server may not allow requests from this site (CORS).`);
        }

        if (!response.ok) {
            throw new Error(`EPG server returned HTTP ${response.status}`);
        }

        const report = makeReporter();
        const { text: xml, bytes } = await readText(response, report, expectedBytes, arm);
        clearTimeout(timeout);
        if (!/<tv[\s>]/.test(xml) && !xml.includes('<programme')) {
            throw new Error(`Response does not appear to be XMLTV: ${xml.slice(0, 120)}`);
        }

        const { data, programmes } = parse(xml, keys, from, to, pastKeys, pastFrom, report);
        self.postMessage({ ok: true, data, programmes, bytes });
    } catch (err) {
        const error = err.name === 'AbortError' ? TIMEOUT_MESSAGE : err.message || String(err);
        self.postMessage({ ok: false, error });
    } finally {
        clearTimeout(timeout);
    }
};
