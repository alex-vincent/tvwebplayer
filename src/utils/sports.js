/**
 * Sports schedule (ESPN's public scoreboard) and finding the games on your channels.
 *
 * A game is matched to a channel in four ways, strongest first:
 *  - guide:   the channel's TV guide has a programme at game time naming both teams
 *  - event:   the channel's own name names both teams (providers' event / PPV channels)
 *  - network: the channel is named after a broadcaster ESPN lists for the game (ESPN, TNT, CBS…)
 *  - rights:  the channel belongs to a broadcaster outside the US that has the competition (beIN, Canal+)
 */
import { findProgrammes } from './xmltvParser';
import { pageHidden } from './pageVisibility';

const ESPN = 'https://site.api.espn.com/apis/site/v2/sports';
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

// rights: broadcasters outside the US that ESPN doesn't list (see RIGHTS_HOLDERS): beIN Sports
// holds all of these in the Middle East & North Africa and most of them in France, Canal+ the
// Premier League, European cups and F1 in France.
export const LEAGUES = [
    { id: 'nfl', label: 'NFL', path: 'football/nfl' },
    { id: 'ncaaf', label: 'College Football', path: 'football/college-football' },
    { id: 'nba', label: 'NBA', path: 'basketball/nba' },
    { id: 'ncaam', label: 'College Basketball', path: 'basketball/mens-college-basketball' },
    { id: 'wnba', label: 'WNBA', path: 'basketball/wnba' },
    { id: 'nhl', label: 'NHL', path: 'hockey/nhl' },
    { id: 'mlb', label: 'MLB', path: 'baseball/mlb' },
    { id: 'cfl', label: 'CFL', path: 'football/cfl' },
    { id: 'epl', label: 'Premier League', path: 'soccer/eng.1', rights: ['bein', 'canal+'] },
    { id: 'ucl', label: 'Champions League', path: 'soccer/uefa.champions', rights: ['bein', 'canal+'] },
    { id: 'uel', label: 'Europa League', path: 'soccer/uefa.europa', rights: ['bein', 'canal+'] },
    { id: 'laliga', label: 'LaLiga', path: 'soccer/esp.1', rights: ['bein'] },
    { id: 'seriea', label: 'Serie A', path: 'soccer/ita.1', rights: ['bein'] },
    { id: 'bundesliga', label: 'Bundesliga', path: 'soccer/ger.1', rights: ['bein'] },
    { id: 'dfbpokal', label: 'DFB-Pokal', path: 'soccer/ger.dfb_pokal' },
    { id: 'ligue1', label: 'Ligue 1', path: 'soccer/fra.1', rights: ['bein', 'ligue 1+'] },
    { id: 'mls', label: 'MLS', path: 'soccer/usa.1' },
    { id: 'worldcup', label: 'World Cup', path: 'soccer/fifa.world', rights: ['bein'] },
    { id: 'nations', label: 'Nations League', path: 'soccer/uefa.nations' },
    { id: 'euroq', label: 'Euro Qualifying', path: 'soccer/uefa.euroq' },
    { id: 'wcq', label: 'World Cup Qualifying', path: 'soccer/fifa.worldq.uefa' },
    { id: 'friendly', label: 'Friendlies', path: 'soccer/fifa.friendly' },
    // tennis: the draw of each tournament to show (ESPN's ATP feed also has the women's draws at Slams)
    { id: 'atp', label: 'ATP', path: 'tennis/atp', tennis: 'mens-singles' },
    { id: 'wta', label: 'WTA', path: 'tennis/wta', tennis: 'womens-singles' },
    { id: 'ufc', label: 'UFC', path: 'mma/ufc' },
    { id: 'f1', label: 'Formula 1', path: 'racing/f1', rights: ['canal+'] },
];

/**
 * What a team or player you follow belongs to. Soccer clubs and national teams play in several
 * competitions, and tennis players on both tours' feeds, under the same ESPN id: following one
 * follows them everywhere. Elsewhere it's the league (NFL and college teams share ids).
 */
const scopeOf = (league) => {
    const sport = league.path.split('/')[0];
    return sport === 'soccer' || sport === 'tennis' ? sport : league.id;
};

/** The key a team or player is followed by: 'soccer:359', 'tennis:3343', 'nba:18'. */
export const teamKey = (leagueId, id) => {
    const league = LEAGUES.find((l) => l.id === leagueId);
    return `${league ? scopeOf(league) : leagueId}:${id}`;
};

