/**
 * A made-up Xtream provider for trying the app: channels, guide, catch-up, movies and series. Movie
 * names come from the website's public lists, so the rows have something to match.
 *   node tests/mock-server.mjs [folder with the test videos] [port]
 * Any username and password work, except the password "wrong". Videos: see make-test-videos.sh.
 * MOCK_RADIO=1 adds radio stations, which the Apple TV simulator's walk-through doesn't expect.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const videos = path.resolve(process.argv[2] || '.');
const port = Number(process.argv[3]) || 5299;
const HOUR = 3600000;

const CATEGORIES = ['News', 'Sports', 'Entertainment', 'Kids', 'Documentaries', 'Music'];
const WORDS = { News: ['World News', 'City Report', 'Business Today'], Sports: ['Sports Central', 'Match Night', 'Racing Live'], Entertainment: ['Comedy Hour', 'Drama Select', 'Late Show'], Kids: ['Cartoon Club', 'Story Time', 'Junior'], Documentaries: ['Wild Planet', 'History Plus', 'Science Now'], Music: ['Hits', 'Jazz Lounge', 'Classical'] };
const channels = CATEGORIES.flatMap((cat, c) => Array.from({ length: 12 }, (_, i) => ({
    num: c * 12 + i + 1, name: `${WORDS[cat][i % 3]}${i > 2 ? ` ${Math.floor(i / 3) + 1}` : ''}`, stream_type: 'live', stream_id: 1000 + c * 12 + i, category_id: String(c + 1),
    stream_icon: '', epg_channel_id: i % 5 === 4 ? '' : `ch${c * 12 + i}`, tv_archive: i % 2 === 0 ? 1 : 0, tv_archive_duration: i % 2 === 0 ? 3 : 0,
})));

// Radio stations come in the same list as channels, with their own stream type
if (process.env.MOCK_RADIO) {
    ['Rock FM', 'Jazz Radio', 'News Talk', 'Classical 24'].forEach((name, i) => channels.push({
        num: 900 + i, name, stream_type: 'radio_streams', stream_id: 2000 + i, category_id: '', stream_icon: '', epg_channel_id: '', tv_archive: 0, tv_archive_duration: 0,
    }));
}

const lists = {};
for (const type of ['movie', 'series']) {
    try {
        const data = await (await fetch(`https://www.tvwebplayer.com/api/discover?type=${type}&region=US`)).json();
        const seen = new Map();
        for (const row of Object.values(data.rows)) for (const [id, title, year, poster, rating] of row) if (id && !seen.has(id)) seen.set(id, { id, title, year, poster, rating });
        lists[type] = [...seen.values()].filter((_, i) => i % 3 !== 2); // not everything on the lists
    } catch { lists[type] = []; }
    for (let i = lists[type].length; i < 400; i++) lists[type].push({ id: '', title: `Made-up ${type} ${i}`, year: 1960 + (i % 60), poster: '', rating: 5 });
}
const big = Number(process.env.MOCK_LIBRARY) || 0; // titles to pad the library to, for speed tests
for (let i = lists.movie.length; i < big; i++) lists.movie.push({ id: '', title: `Padding Film ${i}`, year: 1950 + (i % 75), poster: '', rating: (i % 90) / 10 });
const image = (p, size = 'w342') => (p ? `https://image.tmdb.org/t/p/${size}${p}` : '');
const EXT = ['mp4', 'mkv']; // episodes take turns; movies are all MKV, for the subtitles and audio tracks
const movies = lists.movie.map((m, i) => ({
    num: i + 1, name: `${i % 9 === 0 ? '4K: ' : ''}${m.title} (${m.year})`, stream_type: 'movie', stream_id: i + 1, stream_icon: image(m.poster), rating: String(m.rating || ''), added: String(1760000000 - i * 1000), category_id: '1', container_extension: 'mkv', tmdb: m.id,
}));
const series = lists.series.map((s, i) => ({ num: i + 1, name: s.title, series_id: i + 1, cover: image(s.poster), rating: String(s.rating || ''), releaseDate: `${s.year}-01-01`, last_modified: String(1760000000 - i * 1000), category_id: '1', tmdb: s.id }));

const stamp = (t) => `${new Date(t).toISOString().replace(/[-:T]/g, '').slice(0, 14)} +0000`;
const guide = () => {
    const start = Math.floor(Date.now() / HOUR) * HOUR - 48 * HOUR;
    let xml = '<?xml version="1.0" encoding="UTF-8"?><tv>';
    channels.filter((c) => c.epg_channel_id).forEach((c, n) => {
        let t = start + (n % 3) * HOUR / 4;
        for (let i = 0; t < start + 84 * HOUR; i++) {
            const length = [0.5, 1, 1.5, 0.5, 2][(i + n) % 5] * HOUR;
            xml += `<programme start="${stamp(t)}" stop="${stamp(t + length)}" channel="${c.epg_channel_id}"><title lang="en">${['Morning Edition', 'The Big Story', 'Tonight &amp; Tomorrow', 'Behind the Scenes', 'Open Forum', 'Highlights'][(i * 7 + n) % 6]}</title><desc>Made-up programme ${i + 1} on ${c.name}, used for testing the guide on a TV.</desc></programme>`;
            t += length;
        }
    });
    return `${xml}</tv>`;
};

const send = (req, res, file, type) => {
    if (!fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
    const { size } = fs.statSync(file);
    const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
    let from = 0;
    let to = size - 1;
    if (range) {
        from = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
        to = range[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
        if (from >= size) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); res.end(); return; }
    }
    res.writeHead(range ? 206 : 200, { 'Content-Type': type, 'Content-Length': to - from + 1, 'Accept-Ranges': 'bytes', ...(range ? { 'Content-Range': `bytes ${from}-${to}/${size}` } : {}) });
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(file, { start: from, end: to }).pipe(res);
};

const SEGMENTS = (folder = 'hls') => fs.readdirSync(path.join(videos, folder)).filter((f) => f.endsWith('.ts')).sort();
/** A live playlist that goes round and round over the same few segments. Radio: sound only, when it's been made. */
const livePlaylist = (base, folder = 'hls') => {
    const files = SEGMENTS(folder);
    const at = Math.floor(Date.now() / 4000);
    const lines = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:4', `#EXT-X-MEDIA-SEQUENCE:${at - 5}`, `#EXT-X-DISCONTINUITY-SEQUENCE:${Math.floor((at - 5) / files.length)}`];
    for (let i = at - 5; i <= at; i++) {
        if (i % files.length === 0) lines.push('#EXT-X-DISCONTINUITY');
        lines.push('#EXTINF:4.0,', `${base}/${folder}/${files[i % files.length]}`);
    }
    return lines.join('\n');
};

