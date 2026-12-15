import React, { useEffect, useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useVodStore, useFromSourcesOn } from '../../store/useVodStore';
import { sortItems } from '../../utils/xtreamVod';
import { useVodSources, useAddonItem, searchAll } from '../../utils/vodSources';
import { mergeVersions } from '../../utils/vodTitles';
import { findRow, rowEntries } from '../../utils/discovery';
import { useLibraryIndex, matchEntries } from '../../utils/libraryIndex';
import PosterGrid from './PosterGrid';
import VodHome, { discoverCard } from './VodHome';
import { MY_LIST, DISCOVER, isDiscover, LABELS, Header, Message, RetryButton } from './vodShared';
import { Loader2, Bookmark, SearchX } from 'lucide-react';

// The sidebar reaches these through here
export { MY_LIST, DISCOVER };

/** Search results across every source, or nothing while there's no search. */
const useSearch = (sources, type, query) => {
    const [state, setState] = useState({ items: [], loading: false, error: null });
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        if (!query || !sources.length) {
            setState({ items: [], loading: false, error: null });
            return undefined;
        }
        let cancelled = false;
        setState((s) => ({ items: s.items, loading: true, error: null }));
        searchAll(sources, type, query).then(({ items, errors }) => {
            if (!items.length && errors.length) throw new Error(errors.join('; '));
            return items;
        }).then(
            (items) => { if (!cancelled) setState({ items, loading: false, error: null }); },
            (err) => { if (!cancelled) setState({ items: [], loading: false, error: err.message || 'Network error' }); },
        );
        return () => { cancelled = true; };
    }, [sources, type, query, attempt]);

    return { ...state, retry: () => setAttempt((n) => n + 1) };
};

/** A discovery row in full (its "See all"): the list's titles that the library has, in list order. */
const DiscoverGrid = ({ type, rowId, onOpen }) => {
    const settings = useVodStore((s) => s.discover);
    const sources = useVodSources();
    const addonItem = useAddonItem(); // titles you haven't got, from Stremio addons
    const row = useMemo(() => findRow(type, settings, rowId), [type, settings, rowId]);
    const { index, loading: indexLoading } = useLibraryIndex(sources, type);
    const [state, setState] = useState({ entries: null, error: null });
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        if (!row) return undefined;
        let cancelled = false;
        setState({ entries: null, error: null });
        rowEntries(row, type, settings, 15).then(
            (entries) => !cancelled && setState({ entries, error: null }),
            (err) => !cancelled && setState({ entries: [], error: err.message || 'Network error' }),
        );
        return () => { cancelled = true; };
    }, [row, type, settings, attempt]);

    const items = useMemo(
        () => (state.entries && index ? matchEntries(index, state.entries, addonItem).filter((m) => m.item).map(discoverCard) : []),
        [state.entries, index, addonItem],
    );
    const loading = !state.entries || (indexLoading && !items.length);

    const header = (
        <>
            <Header type={type} title={row?.title || LABELS[type].plural} subtitle={loading ? 'Loading…' : `${items.length.toLocaleString()} ${items.length === 1 ? 'title' : 'titles'}${addonItem ? '' : ' in your library'}`} />
            {!row && <Message>This row is no longer available.</Message>}
            {state.error && <Message action={<RetryButton onClick={() => setAttempt((n) => n + 1)} />}>Couldn&apos;t load this list: {state.error}</Message>}
            {row && loading && !state.error && <Message icon={Loader2}>Loading titles…</Message>}
            {row && !loading && !state.error && !items.length && <Message icon={SearchX}>None of this list is in your library.</Message>}
        </>
    );
    return <PosterGrid items={items} onOpen={onOpen} header={header} resetKey={`${type}|${DISCOVER}${rowId}`} />;
};

/**
 * Movies or series section: home, a list in full, My list, or search results. Browsing is by
 * the TMDB and MDBList lists; the provider's and media servers' own categories aren't shown.
 */
const VodBrowser = ({ type }) => {
    const sources = useVodSources();
    const { categoryId, search, sort, openDetail, myList } = useVodStore(useShallow((s) => ({
        categoryId: s.category[type], search: s.search.trim(), sort: s.sort, openDetail: s.openDetail, myList: s.myList,
    })));
    const isOn = useFromSourcesOn();
    const searching = search.length > 0;
    const { items, loading, error, retry } = useSearch(sources, type, searching ? search : '');

    const shown = useMemo(() => {
        // Copies of one title (HD, 4K, a media server's) show as one poster with versions.
        // Search results keep the search's own order; only My list can be sorted.
        if (searching) return mergeVersions(items);
        return sortItems(myList.filter((x) => x.type === type && isOn(x)), sort);
    }, [items, myList, searching, sort, type, isOn]);

    if (!searching && isDiscover(categoryId)) return <DiscoverGrid type={type} rowId={categoryId.slice(DISCOVER.length)} onOpen={openDetail} />;
    // Anything else (a provider category saved before they were taken out) is the home page
    if (!searching && categoryId !== MY_LIST) return <VodHome type={type} onOpen={openDetail} />;

    const title = searching ? `Results for “${search}”` : 'My list';
    const subtitle = loading
        ? `Searching ${LABELS[type].plural.toLowerCase()}…`
        : `${shown.length.toLocaleString()} ${shown.length === 1 ? 'title' : 'titles'}`;

    const header = (
        <>
            <Header type={type} title={title} subtitle={subtitle} showSort={!searching} />
            {error && <Message action={<RetryButton onClick={retry} />}>Couldn&apos;t load {LABELS[type].plural.toLowerCase()}: {error}</Message>}
            {loading && shown.length === 0 && (
                <Message icon={Loader2}>Loading the full catalog the first time you search. This can take a few seconds for large providers.</Message>
            )}
            {!loading && !error && shown.length === 0 && (
                <Message icon={searching ? SearchX : Bookmark}>
                    {searching ? 'Nothing matches your search.' : `Nothing saved yet. Use “My list” on a ${LABELS[type].one} to add it here.`}
                </Message>
            )}
        </>
    );

    return <PosterGrid items={shown} onOpen={openDetail} header={header} resetKey={`${type}|${categoryId}|${search}|${searching ? '' : sort}`} />;
};

export default VodBrowser;
