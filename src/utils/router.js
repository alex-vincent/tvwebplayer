import { useEffect } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore, selectRadioStations } from '../store/useStore';
import { useVodStore, serversOn, WATCHED_AT } from '../store/useVodStore';
import { MY_LIST, DISCOVER } from '../components/Vod/vodShared';
import { closeToPoster } from './viewTransition';

/**
 * The address bar follows where you are, so a refresh (or a shared link) opens the same page,
 * and the browser's Back and Forward buttons move between pages.
 *
 *   /settings                          Settings & playlist
 *   /live, /live/<channel>?group=News  Live TV: the guide, a channel playing, the category shown
 *   /sports, /radio
 *   /movies, /series                   home
 *   /movies/my-list                    My list
 *   /movies/lists/<row>                a home row in full ("See all")
 *   /movies/search?q=…                 search results
 *   /movies/<source>/<id>              a title's page
 *   /movies/<source>/<id>/watch        playing it (episodes: the series' page + /watch)
 *
 * The URL says which page; the history entry also keeps what's needed to show it exactly as it
 * was (the title's details, the episode playing, a catch-up replay), which browsers keep across
 * a refresh. Without it (a link opened fresh) the page is rebuilt from the URL alone.
 *
 * The desktop app loads the page from a file, where paths can't be reloaded: it uses #/movies…
 */

const HASH = typeof window !== 'undefined' && window.location.protocol === 'file:';

const SEGMENT = { movie: 'movies', series: 'series' };
const isVod = (x) => x === 'movie' || x === 'series';

const enc = encodeURIComponent;
const dec = (part) => {
    try { return decodeURIComponent(part); } catch { return part; }
};

/** The page's current address, as a path with its query: "/movies/search?q=dune". */
const currentUrl = () => (HASH ? window.location.hash.slice(1) || '/' : window.location.pathname + window.location.search);
const pathOf = (url) => url.split('?')[0];

const write = (url, state, replace) => {
    const method = replace ? 'replaceState' : 'pushState';
    const target = HASH ? `#${url}` : url;
    try {
        window.history[method](state, '', target);
    } catch {
        // State the browser can't copy (or too many changes in a short time): the address alone
        try { window.history[method](null, '', target); } catch { /* keep the old address */ }
    }
};

/** How a channel is named in its URL: the provider's stream id, else its name. */
export const channelKey = (channel) => String(channel.id ?? channel.name);

const sameTitle = (a, source, id) => !!a && (a.source || 'xtream') === source && String(a.id) === String(id);
/** The title a play item belongs to: the movie, or the episode's series. */
const playedTitle = (item) => (item.type === 'episode' && item.series
    ? { type: 'series', source: item.series.source || item.source || 'xtream', id: item.series.id }
    : { type: 'movie', source: item.source || 'xtream', id: item.id });

/**
 * Which page the app shows, from the saved state: Settings when there's nothing to watch yet,
 * and the tab picked otherwise (Live TV when that tab isn't available).
 * 'settings' | 'live' | 'sports' | 'radio' | 'movie' | 'series'
 */
export const appView = (s, v) => {
    const hasChannels = s.channels.length > 0;
    // Media servers, or Stremio addons with streams: movies and series without a TV playlist
    const hasServers = serversOn(v.mediaServers).length > 0 || v.stremioAddons.some((a) => a.resources?.some((r) => r.name === 'stream'));
    const vodAvailable = v.vodEnabled && (!!s.xtreamCredentials || hasServers);
    const hasRadio = v.radioEnabled && selectRadioStations(s).length > 0;
    if (s.forceShowPlaylistManager || (!hasChannels && !hasRadio && !(hasServers && vodAvailable))) return 'settings';
    // With only a media server or addons (no TV playlist) there's no Live TV or Sports to show: open Movies instead
    const section = !hasChannels && hasServers && !isVod(v.section) ? 'movie' : v.section;
    if (vodAvailable && isVod(section)) return section;
    if (hasChannels && v.sportsEnabled && section === 'sports') return 'sports';
    if (hasRadio && section === 'radio') return 'radio';
    return 'live';
};

/** The page shown (see appView), kept up to date. */
export const useAppView = () => {
    const v = useVodStore(useShallow((s) => ({
        section: s.section, mediaServers: s.mediaServers, stremioAddons: s.stremioAddons,
        vodEnabled: s.vodEnabled, sportsEnabled: s.sportsEnabled, radioEnabled: s.radioEnabled,
    })));
    return useStore((s) => appView(s, v));
};

