// node --test relay/server.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

const ORIGIN = 'https://app.example';
const FILE = Buffer.from(Array.from({ length: 300000 }, (_, i) => i % 251));
const children = [];
const usagePorts = new Map(); // relay -> its usage report's port
let provider;
let providerPort;
let relay; // allows the provider on 127.0.0.1
let strict; // as deployed: private addresses refused
let hits = [];
let refuseNext = 0;
let openDownloads = 0;

const startRelay = async (env) => {
    const child = spawn(process.execPath, [new URL('./server.mjs', import.meta.url).pathname.replace(/^\/(\w:)/, '$1')], {
        env: { ...process.env, PORT: '0', USAGE_PORT: '0', RELAY_SECRET: 'x'.repeat(40), ALLOWED_ORIGINS: ORIGIN, PROVIDER_HOSTS: '127.0.0.1,localhost,evil.test', ...env },
        stdio: ['ignore', 'pipe', 'inherit'],
    });
    children.push(child);
    const [line] = await once(child.stdout, 'data');
    const base = `http://127.0.0.1:${String(line).match(/port (\d+)/)[1]}`;
    usagePorts.set(base, String(line).match(/usage on (\d+)/)[1]);
    return base;
};

before(async () => {
    provider = http.createServer((req, res) => {
        hits.push({ url: req.url, agent: req.headers['user-agent'] });
        const name = req.url.split('/').pop();
        if (req.url.startsWith('/movie/')) {
            if (name === 'page.mp4') { res.setHeader('Content-Type', 'text/html'); res.end('<html>'); return; }
            if (name === 'gone.mp4') { res.writeHead(404).end(); return; }
            if (name === 'loop.mp4') { res.writeHead(302, { Location: req.url }).end(); return; }
            res.writeHead(302, { Location: `/node/token/${name}` }).end();
            return;
        }
        if (refuseNext > 0) { refuseNext--; res.writeHead(403).end(); return; }
        if (name === 'endless.mkv') {
            openDownloads++;
            res.on('close', () => openDownloads--);
            res.writeHead(200, { 'Content-Type': 'video/x-matroska' });
            res.write(FILE);
            return;
        }
        const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
        const start = m ? Number(m[1]) : 0;
        const end = m?.[2] ? Math.min(Number(m[2]), FILE.length - 1) : FILE.length - 1;
        res.writeHead(m ? 206 : 200, {
            'Content-Type': 'video/mp4', 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes',
            ...(m ? { 'Content-Range': `bytes ${start}-${end}/${FILE.length}` } : {}),
        });
        res.end(FILE.subarray(start, end + 1));
    }).listen(0, '127.0.0.1');
    await once(provider, 'listening');
    providerPort = provider.address().port;
    relay = await startRelay({ ALLOW_PRIVATE: 'true' });
    strict = await startRelay({});
});
after(() => { children.forEach((c) => c.kill()); provider.closeAllConnections(); provider.close(); });

const link = (name, host = '127.0.0.1') => `http://${host}:${providerPort}/movie/user/secretpass/${name}`;
const open = (url, { base = relay, origin = ORIGIN } = {}) => fetch(`${base}/open`, {
    method: 'POST', body: JSON.stringify({ url }), headers: origin ? { Origin: origin } : {},
});
const openPath = async (name) => relay + (await (await open(link(name))).json()).path;

test('passes on the whole file and byte ranges, without the login in the address', async () => {
    const url = await openPath('1.mp4');
    assert.match(url, /\/v\/[\w-]+\/video\.mp4$/);
    assert.ok(!url.includes('secretpass'));
    const whole = await fetch(url);
    assert.equal(whole.status, 200);
    assert.deepEqual(Buffer.from(await whole.arrayBuffer()), FILE);
    const part = await fetch(url, { headers: { Range: 'bytes=1000-1999', Origin: ORIGIN } });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('content-range'), `bytes 1000-1999/${FILE.length}`);
    assert.equal(part.headers.get('access-control-allow-origin'), ORIGIN);
    assert.deepEqual(Buffer.from(await part.arrayBuffer()), FILE.subarray(1000, 2000));
});

