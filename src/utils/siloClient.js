/**
 * Silo Server native API client (/api/v2). See https://siloserver.org/docs/api and the server's
 * own reference at /api/v2/docs (spec: /api/v2/openapi.json).
 *
 *  - Sign-in: POST /auth/login gives an access + refresh token. Requests act as a household
 *    profile via the X-Profile-Id header; "name#Profile" picks the profile, default "Main".
 *    A PIN-locked profile also needs X-Profile-Token, from POST /profiles/{id}/verify-pin. That
 *    token doesn't expire on its own: it lasts as long as the login session and the profile's PIN.
 *  - Browse: /user/libraries, /catalog (paged by cursor; q= searches), /catalog/items/{id},
 *    /catalog/series/{id}/seasons/{n}/episodes. Libraries can hold tens of thousands of titles
 *    (about 1.5 KB each), so they're read a page at a time where the viewer is looking: seek=
 *    jumps to any position, so pages load in parallel, and Silo sorts them.
 *  - Play: POST /direct-download/links mints a short-lived link to the original file that a
 *    <video> (or fetch with Range) can use without headers. Links are re-minted when they expire.
 *  - Stream: for a file the browser can't play as it is (any MKV on an iPhone), POST
 *    /playback/start describes the device and Silo answers with a plan, usually HLS with the
 *    video copied and the audio converted if needed. A seek outside what Silo has prepared, or
 *    a failure, asks for a new plan (/playback/{session}/replan); DELETE /playback/{session} ends it.
 */
import { requireHttps } from './urlPolicy';

const DEFAULT_PROFILE = 'Main';
const PAGE = 200; // Silo's largest page
const MAX_ITEMS = 5000; // when paging by cursor (one page after another)
const MAX_LIBRARY = 250000; // a whole library, read by position for discovery lists
const PARALLEL = 12; // pages requested at once (Silo allows 120 requests a second per address by default)
const PROTOCOL = 3; // Silo's playback protocol
const CLIENT_FEATURES = ['playback_plan_v3'];

const newId = () => (crypto.randomUUID ? crypto.randomUUID()
    : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));

// The app's sort options as Silo sort terms ("Provider order" has always been A-Z for Silo)
const SORT_TERMS = { default: 'title', name: 'title', added: '-added_at', rating: '-rating', year: '-year' };

const deviceId = (() => {
    const KEY = 'iptv-device-id';
    try {
        let id = localStorage.getItem(KEY);
        if (!id) {
            id = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
            localStorage.setItem(KEY, id);
        }
        return id;
    } catch {
        return 'plexify-web';
    }
})();

const clientHeaders = {
    'X-Silo-Device-Id': deviceId,
    'X-Silo-Device-Name': 'Plexify (web)',
    'X-Silo-Device-Platform': 'web',
    'X-Client-Name': 'Plexify',
    'X-Client-Version': '1.0.0',
    'X-Client-Platform': 'web',
};