const viewNow = () => appView(useStore.getState(), useVodStore.getState());

/** A title page for history: without the copy's details read before switching to it (see VodDetail). */
const savedDetail = (detail) => {
    if (!detail?.prefetched) return detail;
    const { prefetched, ...rest } = detail;
    return rest;
};

/** The address (and history state) for the page shown now. */
const routeFor = (view) => {
    const s = useStore.getState();
    const v = useVodStore.getState();
    if (view === 'settings' || view === 'sports' || view === 'radio') return { url: `/${view}`, state: null };
    if (view === 'live') {
        const channel = s.selectedChannel;
        const query = s.currentGroup && s.currentGroup !== 'All' ? `?group=${enc(s.currentGroup)}` : '';
        return { url: `/live${channel ? `/${enc(channelKey(channel))}` : ''}${query}`, state: channel ? { channel, playlist: s.activePlaylistId } : null };
    }
    if (v.playing && !v.vodMinimized) {
        const title = playedTitle(v.playing);
        return { url: `/${SEGMENT[title.type]}/${enc(title.source)}/${enc(title.id)}/watch`, state: { playing: v.playing, detail: savedDetail(v.detail), playlist: s.activePlaylistId } };
    }
    if (v.detail) {
        const type = isVod(v.detail.type) ? v.detail.type : view;
        return { url: `/${SEGMENT[type]}/${enc(v.detail.source || 'xtream')}/${enc(v.detail.id)}`, state: { detail: savedDetail(v.detail), playlist: s.activePlaylistId } };
    }
    const base = `/${SEGMENT[view]}`;
    const search = v.search.trim();
    if (search) return { url: `${base}/search?q=${enc(search)}`, state: null };
    const category = v.category[view];
    if (category === MY_LIST) return { url: `${base}/my-list`, state: null };
    if (typeof category === 'string' && category.startsWith(DISCOVER)) return { url: `${base}/lists/${enc(category.slice(DISCOVER.length))}`, state: null };
    return { url: base, state: null };
};

/** What an address asks for, or null for one that names no page ("/" or unknown). */
export const parseRoute = (url) => {
    const parsed = new URL(url, 'http://app');
    const [first, ...rest] = parsed.pathname.split('/').filter(Boolean).map(dec);
    const query = parsed.searchParams;
    switch (first) {
        case 'settings':
        case 'sports':
        case 'radio':
            return { view: first };
        case 'live':
            return { view: 'live', channel: rest[0] ?? null, group: query.get('group') };
        case 'movies':
        case 'series': {
            const type = first === 'movies' ? 'movie' : 'series';
            if (rest[0] === 'my-list') return { view: type, category: MY_LIST };
            if (rest[0] === 'lists' && rest[1]) return { view: type, category: DISCOVER + rest[1] };
            if (rest[0] === 'search' && query.get('q')?.trim()) return { view: type, search: query.get('q') };
            if (rest.length >= 2) return { view: type, detail: { source: rest[0], id: rest[1] }, watch: rest[2] === 'watch' };
            return { view: type, category: null };
        }
        default:
            return null;
    }
};

/**
 * A page of the playlist in use before you switched (Back goes there): its channel and title ids
 * mean something else on this one, so show the guide, or the Movies or Series home, instead.
 */
const withoutOtherPlaylist = (route, state) => {
    if (!state?.playlist || state.playlist === useStore.getState().activePlaylistId) return route;
    if (route.view === 'live') return { ...route, channel: null };
    return route.detail?.source === 'xtream' ? { view: route.view, category: null } : route;
};

