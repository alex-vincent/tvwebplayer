/**
 * The discovery rows on offer, and how list entries are read and packed. Shared by the app
 * (discovery.js) and the server's /api/discover, so it uses nothing from the browser.
 */

export const TMDB_KIND = { movie: 'movie', series: 'tv' };
const IMAGES = 'https://image.tmdb.org/t/p/';
const POSTER_SIZE = 'w342';

/** TMDB pages (of 20) a row reads on the home page: a library holds only some of each page. */
export const HOME_PAGES = 5;
/** Entries per MDBList list in the home page's bundle (See all reads the whole list). */
export const BUNDLE_LIST_CAP = 200;

const yearOf = (date) => (date ? Number(String(date).slice(0, 4)) || null : null);
export const tmdbImage = (path, size = POSTER_SIZE) => (path ? `${IMAGES}${size}${path}` : '');

/** A list entry: what a row needs to find a title in the library and show it. */
export const fromTmdb = (type) => (r) => ({
    type,
    tmdb: String(r.id),
    title: r.title || r.name || '',
    altTitle: r.original_title || r.original_name || '',
    year: yearOf(r.release_date || r.first_air_date),
    poster: tmdbImage(r.poster_path),
    rating: r.vote_average ? Math.round(r.vote_average * 10) / 10 : null,
});

export const fromMdblist = (r) => ({
    type: r.mediatype === 'show' ? 'series' : 'movie',
    tmdb: r.id ? String(r.id) : null,
    title: r.title || '',
    altTitle: '',
    year: Number(r.release_year) || null,
    poster: '',
    rating: null,
});

/**
 * Entries packed small for the bundle: [tmdb, title, year, poster path, rating, other title],
 * with empty values for what's missing and the other title only when it differs.
 */
export const packEntry = (e) => {
    const packed = [e.tmdb || '', e.title, e.year || 0, e.poster ? e.poster.slice(`${IMAGES}${POSTER_SIZE}`.length) : '', e.rating || 0];
    if (e.altTitle && e.altTitle !== e.title) packed.push(e.altTitle);
    return packed;
};
export const unpackEntry = (type) => ([tmdb, title, year, poster, rating, altTitle]) => ({
    type, tmdb: tmdb || null, title, altTitle: altTitle || '', year: year || null, poster: tmdbImage(poster), rating: rating || null,
});

