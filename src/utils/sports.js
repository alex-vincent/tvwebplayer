/**
 * Sports schedule (ESPN's public scoreboard) and finding the games on your channels.
 *
 * A game is matched to a channel in three ways, strongest first:
 *  - guide:   the channel's TV guide has a programme at game time naming both teams
 *  - event:   the channel's own name names both teams (providers' event / PPV channels)
 *  - network: the channel is named after a broadcaster ESPN lists for the game (ESPN, TNT, CBS…)
 */
import { findProgrammes } from './xmltvParser';

const ESPN = 'https://site.api.espn.com/apis/site/v2/sports';
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export const LEAGUES = [
    { id: 'nfl', label: 'NFL', path: 'football/nfl' },
    { id: 'ncaaf', label: 'College Football', path: 'football/college-football' },
    { id: 'nba', label: 'NBA', path: 'basketball/nba' },
    { id: 'ncaam', label: 'College Basketball', path: 'basketball/mens-college-basketball' },
    { id: 'wnba', label: 'WNBA', path: 'basketball/wnba' },
    { id: 'nhl', label: 'NHL', path: 'hockey/nhl' },
    { id: 'mlb', label: 'MLB', path: 'baseball/mlb' },
    { id: 'cfl', label: 'CFL', path: 'football/cfl' },
    { id: 'epl', label: 'Premier League', path: 'soccer/eng.1' },
    { id: 'ucl', label: 'Champions League', path: 'soccer/uefa.champions' },
    { id: 'uel', label: 'Europa League', path: 'soccer/uefa.europa' },
    { id: 'laliga', label: 'LaLiga', path: 'soccer/esp.1' },
    { id: 'seriea', label: 'Serie A', path: 'soccer/ita.1' },
    { id: 'bundesliga', label: 'Bundesliga', path: 'soccer/ger.1' },
    { id: 'ligue1', label: 'Ligue 1', path: 'soccer/fra.1' },
    { id: 'mls', label: 'MLS', path: 'soccer/usa.1' },
    { id: 'ufc', label: 'UFC', path: 'mma/ufc' },
    { id: 'f1', label: 'Formula 1', path: 'racing/f1' },
];

/* ------------------------------------------------------------------ text */