/** The leagues to look in for the next games of the teams you follow. */
export const followedLeagues = (followed) => {
    const scopes = new Set(followed.map((f) => teamKey(f.league, f.id).split(':')[0]));
    return LEAGUES.filter((l) => scopes.has(scopeOf(l))).map((l) => l.id);
};

/* ------------------------------------------------------------------ text */

/**
 * Lower case, no accents or punctuation (keeps "+", as in ESPN+), single spaces.
 * Arabic letters are kept, without vowel marks and with the alef / hamza / taa marbuta
 * variants folded together, so Arabic TV guides can be matched too.
 */
export const norm = (text) => (text || '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ًͯ-ٰٟـ]/g, '')
    .replace(/ٱ/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9+ء-ي]+/g, ' ')
    .trim();

const uniq = (list) => [...new Set(list.filter(Boolean))];

// Too common to identify a team on their own
const GENERIC = new Set(['city', 'united', 'real', 'state', 'athletic', 'sporting', 'fc', 'sc', 'cf', 'club', 'the']);

/**
 * Other names TV guides use for soccer clubs, by ESPN's display name: English short forms,
 * the French names on beIN Sports / Canal+ France, and the Arabic names on beIN Sports MENA.
 */
const CLUB_NAMES = {
    // Premier League
    'Arsenal': ['آرسنال', 'أرسنال'],
    'Aston Villa': ['أستون فيلا'],
    'AFC Bournemouth': ['بورنموث'],
    'Brentford': ['برينتفورد'],
    'Brighton & Hove Albion': ['برايتون'],
    'Burnley': ['بيرنلي'],
    'Chelsea': ['تشيلسي'],
    'Crystal Palace': ['كريستال بالاس'],
    'Everton': ['إيفرتون'],
    'Fulham': ['فولهام'],
    'Leeds United': ['ليدز'],
    'Liverpool': ['ليفربول'],
    'Manchester City': ['مانشستر سيتي'],
    'Manchester United': ['Man United', 'Man Utd', 'مانشستر يونايتد'],
    'Newcastle United': ['نيوكاسل'],
    'Nottingham Forest': ["Nott'm Forest", 'Nottingham', 'نوتنغهام فورست', 'نوتينغهام فورست'],
    'Sunderland': ['سندرلاند'],
    'Tottenham Hotspur': ['Tottenham', 'توتنهام'],
    'West Ham United': ['West Ham', 'وست هام'],
    'Wolverhampton Wanderers': ['Wolves', 'Wolverhampton', 'وولفرهامبتون'],
    // LaLiga
    'Alavés': ['ألافيس'],
    'Athletic Club': ['Athletic Bilbao', 'Bilbao', 'أتلتيك بلباو', 'بلباو'],
    'Atlético Madrid': ['Atlético de Madrid', 'Atleti', 'أتلتيكو مدريد'],
    'Barcelona': ['Barcelone', 'Barça', 'برشلونة'],
    'Celta Vigo': ['Celta', 'سيلتا فيغو'],
    'Deportivo': ['La Corogne', 'ديبورتيفو'],
    'Elche': ['إلتشي'],
    'Espanyol': ['إسبانيول'],
    'Getafe': ['خيتافي'],
    'Girona': ['Gérone', 'جيرونا'],
    'Las Palmas': ['لاس بالماس'],
    'Levante': ['ليفانتي'],
    'Málaga': ['ملقة', 'مالاغا'],
    'Mallorca': ['Majorque', 'مايوركا'],
    'Osasuna': ['أوساسونا'],
    'Racing Santander': ['Santander', 'راسينغ سانتاندير'],
    'Rayo Vallecano': ['رايو فاييكانو'],
    'Real Betis': ['ريال بيتيس'],
    'Real Madrid': ['ريال مدريد'],
    'Real Sociedad': ['ريال سوسيداد'],
    'Sevilla': ['Séville', 'إشبيلية'],
    'Valencia': ['Valence', 'فالنسيا'],
    'Villarreal': ['فياريال'],
    // Serie A
    'AC Milan': ['ميلان'],
    'AS Roma': ['Roma', 'Rome', 'AS Rome', 'روما'],
    'Atalanta': ['Atalanta Bergame', 'أتالانتا'],
    'Bologna': ['Bologne', 'بولونيا'],
    'Cagliari': ['كالياري'],
    'Como': ['Côme', 'كومو'],
    'Fiorentina': ['فيورنتينا'],
    'Genoa': ['Gênes', 'جنوى'],
    'Internazionale': ['Inter', 'إنتر ميلان', 'الإنتر'],
    'Juventus': ['Juve', 'يوفنتوس'],
    'Lazio': ['لاتسيو'],
    'Lecce': ['ليتشي'],
    'Napoli': ['Naples', 'نابولي'],
    'Parma': ['Parme', 'بارما'],
    'Sassuolo': ['ساسولو'],
    'Torino': ['تورينو'],
    'Udinese': ['أودينيزي'],
    'Venezia': ['Venise', 'فينيسيا'],
    // Bundesliga
    'Bayer Leverkusen': ['ليفركوزن'],
    'Bayern Munich': ['Bayern München', 'بايرن ميونخ', 'بايرن ميونيخ'],
    'Borussia Dortmund': ['BVB', 'دورتموند'],
    'Borussia Mönchengladbach': ['Mönchengladbach', 'مونشنغلادباخ'],
    'Eintracht Frankfurt': ['Francfort', 'فرانكفورت'],
    'FC Augsburg': ['Augsbourg', 'أوغسبورغ'],
    'FC Cologne': ['Köln', 'كولن'],
    'Hamburg SV': ['Hamburger SV', 'Hambourg', 'هامبورغ'],
    'Mainz': ['Mayence', 'ماينز'],
    'RB Leipzig': ['Leipzig', 'لايبزيغ'],
    'SC Freiburg': ['Fribourg', 'فرايبورغ'],
    'Schalke 04': ['شالكه'],
    'TSG Hoffenheim': ['هوفنهايم'],
    '1. FC Union Berlin': ['يونيون برلين'],
    'VfB Stuttgart': ['شتوتغارت'],
    'VfL Wolfsburg': ['Wolfsbourg', 'فولفسبورغ'],
    'Werder Bremen': ['Brême', 'بريمن'],
    // Ligue 1
    'AJ Auxerre': ['أوكسير'],
    'AS Monaco': ['موناكو'],
    'Angers': ['أنجيه'],
    'Brest': ['Stade Brestois', 'بريست'],
    'Le Havre AC': ['Le Havre', 'لوهافر'],
    'Lens': ['لانس'],
    'Lille': ['LOSC', 'ليل'],
    'Lorient': ['لوريان'],
    'Lyon': ['ليون'],
    'Marseille': ['مارسيليا'],
    'Nantes': ['نانت'],
    'Nice': ['نيس'],
    'Paris FC': ['باريس إف سي'],
    'Paris Saint-Germain': ['Paris SG', 'Paris St-Germain', 'باريس سان جيرمان'],
    'Stade Rennais': ['رين'],
    'Strasbourg': ['ستراسبورغ'],
    'Toulouse': ['تولوز'],
    // Elsewhere in Europe
    'Ajax Amsterdam': ['Ajax', 'أياكس'],
    'Benfica': ['بنفيكا'],
    'Celtic': ['سيلتيك'],
    'Club Brugge': ['Club Bruges', 'Bruges', 'كلوب بروج'],
    'FC Copenhagen': ['Copenhague', 'كوبنهاغن'],
    'FC Porto': ['Porto', 'بورتو'],
    'Fenerbahce': ['فنربخشة'],
    'Galatasaray': ['غلطة سراي', 'جلطة سراي'],
    'PSV Eindhoven': ['PSV', 'آيندهوفن'],
    'Shakhtar Donetsk': ['شاختار'],
    'Sporting CP': ['Sporting Portugal', 'Sporting Lisbon', 'Sporting Lisbonne', 'سبورتينغ لشبونة'],
    // National teams: French, German and Arabic names
    'Argentina': ['Argentine', 'Argentinien', 'الأرجنتين'],
    'Austria': ['Autriche', 'Österreich', 'النمسا'],
    'Belgium': ['Belgique', 'Belgien', 'بلجيكا'],
    'Brazil': ['Brésil', 'Brasilien', 'البرازيل'],
    'Croatia': ['Croatie', 'Kroatien', 'كرواتيا'],
    'Czechia': ['Czech Republic', 'Tchéquie', 'Tschechien', 'التشيك'],
    'Denmark': ['Danemark', 'Dänemark', 'الدنمارك'],
    'England': ['Angleterre', 'إنجلترا'],
    'France': ['Frankreich', 'فرنسا'],
    'Germany': ['Allemagne', 'Deutschland', 'ألمانيا'],
    'Italy': ['Italie', 'Italien', 'إيطاليا'],
    'Morocco': ['Maroc', 'Marokko', 'المغرب'],
    'Netherlands': ['Holland', 'Pays-Bas', 'Niederlande', 'هولندا'],
    'Norway': ['Norvège', 'Norwegen', 'النرويج'],
    'Poland': ['Pologne', 'Polen', 'بولندا'],
    'Portugal': ['البرتغال'],
    'Scotland': ['Écosse', 'Schottland', 'اسكتلندا'],
    'Spain': ['Espagne', 'Spanien', 'إسبانيا'],
    'Sweden': ['Suède', 'Schweden', 'السويد'],
    'Switzerland': ['Suisse', 'Schweiz', 'سويسرا'],
    'Türkiye': ['Turkey', 'Turquie', 'Türkei', 'تركيا'],
    'United States': ['USA', 'USMNT', 'États-Unis', 'الولايات المتحدة'],
    'Wales': ['Pays de Galles', 'ويلز'],
};
const clubNames = new Map(Object.entries(CLUB_NAMES).map(([name, others]) => [norm(name), others]));