/** A name for a list from its address: "user/top-horror-films" -> "Top horror films". */
export const mdblistTitle = (slug) => slug.split('/')[1].replace(/[-_]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

// TMDB genre ids
const MOVIE_GENRES = [
    ['action', 'Action', 28], ['comedy', 'Comedy', 35], ['horror', 'Horror', 27], ['scifi', 'Science fiction', 878],
    ['thriller', 'Thrillers', 53], ['animation', 'Animation', 16], ['family', 'Family', 10751], ['drama', 'Drama', 18],
    ['crime', 'Crime', 80], ['romance', 'Romance', 10749], ['documentary', 'Documentaries', 99], ['fantasy', 'Fantasy', 14],
    ['mystery', 'Mystery', 9648], ['war', 'War', 10752], ['history', 'History', 36], ['western', 'Westerns', 37],
];
const TV_GENRES = [
    ['action', 'Action & adventure', 10759], ['comedy', 'Comedy', 35], ['drama', 'Drama', 18], ['crime', 'Crime', 80],
    ['scifi', 'Sci-fi & fantasy', 10765], ['animation', 'Animation', 16], ['documentary', 'Documentaries', 99],
    ['mystery', 'Mystery', 9648], ['reality', 'Reality', 10764], ['kids', 'Kids', 10762], ['family', 'Family', 10751],
    ['war', 'War & politics', 10768],
];
// TMDB watch-provider ids (from JustWatch)
const SERVICES = [
    ['netflix', 'Netflix', 8], ['prime', 'Prime Video', 9], ['disney', 'Disney+', 337], ['max', 'HBO Max', 1899],
    ['apple', 'Apple TV+', 350], ['hulu', 'Hulu', 15], ['paramount', 'Paramount+', 531], ['peacock', 'Peacock', 386],
];

const tmdbRow = (id, title, group, path) => ({ id: `tmdb:${id}`, source: 'tmdb', title, group, path });
export const mdbRow = (slug, title, group, extra = {}) => ({ id: `mdb:${slug}`, source: 'mdblist', slug, title, group, ...extra });

const discover = (type, params) => `/discover/${TMDB_KIND[type]}?${new URLSearchParams(params)}`;

/**
 * Votes a title needs for "Top rated of all time". TMDB's own top-rated list counts titles with a
 * few hundred votes, so brand-new releases rated by early fans topped it; at these counts it
 * starts with The Shawshank Redemption and Breaking Bad, and still has ~2,000 films and ~250 shows.
 */
const TOP_RATED_VOTES = { movie: 3000, series: 2000 };

/**
 * Every row on offer per type. `on`: shown until changed in Settings (and sent in the home
 * page's bundle); `months`: only shown then (1-12), like Christmas films; `region`: depends
 * on the country (streaming services).
 */
export const ROWS = {
    movie: [
        { ...tmdbRow('trending', 'Trending this week', 'Popular', '/trending/movie/week'), on: true },
        { ...mdbRow('snoak/latest-movies-digital-release', 'New to streaming', 'Popular'), on: true },
        { ...tmdbRow('popular', 'Popular right now', 'Popular', '/movie/popular'), on: true },
        { ...mdbRow('snoak/trending-movies', 'Trending on Trakt', 'Popular') },
        { ...mdbRow('linaspurinis/imdb-moviemeter-top-100', 'IMDb MOVIEmeter top 100', 'Popular') },
        { ...mdbRow('garycrawfordgc/latest-blu-ray-releases', 'New on Blu-ray', 'Popular') },
        ...SERVICES.map(([id, name, provider], i) => ({
            ...tmdbRow(`service:${id}`, `Popular on ${name}`, 'Streaming services', discover('movie', { with_watch_providers: provider, sort_by: 'popularity.desc' })),
            region: true,
            on: i < 5,
        })),
        { ...mdbRow('snoak/imdb-top-250-movies', 'IMDb Top 250', 'Acclaimed'), on: true },
        { ...tmdbRow('top_rated', 'Top rated of all time', 'Acclaimed', discover('movie', { sort_by: 'vote_average.desc', 'vote_count.gte': TOP_RATED_VOTES.movie })), on: true },
        { ...mdbRow('hdlists/100-on-rottentomatoes-com', '100% on Rotten Tomatoes', 'Acclaimed'), on: true },
        { ...mdbRow('hdlists/mindfuck-movies', 'Mind-benders', 'Curated'), on: true },
        { ...mdbRow('hdlists/crazy-plot-twists', 'Crazy plot twists', 'Curated'), on: true },
        { ...mdbRow('hdlists/based-on-or-inspired-by-a-true-story', 'Based on a true story', 'Curated'), on: true },
        { ...mdbRow('hdlists/nostalgiac-movies-from-the-80s-90s', '80s & 90s nostalgia', 'Curated'), on: true },
        { ...mdbRow('hdlists/christmas-movies', 'Christmas movies', 'Curated', { months: [11, 12] }), on: true },
        ...MOVIE_GENRES.map(([id, name, genre], i) => ({
            ...tmdbRow(`genre:${id}`, name, 'Genres', discover('movie', { with_genres: genre, sort_by: 'popularity.desc', 'vote_count.gte': 200 })),
            on: i < 7,
        })),
    ],
    series: [
        { ...tmdbRow('trending', 'Trending this week', 'Popular', '/trending/tv/week'), on: true },
        { ...mdbRow('snoak/trakt-s-trending-shows', 'Trending on Trakt', 'Popular'), on: true },
        { ...tmdbRow('popular', 'Popular right now', 'Popular', '/tv/popular'), on: true },
        { ...mdbRow('garycrawfordgc/latest-tv-shows', 'New shows', 'Popular'), on: true },
        { ...tmdbRow('airing', 'On the air', 'Popular', '/tv/on_the_air') },
        ...SERVICES.map(([id, name, provider], i) => ({
            ...tmdbRow(`service:${id}`, `Popular on ${name}`, 'Streaming services', discover('series', { with_watch_providers: provider, sort_by: 'popularity.desc' })),
            region: true,
            on: i < 5,
        })),
        { ...mdbRow('garycrawfordgc/bbc-shows', 'From the BBC', 'Streaming services') },
        { ...mdbRow('snoak/imdb-top-250-shows', 'IMDb Top 250', 'Acclaimed'), on: true },
        { ...tmdbRow('top_rated', 'Top rated of all time', 'Acclaimed', discover('series', { sort_by: 'vote_average.desc', 'vote_count.gte': TOP_RATED_VOTES.series })), on: true },
        { ...mdbRow('snoak/trending-anime-shows', 'Trending anime', 'Curated'), on: true },
        ...TV_GENRES.map(([id, name, genre], i) => ({
            ...tmdbRow(`genre:${id}`, name, 'Genres', discover('series', { with_genres: genre, sort_by: 'popularity.desc', 'vote_count.gte': 100 })),
            on: i < 6,
        })),
    ],
};

/** The row ids shown until the user picks their own. */
export const defaultRowIds = (type) => ROWS[type].filter((r) => r.on).map((r) => r.id);

/** A TMDB row's request: its path and parameters (the country for streaming-service rows). */
export const tmdbRequest = (row, region) => {
    const [path, query] = row.path.split('?');
    const params = { ...Object.fromEntries(new URLSearchParams(query || '')), language: 'en-US' };
    if (row.region) params.watch_region = region;
    return { path, params };
};