http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    const url = new URL(req.url, `http://${req.headers.host}`);
    const base = `http://${req.headers.host}`;
    const json = (value) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value)); };
    if (!url.pathname.startsWith('/hls/')) console.log(new Date().toISOString().slice(11, 19), req.method, url.pathname, url.searchParams.get('action') || '', req.headers.range || '', (req.headers['user-agent'] || '').slice(0, 40));
    if (url.pathname === '/player_api.php') {
        const id = Number(url.searchParams.get('vod_id') || url.searchParams.get('series_id')) || 1;
        switch (url.searchParams.get('action')) {
            case null: return json({ user_info: { auth: url.searchParams.get('password') === 'wrong' ? 0 : 1, status: 'Active', username: 'test', exp_date: '1999999999' }, server_info: { timezone: 'America/New_York' } });
            case 'get_live_categories': return json(CATEGORIES.map((n, i) => ({ category_id: String(i + 1), category_name: n })));
            case 'get_live_streams': return json(channels);
            case 'get_vod_categories': case 'get_series_categories': return json([{ category_id: '1', category_name: 'All' }]);
            case 'get_vod_streams': return json(movies);
            case 'get_series': return json(series);
            case 'get_vod_info': {
                const m = movies[id - 1];
                const l = lists.movie[id - 1];
                return json({ info: { name: l.title, plot: 'A made-up description for trying this page on a TV. It runs on for a couple of lines, so the text has something to wrap around and the buttons sit where they would for a real film.', genre: 'Drama, Adventure', cast: 'Alex Example, Sam Sample, Robin Test', releasedate: `${l.year}-05-01`, duration_secs: 120, backdrop_path: [image(l.poster, 'w1280')], movie_image: image(l.poster), rating: l.rating }, movie_data: { name: m.name, container_extension: m.container_extension } });
            }
            case 'get_series_info': {
                const s = lists.series[id - 1];
                const episodes = {};
                for (const n of [1, 2]) episodes[n] = Array.from({ length: 8 }, (_, i) => ({ id: String(id * 1000 + n * 100 + i), episode_num: i + 1, season: n, title: `Chapter ${i + 1}`, container_extension: EXT[i % 2], info: { plot: 'What happens in this one, made up for testing.', duration_secs: 120, movie_image: '' } }));
                return json({ info: { name: s.title, plot: 'A made-up series description.', genre: 'Drama', cover: image(s.poster), backdrop_path: [image(s.poster, 'w1280')], releaseDate: `${s.year}`, rating: s.rating }, seasons: [], episodes });
            }
            default: return json([]);
        }
    }
    if (url.pathname === '/xmltv.php') { res.setHeader('Content-Type', 'application/xml'); return res.end(guide()); }
    if (/^\/live\/.+\/1003\.(m3u8|ts)$/.test(url.pathname)) { res.writeHead(404); return res.end(); } // one that's off the air
    if (/^\/live\/.+\.m3u8$/.test(url.pathname)) {
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
        const radio = /\/2\d{3}\.m3u8$/.test(url.pathname) && fs.existsSync(path.join(videos, 'radio'));
        return res.end(livePlaylist(base, radio ? 'radio' : 'hls'));
    }
    if (/^\/timeshift\/.+\.m3u8$/.test(url.pathname)) {
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
        const files = SEGMENTS();
        return res.end(['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:4', '#EXT-X-PLAYLIST-TYPE:VOD', ...files.flatMap((f) => ['#EXTINF:4.0,', `${base}/hls/${f}`]), '#EXT-X-ENDLIST'].join('\n'));
    }
    if (url.pathname.startsWith('/hls/')) return send(req, res, path.join(videos, 'hls', path.basename(url.pathname)), 'video/mp2t');
    if (url.pathname.startsWith('/radio/')) return send(req, res, path.join(videos, 'radio', path.basename(url.pathname)), 'video/mp2t');
    const ext = path.extname(url.pathname).slice(1);
    if (/^\/(movie|series)\//.test(url.pathname) && EXT.includes(ext)) return send(req, res, path.join(videos, `movie.${ext}`), ext === 'mkv' ? 'video/x-matroska' : 'video/mp4');
    res.writeHead(404);
    return res.end();
}).listen(port, () => console.log(`Test provider on http://localhost:${port} (${channels.length} channels, ${movies.length} movies, ${series.length} series)`));