/** Lower case, no accents or punctuation (keeps "+", as in ESPN+), single spaces. */
export const norm = (text) => (text || '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9+]+/g, ' ')
    .trim();

const uniq = (list) => [...new Set(list.filter(Boolean))];

// Too common to identify a team on their own
const GENERIC = new Set(['city', 'united', 'real', 'state', 'athletic', 'sporting', 'fc', 'sc', 'cf', 'club', 'the']);

const teamAliases = (team) => uniq([team.displayName, team.shortDisplayName, team.name, team.alternateName].map(norm))
    .filter((a) => a.length >= 3 && !GENERIC.has(a));

/** "Etihad Airways Abu Dhabi Grand Prix" -> ["dhabi grand prix", "abu dhabi grand prix", "dhabi gp", …] */
const grandPrixAliases = (name) => {
    const words = norm(name).split(' ');
    const at = words.indexOf('grand');
    if (at < 1 || words[at + 1] !== 'prix') return [];
    const one = words.slice(at - 1, at).join(' ');
    const two = words.slice(Math.max(0, at - 2), at).join(' ');
    return uniq([`${one} grand prix`, `${two} grand prix`, `${two} gp`]);
};

/** Rules a text must satisfy to be about this game: any rule, with every group in it present. */
const matchRules = (event, teams) => {
    if (teams.length === 2) return [[teams[0].aliases, teams[1].aliases]];
    const rules = [];
    const name = event.name || '';
    const ufc = norm(name).match(/\bufc (fight night )?\d+/);
    if (ufc) rules.push([[ufc[0]]]);
    // "UFC 335: Oliveira vs. Lopes" -> both surnames
    const vs = name.split(':').pop().split(/\s+vs\.?\s+/i);
    if (vs.length === 2) {
        const last = (s) => norm(s).split(' ').pop();
        if (last(vs[0]).length >= 3 && last(vs[1]).length >= 3) rules.push([[last(vs[0])], [last(vs[1])]]);
    }
    const gp = grandPrixAliases(name);
    if (gp.length) rules.push([gp]);
    return rules;
};

/* ------------------------------------------------------------- schedule */

const etDate = (ms) => {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' })
        .formatToParts(new Date(ms));
    const get = (type) => parts.find((p) => p.type === type).value;
    return `${get('year')}${get('month')}${get('day')}`;
};

/** ESPN's dates are US Eastern days: the one or two that cover this local day. */
const espnDatesFor = (dayStart) => uniq([etDate(dayStart), etDate(dayStart + DAY - 1)]);

const cache = new Map(); // `${league}|${date}` -> { at, promise }

const fetchLeagueDate = (league, date, maxAge) => {
    const key = `${league.id}|${date}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < maxAge) return hit.promise;
    const promise = fetch(`${ESPN}/${league.path}/scoreboard?dates=${date}`)
        .then((r) => (r.ok ? r.json() : { events: [] }))
        .then((j) => (j.events || []).map((e) => toGame(league, e)).filter(Boolean))
        .catch(() => {
            cache.delete(key);
            return [];
        });
    cache.set(key, { at: Date.now(), promise });
    return promise;
};

const toGame = (league, event) => {
    const comp = league.id === 'f1'
        ? (event.competitions || []).find((c) => /race/i.test(c.type?.abbreviation || c.type?.text || '')) || event.competitions?.[0]
        : event.competitions?.[0];
    if (!comp) return null;
    const status = comp.status?.type || event.status?.type || {};
    const competitors = comp.competitors || [];
    const teams = competitors.length === 2 && competitors.every((c) => c.team)
        ? competitors
            .map((c) => ({
                id: c.team.id,
                name: c.team.displayName,
                short: c.team.shortDisplayName || c.team.name || c.team.displayName,
                abbr: c.team.abbreviation,
                logo: c.team.logo,
                score: c.score,
                home: c.homeAway === 'home',
                winner: !!c.winner,
                aliases: teamAliases(c.team),
            }))
            .sort((a, b) => Number(a.home) - Number(b.home)) // away team first, as in "A at B"
        : [];
    const broadcasts = uniq([
        ...(comp.broadcasts || []).flatMap((b) => b.names || []),
        ...(comp.geoBroadcasts || []).map((g) => g.media?.shortName),
    ]);
    const startMs = Date.parse(comp.date || event.date);
    return {
        id: `${league.id}:${event.id}`,
        league,
        name: event.name,
        shortName: event.shortName,
        startMs,
        timeKnown: comp.timeValid !== false,
        state: status.state || 'pre', // pre | in | post
        detail: status.shortDetail || status.detail || '',
        teams,
        broadcasts,
        venue: comp.venue?.fullName || '',
        rules: matchRules(event, teams),
    };
};

/** All leagues' games that start on the local day beginning at dayStart, sorted by time. */
export const fetchDay = async (dayStart, { live = false } = {}) => {
    const maxAge = live ? MINUTE : 30 * MINUTE;
    const dates = espnDatesFor(dayStart);
    const lists = await Promise.all(LEAGUES.flatMap((league) => dates.map((d) => fetchLeagueDate(league, d, maxAge))));
    const seen = new Set();
    return lists.flat()
        .filter((g) => Number.isFinite(g.startMs) && g.startMs >= dayStart && g.startMs < dayStart + DAY)
        .filter((g) => !seen.has(g.id) && seen.add(g.id))
        .sort((a, b) => a.startMs - b.startMs || a.league.label.localeCompare(b.league.label));
};

/* ------------------------------------------------------------- matching */

/** Finds which game aliases occur in a text, as whole words. */
const buildMatcher = (games) => {
    const ids = new Map();
    const byFirstWord = new Map();
    const idOf = (alias) => {
        if (!ids.has(alias)) {
            ids.set(alias, ids.size);
            const words = alias.split(' ');
            if (!byFirstWord.has(words[0])) byFirstWord.set(words[0], []);
            byFirstWord.get(words[0]).push({ words, id: ids.get(alias) });
        }
        return ids.get(alias);
    };
    const rules = games.map((g) => g.rules.map((rule) => rule.map((group) => group.map(idOf))));

    const found = (text) => {
        const words = norm(text).split(' ');
        let set = null;
        for (let i = 0; i < words.length; i++) {
            const candidates = byFirstWord.get(words[i]);
            if (!candidates) continue;
            for (const { words: aw, id } of candidates) {
                let ok = true;
                for (let k = 1; k < aw.length; k++) if (words[i + k] !== aw[k]) { ok = false; break; }
                if (ok) (set ||= new Set()).add(id);
            }
        }
        return set;
    };
    const matches = (gameIndex, set) => rules[gameIndex].some((rule) => rule.every((group) => group.some((id) => set.has(id))));
    return { found, matches, any: ids.size > 0 };
};

// Broadcaster names as ESPN writes them -> how channels are usually named
const NETWORK_NAMES = {
    'espn+': ['espn+', 'espn plus'],
    'espn2': ['espn2', 'espn 2'],
    'espnu': ['espnu'],
    'espnews': ['espnews'],
    'prime video': ['prime video', 'amazon prime'],
    'paramount+': ['paramount+', 'paramount plus'],
    'apple tv': ['apple tv', 'mls season pass'],
    'peacock': ['peacock'],
    'fs1': ['fs1', 'fox sports 1'],
    'fs2': ['fs2', 'fox sports 2'],
    'cbssn': ['cbssn', 'cbs sports network'],
    'nfl net': ['nfl network'],
    'nfln': ['nfl network'],
    'nhl net': ['nhl network'],
    'mlb net': ['mlb network'],
    'nba tv': ['nba tv'],
    'usa net': ['usa network'],
    'tnt': ['tnt', 'tnt sports'],
    'trutv': ['trutv', 'tru tv'],
    'secn': ['sec network'],
    'accn': ['acc network'],
    'btn': ['btn', 'big ten network'],
    'golf': ['golf channel'],
};
// "FOX" shouldn't match FOX News or FOX Sports 1, nor "CBS" CBS Sports Network
const NOT_AFTER = new Set(['news', 'business', 'sports', 'sport', 'deportes', 'life', 'kids', 'comedy', 'cinema', 'movies', 'movie', 'classic', 'soul', 'weather', 'world', 'nation', 'reality', 'family']);

const networkPhrases = (network) => {
    const key = norm(network);
    return uniq([key, ...(NETWORK_NAMES[key] || [])]).filter((p) => p.length >= 2);
};

/** Whether a channel name is that broadcaster (as a whole phrase, not FOX News for FOX). */
const isNetworkChannel = (nameNorm, phrase) => {
    const text = ` ${nameNorm} `;
    let from = 0;
    for (;;) {
        const at = text.indexOf(` ${phrase} `, from);
        if (at < 0) return false;
        const next = text.slice(at + phrase.length + 2).split(' ')[0];
        if (!NOT_AFTER.has(next) || phrase.includes(' sports')) return true;
        from = at + 1;
    }
};

/**
 * For each game, the channels showing it: { [gameId]: [{ channel, how, programme? }] }, best first.
 * Guide matches need the programme to be on at kickoff.
 */
export const matchChannels = (games, channels, xmltvData, favorites = []) => {
    const result = Object.fromEntries(games.map((g) => [g.id, []]));
    if (!games.length || !channels.length) return result;
    const matcher = buildMatcher(games);
    const favoriteSet = new Set(favorites);
    const seen = new Map(games.map((g) => [g.id, new Set()]));
    const add = (game, channel, how, programme) => {
        const ids = seen.get(game.id);
        if (ids.has(channel)) return;
        ids.add(channel);
        result[game.id].push({ channel, how, programme });
    };

    if (matcher.any) {
        const first = games[0].startMs - HOUR;
        const last = games[games.length - 1].startMs + HOUR;

        // Channels sharing one guide (HD / FHD / 4K copies) are scanned once
        const byGuide = new Map();
        if (xmltvData) {
            for (const channel of channels) {
                const list = findProgrammes(xmltvData, channel);
                if (!list) continue;
                if (!byGuide.has(list)) byGuide.set(list, []);
                byGuide.get(list).push(channel);
            }
        }
        for (const [list, owners] of byGuide) {
            for (const p of list) {
                if (p.endMs < first || p.startMs > last) continue;
                const set = matcher.found(`${p.title} ${p.subTitle || ''} ${p.description || ''}`);
                if (!set) continue;
                games.forEach((game, i) => {
                    // On at kickoff (allowing for a late start or a guide that runs a little off)
                    if (p.startMs > game.startMs + 45 * MINUTE || p.endMs < game.startMs + 10 * MINUTE) return;
                    if (matcher.matches(i, set)) owners.forEach((c) => add(game, c, 'guide', p));
                });
            }
        }

        for (const channel of channels) {
            const set = matcher.found(channel.name);
            if (!set) continue;
            games.forEach((game, i) => { if (matcher.matches(i, set)) add(game, channel, 'event'); });
        }
    }

    // Broadcasters: every distinct network once over all channels
    const networks = uniq(games.flatMap((g) => g.broadcasts));
    if (networks.length) {
        const byNetwork = new Map(networks.map((n) => [n, []]));
        const phrases = networks.map((n) => [n, networkPhrases(n)]);
        for (const channel of channels) {
            const nameNorm = norm(channel.name);
            for (const [network, list] of phrases) {
                if (list.some((p) => isNetworkChannel(nameNorm, p))) byNetwork.get(network).push(channel);
            }
        }
        for (const game of games) {
            for (const network of game.broadcasts) byNetwork.get(network).forEach((c) => add(game, c, 'network'));
        }
    }

    const rank = { guide: 0, event: 1, network: 2 };
    for (const list of Object.values(result)) {
        list.sort((a, b) => rank[a.how] - rank[b.how]
            || Number(favoriteSet.has(b.channel.name)) - Number(favoriteSet.has(a.channel.name))
            || a.channel.name.length - b.channel.name.length
            || a.channel.name.localeCompare(b.channel.name));
    }
    return result;
};