test('goes straight to where the link led last time', async () => {
    const url = await openPath('2.mp4');
    hits = [];
    await (await fetch(url, { headers: { Range: 'bytes=0-9' } })).arrayBuffer();
    assert.deepEqual(hits.map((h) => h.url), ['/node/token/2.mp4']);
});

test('tries again when the provider refuses for a moment', async () => {
    const url = await openPath('3.mp4');
    refuseNext = 2;
    assert.equal((await fetch(url, { headers: { Range: 'bytes=0-9' } })).status, 206);
});

test('closes the provider\'s side when the viewer leaves', async () => {
    const url = await openPath('endless.mkv');
    const abort = new AbortController();
    const response = await fetch(url, { signal: abort.signal });
    await response.body.getReader().read();
    assert.equal(openDownloads, 1);
    abort.abort();
    await new Promise((r) => { setTimeout(r, 300); });
    assert.equal(openDownloads, 0);
});

test('says why a title doesn\'t open', async () => {
    for (const [name, message] of [['gone.mp4', /HTTP 404/], ['page.mp4', /web page/], ['loop.mp4', /too many times/]]) {
        const response = await open(link(name));
        assert.equal(response.status, 502);
        assert.match((await response.json()).error, message);
    }
});

test('refuses other sites, other providers, other links and made-up tokens', async () => {
    assert.equal((await open(link('1.mp4'), { origin: 'https://other.example' })).status, 403);
    assert.equal((await open(link('1.mp4'), { origin: null })).status, 403);
    assert.equal((await open('http://elsewhere.example/movie/u/p/1.mp4')).status, 403);
    assert.equal((await open(`http://127.0.0.1:${providerPort}/admin`)).status, 400);
    assert.equal((await open('file:///movie/u/p/1.mp4')).status, 400);
    assert.equal((await fetch(`${relay}/v/${'A'.repeat(80)}/video.mp4`)).status, 403);
    const url = await openPath('1.mp4');
    assert.equal((await fetch(url.replace(/\/v\/(.)/, (_, c) => `/v/${c === 'A' ? 'B' : 'A'}`))).status, 403);
});

test('set to *, takes any provider but still no other links or private addresses', async () => {
    const any = await startRelay({ PROVIDER_HOSTS: '*', ALLOW_PRIVATE: 'true' });
    const opened = await open(link('1.mp4'), { base: any });
    assert.equal(opened.status, 200);
    const file = await fetch(any + (await opened.json()).path);
    assert.match(file.headers.get('content-security-policy'), /sandbox/);
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), FILE);
    assert.equal((await open(`http://127.0.0.1:${providerPort}/admin`, { base: any })).status, 400);
    const anyStrict = await startRelay({ PROVIDER_HOSTS: '*' });
    assert.equal((await open(link('1.mp4'), { base: anyStrict })).status, 403);
});

test('reports who used how much, only on its own port and without logins', async () => {
    const base = await startRelay({ ALLOW_PRIVATE: 'true' });
    const watch = async (name, ip) => {
        const { path } = await (await open(link(name), { base })).json();
        await (await fetch(base + path, { headers: { 'X-Forwarded-For': ip } })).arrayBuffer();
    };
    await watch('1.mp4', '203.0.113.5');
    await watch('1.mp4', '203.0.113.5');
    await watch('2.mp4', '203.0.113.5');
    await watch('1.mp4', '203.0.113.9');
    await open(link('1.mp4'), { base, origin: 'https://other.example' });
    const report = await (await fetch(`http://127.0.0.1:${usagePorts.get(base)}/`)).text();
    assert.match(report, /Right now: 0 streams/);
    assert.match(report, /2 viewers, at most 1 stream at once, 1 refused/);
    assert.match(report, /203\.0\.113\.5 +0\.00 GB +2 titles +127\.0\.0\.1\n +203\.0\.113\.9 +0\.00 GB +1 title /);
    assert.ok(!report.includes('secretpass'));
    assert.equal((await fetch(`${base}/usage`)).status, 404);
});

test('refuses private addresses, by number or by name', async () => {
    for (const host of ['127.0.0.1', 'localhost', '2130706433']) {
        hits = [];
        const response = await open(link('1.mp4', host), { base: strict });
        assert.equal(response.status, 403, host);
        assert.match((await response.json()).error, /not allowed/);
        assert.equal(hits.length, 0);
    }
});