/** Shows the page an address asks for. state: the history entry's (see routeFor), if any. */
const applyRoute = (asked, state) => {
    if (!asked) return;
    const route = withoutOtherPlaylist(asked, state);
    const store = useStore.getState();
    const vod = useVodStore.getState();

    if (route.view === 'settings') {
        store.setForceShowPlaylistManager(true);
        return;
    }
    if (!isVod(route.view)) {
        vod.setSection(route.view); // whatever's playing keeps playing, in the bar
        if (route.view !== 'live') return;
        if (route.group && route.group !== store.currentGroup && store.groups.includes(route.group)) store.setCurrentGroup(route.group);
        if (!route.channel) {
            if (store.selectedChannel) store.setSelectedChannel(null);
            return;
        }
        if (store.selectedChannel && channelKey(store.selectedChannel) === route.channel) return;
        // The one this entry was playing (a catch-up replay included), else the channel of that name
        const channel = state?.channel && channelKey(state.channel) === route.channel
            ? state.channel
            : store.channels.find((c) => channelKey(c) === route.channel);
        if (channel) store.setSelectedChannel(channel);
        return;
    }

    store.setForceShowPlaylistManager(false);
    const type = route.view;
    if (!route.detail) {
        // A list or search; whatever's playing goes to the bar
        useVodStore.setState({
            section: type,
            detail: null,
            vodMinimized: true,
            search: route.search || '',
            searchInput: route.search || '',
            ...('category' in route ? { category: { ...vod.category, [type]: route.category } } : {}),
        });
        return;
    }

    const { source, id } = route.detail;
    const detail = [vod.detail, state?.detail].find((d) => sameTitle(d, source, id))
        || { type, id, source, name: '', poster: null, ext: null, versions: null, tmdb: null, imdb: null };

    if (route.watch) {
        const matches = (item) => {
            if (!item) return false;
            const title = playedTitle(item);
            return title.type === type && title.source === source && String(title.id) === String(id);
        };
        if (matches(vod.playing)) {
            useVodStore.setState({ section: type, detail, vodMinimized: false });
            return;
        }
        if (matches(state?.playing)) {
            // Pick up where it was when the page was reloaded
            const saved = vod.progress[state.playing.key];
            const resume = saved?.dur && saved.pos > 0 && saved.pos / saved.dur < WATCHED_AT ? saved.pos : state.playing.startAt;
            useVodStore.setState({ section: type, detail });
            vod.playVod({ ...state.playing, startAt: resume });
            return;
        }
        // Nothing to play from the address alone: open the title's page instead
    }
    useVodStore.setState({ section: type, detail, vodMinimized: true });
};

/** Shows the page the address asks for, on first load. Call once saved state has loaded. */
export const restoreRoute = () => {
    applyRoute(parseRoute(currentUrl()), window.history.state);
    const { url, state } = routeFor(viewNow());
    write(url, state, true); // "/" or an unknown address becomes the page shown
};

/** Keeps the address in step with the page shown, and follows Back and Forward. */
export const useUrlSync = (ready, view) => {
    const { channel, group } = useStore(useShallow((s) => ({ channel: s.selectedChannel, group: s.currentGroup })));
    const { detail, playing, minimized, search, category } = useVodStore(useShallow((s) => ({
        detail: s.detail, playing: s.playing, minimized: s.vodMinimized, search: s.search, category: s.category,
    })));

    useEffect(() => {
        if (!ready) return;
        const { url, state } = routeFor(view);
        const here = currentUrl();
        // A new page gets a history entry. The same page with another search or category doesn't,
        // nor does changing channel (flicking through channels would fill Back with them).
        const samePage = pathOf(url) === pathOf(here) || (pathOf(url).startsWith('/live/') && pathOf(here).startsWith('/live/'));
        write(url, state, url === here || samePage);
    }, [ready, view, channel, group, detail, playing, minimized, search, category]);

    useEffect(() => {
        if (!ready) return undefined;
        const onPop = (e) => {
            const route = parseRoute(currentUrl());
            const go = () => {
                applyRoute(route, window.history.state);
                // A page that can't be shown (a channel no longer in the playlist): the address of the one that is
                const { url, state } = routeFor(viewNow());
                if (url !== currentUrl()) write(url, state, true);
            };
            // Back from a title's page to a list: its poster goes back into the row (unless the
            // browser has animated the swipe itself)
            const v = useVodStore.getState();
            const leavesTitle = v.detail && (!v.playing || v.vodMinimized) && isVod(viewNow()) && route && isVod(route.view) && !route.detail;
            if (leavesTitle && !e.hasUAVisualTransition) closeToPoster(go);
            else go();
        };
        // The desktop app's #addresses: hashchange covers one typed or followed there
        window.addEventListener('popstate', onPop);
        if (HASH) window.addEventListener('hashchange', onPop);
        return () => {
            window.removeEventListener('popstate', onPop);
            if (HASH) window.removeEventListener('hashchange', onPop);
        };
    }, [ready]);
};