/** "https://silo.example.com/" or ".../api/v2/docs" -> "https://silo.example.com" */
export const normalizeSiloUrl = (url) => {
    let u = String(url || '').trim();
    if (u && !/^https?:\/\//i.test(u)) u = `https://${u}`;
    return u.replace(/\/+$/, '').replace(/\/api\/v2(\/.*)?$/i, '').replace(/\/(web|app)(\/.*)?$/i, '');
};

// Errors are RFC 9457 problems; the last segment of `type` names the problem (e.g. rate_limited)
const describe = async (response) => {
    try {
        const body = await response.json();
        return {
            message: body.detail || body.title || body.message || `Server returned ${response.status}`,
            problem: String(body.type || '').split('/').pop(),
        };
    } catch {
        return { message: `Server returned ${response.status}`, problem: '' };
    }
};

/**
 * Low-level request. `session` = { url, accessToken, refreshToken, profileId, profileToken }.
 * On an expired access token it refreshes once and calls onSession with the new tokens.
 */
const call = async (session, path, { method = 'GET', params, body, profile = true, onSession, retried } = {}) => {
    requireHttps(session.url, 'The Silo server URL');
    const query = params
        ? `?${new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== '').map(([k, v]) => [k, String(v)]))}`
        : '';
    const headers = { ...clientHeaders };
    if (session.accessToken) headers.Authorization = `Bearer ${session.accessToken}`;
    if (profile && session.profileId) headers['X-Profile-Id'] = session.profileId;
    if (profile && session.profileId && session.profileToken) headers['X-Profile-Token'] = session.profileToken;
    if (body) headers['Content-Type'] = 'application/json';

    const response = await fetch(`${session.url}/api/v2${path}${query}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    if (response.status === 401 && session.refreshToken && !retried) {
        const next = await refresh(session);
        onSession?.(next);
        return call({ ...session, ...next }, path, { method, params, body, profile, onSession, retried: true });
    }
    if (!response.ok) {
        const { message, problem } = await describe(response);
        const err = new Error(problem === 'profile_verification_required'
            ? 'This Silo profile needs its PIN again (it was probably changed). Remove the server and add it again.'
            : message);
        err.status = response.status;
        err.problem = problem;
        err.retryAfter = Number(response.headers.get('Retry-After')) || null;
        throw err;
    }
    if (response.status === 204) return null;
    const text = await response.text();
    return text ? JSON.parse(text) : null;
};

// One refresh at a time per token: requests that find it expired together share the new one
const refreshing = new Map(); // refresh token -> Promise
const refresh = (session) => {
    const token = session.refreshToken;
    if (!refreshing.has(token)) {
        refreshing.set(token, call({ url: session.url }, '/auth/refresh', { method: 'POST', body: { refresh_token: token }, profile: false, retried: true })
            .then((data) => ({ accessToken: data.access_token, refreshToken: data.refresh_token || token }))
            .finally(() => refreshing.delete(token)));
    }
    return refreshing.get(token);
};

/**
 * Unlocks a PIN-locked profile and returns its X-Profile-Token. Each check counts towards Silo's
 * lockout (five wrong PINs lock the profile for five minutes), so it's never retried automatically.
 */
const verifyPin = async (session, profile, pin) => {
    const result = await call(session, `/profiles/${encodeURIComponent(profile.id)}/verify-pin`, {
        method: 'POST',
        body: { pin: String(pin) },
        profile: false,
    }).catch((err) => {
        if (err.status === 429) {
            const minutes = err.retryAfter ? Math.max(1, Math.ceil(err.retryAfter / 60)) : 5;
            throw Object.assign(new Error(`Too many incorrect PINs. Silo has locked the "${profile.name}" profile; try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`), { code: 'pin_locked' });
        }
        throw err;
    });
    if (!result?.valid || !result.profile_token) {
        throw Object.assign(new Error(`That PIN isn't right for the "${profile.name}" profile.`), { code: 'pin_wrong' });
    }
    return result.profile_token;
};

/**
 * Signs in and picks the profile: returns { url, name, userName, profileId, profileName,
 * profileToken, accessToken, refreshToken }. A PIN-locked profile needs `pin`; without one this
 * throws an error with code 'pin_required' (and `profileName`) so the form can ask for it.
 */
export const signIn = async (enteredUrl, username, password, pin) => {
    const url = normalizeSiloUrl(enteredUrl);
    let info;
    try {
        info = await call({ url }, '/system/info', { profile: false });
    } catch (err) {
        if (/http:\/\//.test(err.message)) throw err;
        throw new Error(`Couldn't reach a Silo server at that address (${err.message}). Use the address you open Silo at in a browser.`);
    }
    if (!info?.api_major) throw new Error('That address didn\'t answer like a Silo server.');

    // "alex#Kids" signs in as alex and uses the Kids profile; plain "alex" uses Main
    const [account, wantedProfile] = String(username).split('#');
    const login = await call({ url }, '/auth/login', {
        method: 'POST',
        body: { username: account.trim(), password: password || '' },
        profile: false,
    }).catch((err) => {
        if (err.status === 401 || err.status === 400 || err.status === 422) throw new Error('Silo rejected the sign-in. Check the username and password.');
        throw err;
    });
    const session = { url, accessToken: login.access_token, refreshToken: login.refresh_token };

    const profiles = (await call(session, '/profiles', { profile: false }))?.items || [];
    const want = (wantedProfile || DEFAULT_PROFILE).trim().toLowerCase();
    const profile = profiles.find((p) => p.name?.toLowerCase() === want)
        || (!wantedProfile && (profiles.find((p) => p.is_primary) || profiles[0]))
        || null;
    if (!profile) throw new Error(`No profile named "${wantedProfile}" on this account.`);

    let profileToken;
    if (profile.has_pin) {
        // Don't leave this login session behind if we stop here; the next attempt signs in again
        const giveUp = (err) => {
            call(session, '/auth/logout', { method: 'POST', profile: false }).catch(() => {});
            throw err;
        };
        if (!String(pin || '').trim()) {
            giveUp(Object.assign(new Error(`The "${profile.name}" profile is locked with a PIN. Enter it to continue.`), { code: 'pin_required', profileName: profile.name }));
        }
        profileToken = await verifyPin(session, profile, String(pin).trim()).catch(giveUp);
    }

    return {
        url,
        name: 'Silo',
        userName: login.user?.username || account,
        profileId: String(profile.id),
        profileName: profile.name,
        profileToken,
        accessToken: session.accessToken,
        refreshToken: session.refreshToken,
    };
};

export const signOut = (server) => call(sessionOf(server), '/auth/logout', { method: 'POST', profile: false }).catch(() => {});

const sessionOf = (server) => ({
    url: server.url, accessToken: server.accessToken, refreshToken: server.refreshToken, profileId: server.profileId, profileToken: server.profileToken,
});

/** Builds an API bound to one saved server; onSession(tokens) persists refreshed tokens. */
export const SILO_PAGE_SIZE = PAGE;

export const siloApi = (server, sourceId, onSession) => {
    let session = sessionOf(server);
    const keep = (next) => { session = { ...session, ...next }; onSession?.(next); };
    const get = (path, params) => call(session, path, { params, onSession: keep });
    const post = (path, body) => call(session, path, { method: 'POST', body, onSession: keep });
    const abs = (u) => (!u ? '' : /^https?:/i.test(u) ? u : `${session.url}${u.startsWith('/') ? '' : '/'}${u}`);
    const ext = (c) => {
        const v = String(c || '').toLowerCase().split(',')[0];
        return v === 'matroska' || v === 'webm,matroska' ? 'mkv' : v || null;
    };
    const rating = (i) => {
        const r = i.rating_tmdb ?? i.rating_imdb;
        return r ? Math.round(r * 10) / 10 : null;
    };

    const card = (i) => ({
        type: i.type === 'series' ? 'series' : 'movie',
        source: sourceId,
        id: i.content_id,
        name: i.title || 'Untitled',
        poster: abs(i.poster_url),
        rating: rating(i),
        year: i.year || (i.release_date ? Number(String(i.release_date).slice(0, 4)) : null),
        ext: ext(i.overlay_summary?.container),
        tmdb: i.tmdb_id ? String(i.tmdb_id) : null,
        imdb: i.imdb_id || null,
        added: i.added_at ? Date.parse(i.added_at) / 1000 : 0,
        num: 0,
    });

    const catalog = async (params) => {
        const out = [];
        let cursor;
        do {
            const page = await get('/catalog', { ...params, limit: PAGE, cursor, skip_total: 'true', image_size: 'medium' });
            out.push(...(page?.items || []));
            cursor = page?.page?.has_more ? page.page.next_cursor : null;
        } while (cursor && out.length < MAX_ITEMS && !params.q);
        return out;
    };

    // Requests at most PARALLEL pages at a time across every library being read
    let running = 0;
    const waiting = [];
    const limited = async (task) => {
        if (running >= PARALLEL) await new Promise((resolve) => waiting.push(resolve));
        running += 1;
        try {
            return await task();
        } finally {
            running -= 1;
            waiting.shift()?.();
        }
    };
    // A busy server (429, or 503 past its time limit) gets a couple more tries
    const getPage = async (params, tries = 3) => {
        try {
            return await limited(() => get('/catalog', { ...params, limit: PAGE, image_size: 'medium' }));
        } catch (err) {
            if (tries <= 1 || (err.status !== 429 && err.status !== 503)) throw err;
            await new Promise((resolve) => setTimeout(resolve, Math.min(10, err.retryAfter || 1) * 1000));
            return getPage(params, tries - 1);
        }
    };

    /**
     * Every title matching `params`, however many (libraries run to tens of thousands). The
     * first page gives the count; the rest is split into PARALLEL runs read side by side. Each
     * run jumps to its start once (seek=, with the first page's window_cursor so the server
     * reuses the positions it noted) and then follows next_cursor, which is cheap for the
     * server. A seek alone rescans every title before it, so seeking to every page made reading
     * a big library slow. The last run reads on to the end, as the count can be an estimate.
     */
    const whole = async (params) => {
        const first = await getPage(params);
        const out = [...(first?.items || [])];
        if (!first?.page?.has_more) return out;
        const total = Math.min(typeof first.total === 'number' ? first.total : 0, MAX_LIBRARY);
        const pagesLeft = Math.max(1, Math.ceil((total - out.length) / PAGE));
        const perRun = Math.ceil(pagesLeft / Math.min(PARALLEL, pagesLeft));
        const starts = [];
        for (let start = out.length; start < Math.max(total, out.length + 1); start += perRun * PAGE) starts.push(start);

        const readRun = async (start, end) => {
            const items = [];
            // A run can begin from the first page's own continuation; the others jump
            let page = start === out.length
                ? await getPage({ ...params, cursor: first.page.next_cursor, skip_total: 'true' })
                : await getPage({ ...params, seek: start, cursor: first.window_cursor || null, skip_total: 'true' })
                    // A server that won't take this cursor with seek= still takes seek= alone
                    .catch((err) => (err.status === 400 && first.window_cursor
                        ? getPage({ ...params, seek: start, skip_total: 'true' })
                        : Promise.reject(err)));
            for (;;) {
                items.push(...(page?.items || []));
                const reachedEnd = end != null && start + items.length >= end;
                if (reachedEnd || !page?.page?.has_more || !page.page.next_cursor || start + items.length >= MAX_LIBRARY) break;
                page = await getPage({ ...params, cursor: page.page.next_cursor, skip_total: 'true' });
            }
            return end != null ? items.slice(0, end - start) : items;
        };
        const runs = await Promise.all(starts.map((start, i) => readRun(start, starts[i + 1] ?? null)));

        // Titles added or retitled during the read can shift a run by one: keep each title once
        const seen = new Set(out.map((i) => i.content_id));
        for (const items of runs) {
            for (const item of items) {
                if (seen.has(item.content_id)) continue;
                seen.add(item.content_id);
                out.push(item);
            }
        }
        return out;
    };

    const people = (detail, job) => (job
        ? (detail.crew || []).filter((c) => (c.job || '').toLowerCase() === job).map((c) => c.name)
        : (detail.cast || []).map((c) => c.name)).slice(0, 8).join(', ');

    const youtube = (detail) => {
        const list = [...(detail.trailers || []), ...(detail.remote_trailers || [])];
        for (const t of list) {
            const url = typeof t === 'string' ? t : t?.url || t?.key || '';
            const m = String(url).match(/(?:v=|youtu\.be\/|^)([\w-]{11})(?:$|[&?])/);
            if (m) return m[1];
        }
        return '';
    };

    const fileIds = new Map(); // content id -> file id

    /** The file to play: the one picked, else the title's default (remembered from its page). */
    const fileIdFor = async (contentId, chosenFileId) => {
        if (chosenFileId) return String(chosenFileId);
        if (fileIds.has(contentId)) return fileIds.get(contentId);
        const versions = await get(`/catalog/items/${encodeURIComponent(contentId)}/versions`);
        const fileId = versions?.items?.[0]?.file_id && String(versions.items[0].file_id);
        if (!fileId) throw new Error('This title has no playable file on the server.');
        fileIds.set(contentId, fileId);
        return fileId;
    };

    /* ---------- Streaming through Silo's playback API (protocol 3) ---------- */

    // The server's playback installation (its id goes in every request), asked for once
    let installation = null;
    const readInstallation = () => (installation ||= get('/playback/capabilities').then((c) => {
        if (c?.state === 'not_configured') throw new Error('Streaming isn\'t set up on this Silo server yet.');
        if (c?.state !== 'available' || !c.allowed || !c.installation_id) throw new Error('This Silo account isn\'t allowed to stream converted video.');
        if (!c.protocol_versions?.includes(PROTOCOL)) throw new Error('This Silo server\'s streaming API is a version the app doesn\'t support.');
        return { installationId: String(c.installation_id), features: c.features || [] };
    }).catch((err) => {
        installation = null;
        throw err;
    }));
    // The installation can change (e.g. the server was reinstalled): read it again and retry once
    const withInstallation = async (task) => {
        try {
            return await task(await readInstallation());
        } catch (err) {
            if (err.problem !== 'installation_changed') throw err;
            installation = null;
            return task(await readInstallation());
        }
    };

    /**
     * A stream link the player can load without headers: Silo's own web app puts the access
     * token in the address, and its HLS playlists carry a session token for the segments.
     */
    const mediaUrl = (u) => {
        if (/^https?:/i.test(u)) return u;
        const path = String(u || '').replace(/^(?:\/api\/v1)?\/(stream\/|playback\/transcode\/)/, '/api/v2/$1');
        const full = /^\/api\/v[12]\//.test(path) ? `${session.url}${path}` : `${session.url}/api/v2${path.startsWith('/') ? '' : '/'}${path}`;
        return session.accessToken ? `${full}${full.includes('?') ? '&' : '?'}token=${encodeURIComponent(session.accessToken)}` : full;
    };

    /**
     * The player's view of a playback decision: { sessionId, url, hls, delivery, offset (seconds
     * of the title before the stream's 0), startAt (where in the stream to begin), canSeekAnywhere,
     * duration, audioCodec, plan, ... }. Throws when Silo found no way to play the file here.
     */
    const playOf = (decision, { installationId, attemptId, description }) => {
        const plan = decision?.playback_plan;
        if (!plan?.stream?.url) {
            throw Object.assign(new Error(decision?.terminal?.message || 'Silo couldn\'t find a way to play this file on this device.'), { terminal: true });
        }
        const timeline = plan.timeline || {};
        return {
            sessionId: String(plan.session_id || decision.session_id || ''),
            installationId,
            attemptId,
            planAttemptId: newId(),
            description,
            plan,
            url: mediaUrl(plan.stream.url),
            hls: plan.stream.protocol === 'hls',
            delivery: plan.delivery,
            offset: Number(timeline.timeline_offset_seconds) || 0,
            startAt: Number(timeline.player_start_seconds) || 0,
            canSeekAnywhere: !!timeline.can_seek_anywhere,
            duration: Number(plan.source?.duration_seconds) || null,
            audioCodec: plan.effective_recipe?.audio_codec || null,
            sourceAudioCodec: plan.source?.audio_codec || null,
        };
    };

    const libraries = async (type) => {
        const data = await get('/user/libraries');
        const fits = (t) => {
            const v = String(t || '').toLowerCase();
            if (/movie|film/.test(v)) return type === 'movie';
            if (/show|series|tv/.test(v)) return type === 'series';
            return !/music|audio|book|podcast|photo|manga|comic/.test(v); // mixed or unknown: offer it
        };
        return (data?.items || []).filter((l) => fits(l.type)).map((l) => ({ id: String(l.id), name: l.name }));
    };

    return {
        libraries,
        /** Asks for one title: fails when the server is down or the sign-in is no longer good. */
        ping: () => get('/catalog', { limit: 1, skip_total: 'true' }),

        items: async (type, libraryId) => (await catalog({ library_id: libraryId, type, sort: 'title' })).map(card),

        /**
         * Every title of a type, for matching discovery lists (a title missing here never shows
         * Silo as one of its sources). Read a library at a time, as browsing always did; across
         * every library at once only when there are no libraries to go by.
         */
        all: async (type) => {
            const libs = await libraries(type).catch((err) => {
                console.warn('Silo: could not list libraries, reading the whole catalog instead:', err);
                return [];
            });
            const unscoped = async () => (await whole({ type, sort: 'title' })).map(card);
            if (!libs.length) return unscoped();
            const results = await Promise.allSettled(libs.map((l) => whole({ library_id: l.id, type, sort: 'title' })));
            const loaded = results.filter((r) => r.status === 'fulfilled');
            results.forEach((r, i) => r.status === 'rejected' && console.warn(`Silo: could not read the "${libs[i].name}" library:`, r.reason));
            if (!loaded.length) throw results[0].reason;
            const seen = new Set();
            const out = [];
            for (const { value } of loaded) {
                for (const i of value) {
                    if (seen.has(i.content_id)) continue;
                    seen.add(i.content_id);
                    out.push(card(i));
                }
            }
            return out.length ? out : unscoped();
        },

        /**
         * One page of a library, sorted by Silo, starting at `offset`. The first page also
         * carries the library's size (`total`); later pages skip counting it.
         */
        page: async (type, libraryId, sort, offset = 0) => {
            const data = await get('/catalog', {
                library_id: libraryId,
                type,
                sort: SORT_TERMS[sort] || 'title',
                limit: PAGE,
                seek: offset > 0 ? offset : null,
                skip_total: offset > 0 ? 'true' : null,
                image_size: 'medium',
            });
            return {
                items: (data?.items || []).map(card),
                total: offset > 0 || typeof data?.total !== 'number' ? null : data.total,
                hasMore: !!data?.page?.has_more,
            };
        },

        search: async (type, query) => (await catalog({ q: query, type })).map(card),

        movieInfo: async (id) => {
            const d = await get(`/catalog/items/${encodeURIComponent(id)}`, { image_size: 'large' });
            const fileId = d.playback_variants?.[0]?.default_file_id;
            if (fileId) fileIds.set(id, String(fileId));
            return {
                name: d.title,
                poster: abs(d.poster_url),
                backdrop: abs(d.backdrop_url || d.backdrop_urls?.[0]),
                plot: d.overview || '',
                genre: (d.genres || []).join(', '),
                cast: people(d),
                director: people(d, 'director'),
                rating: rating(d),
                year: d.year || (d.release_date ? Number(String(d.release_date).slice(0, 4)) : null),
                durationSecs: d.duration_seconds || (d.runtime ? d.runtime * 60 : null),
                trailer: youtube(d),
                ext: ext(d.overlay_summary?.container),
            };
        },

        seriesInfo: async (id) => {
            const [d, seasonsData] = await Promise.all([
                get(`/catalog/items/${encodeURIComponent(id)}`, { image_size: 'large' }),
                get(`/catalog/series/${encodeURIComponent(id)}/seasons`),
            ]);
            const seasonList = seasonsData?.items || [];
            const episodesBySeason = await Promise.all(seasonList.map((s) =>
                get(`/catalog/series/${encodeURIComponent(id)}/seasons/${s.season_number}/episodes`, { image_size: 'medium' })
                    .then((r) => r?.items || [])
                    .catch(() => [])));
            const seasons = seasonList.map((s, i) => ({
                number: s.season_number,
                name: s.title || (s.season_number === 0 ? 'Specials' : `Season ${s.season_number}`),
                poster: abs(s.poster_url),
                episodes: episodesBySeason[i].map((e) => {
                    const file = (e.files || []).find((f) => !f.unreadable) || e.files?.[0];
                    return {
                        id: e.content_id,
                        season: e.season_number,
                        episode: e.episode_number,
                        title: e.title || `Episode ${e.episode_number}`,
                        plot: e.overview || '',
                        image: abs(e.still_url),
                        durationSecs: e.runtime ? e.runtime * 60 : null,
                        ext: ext(file?.container) || 'mkv',
                        // Every copy of the episode (often a 1080p and a 4K file): the page picks one
                        files: (e.files || []).filter((f) => f.file_id && !f.unreadable).map((f) => ({
                            fileId: String(f.file_id),
                            ext: ext(f.container) || 'mkv',
                            resolution: f.resolution || null,
                            codec: f.codec_video || null,
                            hdr: !!f.hdr,
                            size: f.file_size || null,
                        })),
                    };
                }).sort((a, b) => a.episode - b.episode),
            })).filter((s) => s.episodes.length);
            return {
                name: d.title,
                poster: abs(d.poster_url),
                backdrop: abs(d.backdrop_url || d.backdrop_urls?.[0]),
                plot: d.overview || '',
                genre: (d.genres || []).join(', '),
                cast: people(d),
                director: people(d, 'director'),
                rating: rating(d),
                year: d.year || (d.first_air_date ? Number(String(d.first_air_date).slice(0, 4)) : null),
                trailer: youtube(d),
                seasons,
            };
        },

        /**
         * Every file of a title (Silo keeps e.g. a 4K and a 1080p copy under one title), the
         * server's default first: [{ fileId, ext, resolution, version (raw FileVersion) }].
         */
        fileVersions: async (contentId) => {
            const versions = await get(`/catalog/items/${encodeURIComponent(contentId)}/versions`);
            const list = (versions?.items || []).filter((v) => v.file_id);
            if (list[0]) fileIds.set(contentId, String(list[0].file_id));
            return list.map((v) => ({ fileId: String(v.file_id), ext: ext(v.container) || 'mkv', resolution: v.resolution || null, version: v }));
        },

        /** One file's details (the default file's without `fileId`): raw FileVersion. */
        fileVersion: async (contentId, fileId) => {
            const versions = await get(`/catalog/items/${encodeURIComponent(contentId)}/versions`);
            const list = versions?.items || [];
            const version = (fileId && list.find((v) => String(v.file_id) === String(fileId))) || list[0] || null;
            if (!fileId && version?.file_id) fileIds.set(contentId, String(version.file_id));
            return version;
        },

        /**
         * A fresh link to the original file (they're short-lived; call again when one expires).
         * `fileId` picks one of the title's files; without it, the server's default.
         */
        streamUrl: async (contentId, chosenFileId) => {
            const fileId = await fileIdFor(contentId, chosenFileId);
            const link = await post('/direct-download/links', { file_id: fileId }).catch((err) => {
                if (err.status === 403) throw new Error('Your Silo account isn\'t allowed to stream original files (downloads are turned off for it).');
                throw err;
            });
            return abs(link.url);
        },

        /**
         * Asks Silo to stream the file in a form this device plays (`description`, from
         * siloPlayback.siloClientDescription): usually HLS with the video copied and the audio
         * converted when the device can't decode it. Returns a session (see `playOf`); stop it
         * with stopPlayback when done.
         */
        startPlayback: async (contentId, chosenFileId, description, startAt = 0) => {
            const fileId = await fileIdFor(contentId, chosenFileId);
            return withInstallation(async ({ installationId, features }) => {
                const attemptId = newId();
                const decision = await post('/playback/start', {
                    protocol_version: PROTOCOL,
                    client_features: CLIENT_FEATURES,
                    file_id: fileId,
                    profile_id: session.profileId,
                    installation_id: installationId,
                    playback_attempt_id: attemptId,
                    quality_preference: 'auto',
                    // The file the app picked (by what plays here), not another version of the title
                    ...(features.includes('fixed_media_file_v1') ? { allow_alternate_versions: false } : {}),
                    subtitle_fidelity_preference: 'preserve',
                    ...description,
                    ...(startAt > 0 ? { start_position: startAt } : {}),
                });
                return playOf(decision, { installationId, attemptId, description });
            });
        },

        /**
         * A new plan for a playing session: to continue from `position` after a seek outside what
         * Silo has prepared ('seek_reanchor'), or after the stream failed ('failure_recovery').
         */
        replanPlayback: async (play, position, operation, failure) => {
            const tracks = {};
            if (play.plan.selected_tracks?.audio) tracks.audio = play.plan.selected_tracks.audio;
            if (play.plan.selected_tracks?.subtitle) tracks.subtitle = play.plan.selected_tracks.subtitle;
            const recovering = operation === 'failure_recovery';
            const decision = await post(`/playback/${encodeURIComponent(play.sessionId)}/replan`, {
                protocol_version: PROTOCOL,
                client_features: CLIENT_FEATURES,
                installation_id: play.installationId,
                operation,
                playback_attempt_id: play.attemptId,
                replan_request_id: newId(),
                failed_plan_id: play.plan.plan_id,
                plan_attempt_id: play.planAttemptId,
                plan_attempt_key: play.plan.plan_attempt_key,
                attempted_plan_keys: recovering ? [...(play.attemptedKeys || []), play.plan.plan_attempt_key].slice(-16) : [],
                attempt_count: recovering ? (play.attempts || 0) + 1 : 1,
                quality_preference: 'auto',
                position_seconds: Math.max(0, position || 0),
                selected_tracks: tracks,
                ...play.description,
                ...(failure ? { failure: { classification: String(failure).slice(0, 64) } } : {}),
            });
            const next = playOf(decision, play);
            if (recovering) {
                next.attempts = (play.attempts || 0) + 1;
                next.attemptedKeys = [...(play.attemptedKeys || []), play.plan.plan_attempt_key].slice(-16);
            }
            return { ...next, sessionId: next.sessionId || play.sessionId };
        },

        /** Ends a session from startPlayback, so Silo stops preparing it. Never throws. */
        stopPlayback: (play, position) => call(session, `/playback/${encodeURIComponent(play.sessionId)}`, {
            method: 'DELETE',
            body: { installation_id: play.installationId, stop_id: newId(), ...(position > 0 ? { position } : {}) },
            onSession: keep,
        }).catch((err) => console.warn('Silo: could not stop the playback session:', err)),
    };
};
