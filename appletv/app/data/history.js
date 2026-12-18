/** What a long press on a title offers to do with its watch history. */
import { useVodStore, isOfMovie, progressFraction, resumeGroup, WATCHED_AT } from '../../../src/store/useVodStore';
import { displayName } from '../../../src/utils/vodTitles';
import { episodeBeside, movieItem } from './playItems';
import { nav } from '../nav';

const keyOf = (x) => `${x.source || 'xtream'}|${x.id}`;
const isWatched = (entry) => progressFraction(entry) >= WATCHED_AT;

/** A title's watch history, the latest first: of every copy of it, and all of a series' episodes. */
const entriesOf = (title) => {
    const copies = new Set((title.versions?.length ? title.versions : [title]).map(keyOf));
    const ofMovie = isOfMovie(title);
    return Object.entries(useVodStore.getState().progress)
        .map(([key, e]) => ({ ...e, key }))
        .filter((e) => (title.type === 'series' ? e.series && copies.has(keyOf({ source: e.series.source || e.source, id: e.series.id })) : ofMovie(e)))
        .sort((a, b) => b.updated - a.updated);
};

/** Makes the episode before `at` the one that's next, from its start. Without `at`, the one last finished. */
const goBack = async (at, latest) => {
    try {
        const episode = at ? await episodeBeside(at, -1) : latest;
        if (!episode) throw new Error('There isn\'t an episode before this one.');
        const { startAt, finished, updated, ...info } = episode;
        const { progress, saveProgress } = useVodStore.getState();
        // The player never saves a place this early: it's how useResume knows it hasn't been started
        saveProgress(episode.key, { ...info, pos: 0, dur: progress[episode.key]?.dur || Math.floor(episode.durationSecs || 0) || 1 });
    } catch (err) {
        nav.menu('Couldn\'t go back an episode', [{ title: 'OK' }], err.message || 'Network error');
    }
};

/**
 * Choices for a title's menu (see nav.menu). `at`: the episode its card is on; left out, it's the latest one when that
 * hasn't been finished.
 */
export const historyOptions = (title, at) => {
    const { hiddenResume, hideResume, unhideResume, markWatched, markUnwatched } = useVodStore.getState();
    const entries = entriesOf(title);
    const latest = entries[0];
    const keys = entries.map((e) => e.key);
    const watched = { title: 'Mark as watched', icon: 'check' };
    if (title.type === 'movie') {
        if (entries.some(isWatched)) return [{ title: 'Mark as not watched', icon: 'back', onPress: () => markUnwatched(keys) }];
        watched.onPress = () => markWatched([latest || movieItem(title)]);
        if (!latest) return [watched];
    } else {
        if (!latest) return [];
        at ||= isWatched(latest) ? null : latest;
        watched.title = at && `Mark S${at.season}:E${at.episode} as watched`;
        watched.onPress = () => markWatched([at]);
    }
    const groups = [...new Set(entries.map(resumeGroup))];
    const hidden = hiddenResume[resumeGroup(latest)] >= latest.updated;
    const listed = isWatched(latest) || latest.pos > 30 || latest.pos === 0; // barely started, it isn't in there
    return [
        watched.title && watched,
        title.type === 'series' && !(at?.season === 1 && at.episode === 1) && { title: 'Go back to the previous episode', icon: 'previous', onPress: () => goBack(at, latest) },
        hidden
            ? { title: 'Show in Continue watching', icon: 'plus', onPress: () => groups.forEach(unhideResume) }
            : listed && { title: 'Hide from Continue watching', icon: 'hide', detail: 'Until you watch it again', onPress: () => groups.forEach(hideResume) },
        {
            title: 'Remove all its history', icon: 'trash', danger: true,
            onPress: () => nav.confirm(
                `Remove ${displayName(title.name)} from your history?`, 'Remove',
                title.type === 'series' ? 'Its watched episodes, and the place you got to, are forgotten.' : 'The place you got to is forgotten.',
                () => { markUnwatched(keys); groups.forEach(unhideResume); },
            ),
        },
    ].filter(Boolean);
};