const teamAliases = (team) => {
    const names = [team.displayName, team.shortDisplayName, team.name, team.alternateName];
    return uniq([...names, ...(clubNames.get(norm(team.displayName)) || [])].map(norm))
        .filter((a) => a.length >= 3 && !GENERIC.has(a));
};

/** "Etihad Airways Abu Dhabi Grand Prix" -> ["dhabi grand prix", "abu dhabi grand prix", "dhabi gp", …] */
const grandPrixAliases = (name) => {
    const words = norm(name).split(' ');
    const at = words.indexOf('grand');
    if (at < 1 || words[at + 1] !== 'prix') return [];
    const one = words.slice(at - 1, at).join(' ');
    const two = words.slice(Math.max(0, at - 2), at).join(' ');
    return uniq([`${one} grand prix`, `${two} grand prix`, `${two} gp`]);
};

/** "Félix Auger-Aliassime" -> ["felix auger aliassime", "auger aliassime", "aliassime"] */
const playerAliases = (athlete) => {
    const words = norm(athlete.displayName).split(' ');
    return uniq([words.join(' '), words.slice(1).join(' '), words[words.length - 1]])
        .filter((a) => a.length >= 4);
};

/** "Bybit Stockholm Open" -> ["bybit stockholm open", "stockholm open"] (sponsors come first) */
const tournamentAliases = (name) => {
    const words = norm(name).split(' ');
    return uniq([words.join(' '), words.length >= 3 ? words.slice(1).join(' ') : '']).filter((a) => a.length >= 6);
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
        .then((j) => (j.events || []).flatMap((e) => (league.tennis ? toMatches(league, e) : [toGame(league, e)])).filter(Boolean))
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
    const clockInfo = comp.status || event.status || {};
    const status = clockInfo.type || {};
    const competitors = comp.competitors || [];
    const teams = competitors.length === 2 && competitors.every((c) => c.team)
        ? competitors
            .map((c) => ({
                key: teamKey(league.id, c.team.id),
                league: league.id,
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
        halftime: status.name === 'STATUS_HALFTIME',
        period: clockInfo.period || 0,
        clock: Number(clockInfo.clock) || 0, // seconds: elapsed in soccer, left in the period elsewhere
        teams,
        broadcasts,
        venue: comp.venue?.fullName || '',
        rules: matchRules(event, teams),
    };
};

/**
 * A tennis tournament's singles matches, as games with the two players as their teams. Each player's
 * score is the sets they've won, and `sets` the games of each set ({ value, tiebreak, won }).
 */
const toMatches = (league, event) => (event.groupings || [])
    .filter((g) => g.grouping?.slug === league.tennis)
    .flatMap((g) => g.competitions || [])
    .map((comp) => {
        const players = comp.competitors || [];
        if (players.length !== 2 || !players.every((c) => c.athlete)) return null;
        const status = comp.status?.type || {};
        const teams = players
            .map((c) => ({
                key: teamKey(league.id, c.id),
                league: league.id,
                id: c.id,
                name: c.athlete.displayName,
                short: c.athlete.shortName || c.athlete.displayName,
                abbr: c.athlete.displayName.split(' ').map((w) => w[0]).join('').slice(0, 3),
                logo: c.athlete.flag?.href,
                seed: c.curatedRank?.current,
                score: String((c.linescores || []).filter((s) => s.winner).length),
                sets: (c.linescores || []).map((s) => ({ value: s.value, tiebreak: s.tiebreak, won: !!s.winner })),
                home: c.homeAway === 'home',
                winner: !!c.winner,
                aliases: playerAliases(c.athlete),
            }))
            .sort((a, b) => Number(a.home) - Number(b.home));
        const round = comp.round?.displayName || '';
        // Both players' names; from the quarterfinals on, when few matches are played at once,
        // a programme naming the tournament too (guides often don't name the players)
        const rules = [[teams[0].aliases, teams[1].aliases]];
        const late = /quarter|semi|final|group|robin/i.test(round) && !/qualif/i.test(round);
        if (late) rules.push([tournamentAliases(event.name)]);
        return {
            id: `${league.id}:${comp.id}`,
            league,
            name: `${teams[1].name} v ${teams[0].name}`,
            shortName: `${teams[1].short} v ${teams[0].short}`,
            tournament: event.name,
            round,
            startMs: Date.parse(comp.date || comp.startDate),
            timeKnown: comp.timeValid !== false,
            state: status.state || 'pre',
            detail: status.shortDetail || status.detail || '',
            halftime: false,
            period: comp.status?.period || 0,
            clock: 0,
            teams,
            broadcasts: uniq([
                ...(comp.broadcasts || []).flatMap((b) => b.names || []),
                ...(comp.geoBroadcasts || []).map((g) => g.media?.shortName),
            ]),
            venue: [comp.venue?.court, comp.venue?.fullName].filter(Boolean).join(', '),
            rules,
        };
    });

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

/**
 * Games of these leagues from the start of fromDay through `days` days, sorted by time: to find the
 * next game of each team you follow. Today's scores are refreshed every minute, later days every 30.
 */
export const fetchAhead = async (leagueIds, fromDay, days) => {
    const leagues = LEAGUES.filter((l) => leagueIds.includes(l.id));
    const until = fromDay + days * DAY;
    const today = etDate(Date.now());
    const dates = uniq(Array.from({ length: days }, (_, i) => espnDatesFor(fromDay + i * DAY)).flat());
    // A tennis feed has every tournament on that date, whole, and they last a week or more:
    // every third date finds them all (and a Slam's feed is big)
    const datesOf = (league) => (league.tennis ? dates.filter((_, i) => i % 3 === 0 || i === dates.length - 1) : dates);
    const lists = await Promise.all(leagues.flatMap((league) => datesOf(league).map((d) => fetchLeagueDate(league, d, d <= today ? MINUTE : 30 * MINUTE))));
    const seen = new Set();
    return lists.flat()
        .filter((g) => Number.isFinite(g.startMs) && g.startMs >= fromDay && g.startMs < until)
        .filter((g) => !seen.has(g.id) && seen.add(g.id))
        .sort((a, b) => a.startMs - b.startMs);
};

export const isSoccer = (game) => game.league.path.startsWith('soccer/');
export const isTennis = (game) => !!game.league.tennis;

// Periods and their length in minutes, for leagues whose clock counts down
const PERIODS = { nfl: [4, 15], ncaaf: [4, 15], cfl: [4, 15], nba: [4, 12], wnba: [4, 10], ncaam: [2, 20], nhl: [3, 20] };

/** How far through a live game is (0–1), or null when that can't be told (UFC, F1). */
export const progressOf = (game) => {
    if (game.state !== 'in') return null;
    if (isSoccer(game)) return game.halftime ? 0.5 : Math.min(1, game.clock / 60 / 90);
    const periods = PERIODS[game.league.id];
    if (periods && game.period) {
        const [count, length] = periods;
        const done = Math.min(game.period - 1, count) * length + Math.max(0, length - game.clock / 60);
        return Math.min(1, done / (count * length));
    }
    if (game.league.id === 'mlb' && game.period) return Math.min(1, (game.period - 0.5) / 9);
    return null;
};

// About how long a game is on air from its start time, in minutes (soccer and the rest: see replayWindow)
const ON_AIR = { nfl: 210, ncaaf: 225, cfl: 195, nba: 165, wnba: 135, ncaam: 150, nhl: 165, mlb: 195, ufc: 300, f1: 150 };

/**
 * The stretch of a channel's catch-up to play for a finished game: from just before the start
 * to its usual length later, or to the end of the guide's programme for it if that's later.
 */
export const replayWindow = (game, programme) => {
    const startMs = !game.timeKnown && programme ? programme.startMs : game.startMs - 5 * MINUTE;
    const minutes = ON_AIR[game.league.id] ?? (isSoccer(game) ? 130 : 180);
    return { startMs, endMs: Math.max(startMs + minutes * MINUTE, programme?.endMs || 0) };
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

    /** Same as found, for text that has been through norm() already. */
    const foundNorm = (normText) => {
        const words = normText.split(' ');
        let set = null;
        const at = (i, first) => {
            const candidates = byFirstWord.get(first);
            if (!candidates) return;
            for (const { words: aw, id } of candidates) {
                let ok = true;
                for (let k = 1; k < aw.length; k++) if (words[i + k] !== aw[k]) { ok = false; break; }
                if (ok) (set ||= new Set()).add(id);
            }
        };
        for (let i = 0; i < words.length; i++) {
            at(i, words[i]);
            // Arabic writes "and" as a prefix: "ليفربول ومانشستر سيتي"
            if (words[i].length > 3 && words[i][0] === 'و') at(i, words[i].slice(1));
        }
        return set;
    };
    const matches = (gameIndex, set) => rules[gameIndex].some((rule) => rule.every((group) => group.some((id) => set.has(id))));
    return { foundNorm, matches, any: ids.size > 0 };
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

/** The word after `brand` in a channel name (null for the last word), for each time it occurs. */
const wordsAfter = (words, brands) => words.flatMap((w, i) => (brands.includes(w) ? [words[i + 1] ?? null] : []));

// beIN and Canal+ also have film, series and kids channels
const BEIN_OTHER = new Set(['movies', 'movie', 'series', 'drama', 'gourmet', 'box', 'junior', 'jeem', 'baraem', 'fatafeat', 'cinema', 'home']);
const CANAL_OTHER = new Set(['cinema', 'cinemas', 'series', 'docs', 'doc', 'kids', 'family', 'grand', 'decale', 'premiere', 'box', 'action', 'comedie', 'pop']);

/** Rights holders of LEAGUES[].rights: whether a (normalised) channel name is one of their sports channels. */
const RIGHTS_HOLDERS = {
    // "beIN Sports 1", "beIN SPORTS MAX 4", "BEIN 2 FHD", "beINSports HD"
    'bein': (name) => {
        const words = name.replace(/\bbein ?sports?\b/g, 'bein sports').split(' ');
        return wordsAfter(words, ['bein']).some((next) => !BEIN_OTHER.has(next));
    },
    // "Canal+", "CANAL+ SPORT 360", "Canal+ Foot", "Canal Plus Sport"; not Canal+ Cinéma
    'canal+': (name) => {
        const words = name.replace(/\bcanal ?(\+|plus\b) ?/g, 'canal+ ').trim().split(' ');
        return wordsAfter(words, ['canal+']).some((next) => !CANAL_OTHER.has(next));
    },
    'ligue 1+': (name) => isNetworkChannel(name, 'ligue 1+'),
};

/**
 * What only depends on the channel list, kept per list so opening Sports again, or another day,
 * doesn't redo it: each channel's normalised name, and the channels of each broadcaster and rights holder.
 */
const channelIndexes = new WeakMap();
const channelIndex = (channels) => {
    let index = channelIndexes.get(channels);
    if (!index) {
        index = { names: channels.map((c) => norm(c.name)), networks: new Map(), holders: new Map() };
        channelIndexes.set(channels, index);
    }
    return index;
};
const networkChannels = (channels, network) => {
    const index = channelIndex(channels);
    if (!index.networks.has(network)) {
        const phrases = networkPhrases(network);
        index.networks.set(network, channels.filter((_, i) => phrases.some((p) => isNetworkChannel(index.names[i], p))));
    }
    return index.networks.get(network);
};
const holderChannels = (channels, holder) => {
    const index = channelIndex(channels);
    if (!index.holders.has(holder)) {
        index.holders.set(holder, channels.filter((_, i) => RIGHTS_HOLDERS[holder](index.names[i])));
    }
    return index.holders.get(holder);
};

/** Index of the first value in a sorted list that is >= x. */
const lowerBound = (sorted, x) => {
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (sorted[mid] < x) lo = mid + 1; else hi = mid;
    }
    return lo;
};

/**
 * The matching, as steps: it yields every so often so a caller can pause between them
 * and keep the page responsive. Returns { [gameId]: [{ channel, how, programme? }] }.
 */
function* matchSteps(games, channels, xmltvData, favorites) {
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

    const { names } = channelIndex(channels);
    yield;

    if (matcher.any) {
        const first = games[0].startMs - HOUR;
        const last = games[games.length - 1].startMs + HOUR;
        const kickoffs = games.map((g) => g.startMs).sort((a, b) => a - b);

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
                // On at kickoff (allowing for a late start or a guide that runs a little off)
                const on = (game) => p.startMs <= game.startMs + 45 * MINUTE && p.endMs >= game.startMs + 10 * MINUTE;
                // Most programmes aren't on at any kickoff: skip them before reading their text
                const k = kickoffs[lowerBound(kickoffs, p.startMs - 45 * MINUTE)];
                if (k === undefined || k > p.endMs - 10 * MINUTE) continue;
                const named = (normText) => {
                    const set = matcher.foundNorm(normText);
                    return set ? games.filter((game, i) => on(game) && matcher.matches(i, set)) : [];
                };
                // A title naming a game wins: guides sometimes carry another game's description
                const title = norm(`${p.title} ${p.subTitle || ''}`);
                let found = named(title);
                if (!found.length && p.description) found = named(`${title} ${norm(p.description)}`.trim());
                for (const game of found) owners.forEach((c) => add(game, c, 'guide', p));
            }
            yield;
        }

        for (let c = 0; c < channels.length; c++) {
            const set = matcher.foundNorm(names[c]);
            if (set) games.forEach((game, i) => { if (matcher.matches(i, set)) add(game, channels[c], 'event'); });
            if (c % 1000 === 999) yield;
        }
    }

    // Broadcasters, then rights holders ESPN doesn't list (beIN Sports, Canal+…).
    // Each one's channels are found once over all channels, and kept for next time.
    for (const game of games) {
        for (const network of game.broadcasts) networkChannels(channels, network).forEach((c) => add(game, c, 'network'));
        yield;
    }
    for (const game of games) {
        for (const h of game.league.rights || []) holderChannels(channels, h).forEach((c) => add(game, c, 'rights'));
        yield;
    }

    const rank = { guide: 0, event: 1, network: 2, rights: 3 };
    for (const list of Object.values(result)) {
        list.sort((a, b) => rank[a.how] - rank[b.how]
            || Number(favoriteSet.has(b.channel.name)) - Number(favoriteSet.has(a.channel.name))
            || a.channel.name.length - b.channel.name.length
            || a.channel.name.localeCompare(b.channel.name));
    }
    return result;
}

/**
 * For each game, the channels showing it: { [gameId]: [{ channel, how, programme? }] }, best first.
 * Guide matches need the programme to be on at kickoff.
 */
export const matchChannels = (games, channels, xmltvData, favorites = []) => {
    const steps = matchSteps(games, channels, xmltvData, favorites);
    for (;;) {
        const step = steps.next();
        if (step.done) return step.value;
    }
};

const SLICE_MS = 8;
// One slice per frame, just after the browser draws it (rAF doesn't run in a hidden tab: use a timer there)
const nextTask = () => new Promise((resolve) => {
    if (pageHidden()) setTimeout(resolve, 0);
    else requestAnimationFrame(() => setTimeout(resolve, 0));
});

/**
 * matchChannels without freezing the page: works in slices of a few milliseconds, letting the
 * browser draw and handle input in between. Resolves to null if the signal aborts first.
 */
export const matchChannelsAsync = async (games, channels, xmltvData, favorites = [], signal) => {
    const steps = matchSteps(games, channels, xmltvData, favorites);
    for (;;) {
        await nextTask();
        if (signal?.aborted) return null;
        const until = performance.now() + SLICE_MS;
        do {
            const step = steps.next();
            if (step.done) return step.value;
        } while (performance.now() < until);
    }
};
