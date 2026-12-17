/** What the player is given (see playVod in useVodStore.js), built as the website's VodDetail.jsx does, so watch history reads the same. */
import { vodKey } from '../../../src/utils/xtreamVod';
import { progressFraction, WATCHED_AT } from '../../../src/store/useVodStore';
import { displayName, versionLabel } from '../../../src/utils/vodTitles';
import { episodeFile } from '../../../src/utils/vodFiles';
import { getSource } from '../../../src/utils/vodSources';

export const copiesOf = (title) => (title.versions?.length > 1
    ? title.versions.map((v) => ({ source: v.source || 'xtream', id: v.id, ext: v.ext || null, label: versionLabel(v, null, '') }))
    : null);

export const movieItem = (title, info, file, startAt = 0) => ({
    key: vodKey('movie', title.id),
    type: 'movie',
    id: title.id,
    source: title.source || 'xtream',
    imdb: info?.imdb || title.imdb || null,
    tmdb: info?.tmdb || title.tmdb || null,
    ext: file?.ext || info?.ext || title.ext || null,
    fileId: file?.fileId || null,
    copies: copiesOf(title),
    title: displayName(info?.name || title.name),
    subtitle: info?.year ? String(info.year) : '',
    poster: info?.poster || title.poster,
    backdrop: info?.backdrop || '',
    durationSecs: info?.durationSecs || null,
    startAt,
});

/** An episode's own name, from one like "Beast Games - S01E02 - 500 People"; "Episode 2" when it has none. */
export const episodeTitle = (ep) => {
    const own = String(ep.title || '').replace(/^.*\bS\d{1,4}\s*E\d{1,4}\b[\s\-–:.]*/i, '').trim();
    return own || `Episode ${ep.episode}`;
};

export const episodeItem = (series, ep, startAt = 0, quality = null, chosen = null) => {
    const file = chosen || episodeFile(ep, quality);
    return {
        key: vodKey('episode', ep.id),
        type: 'episode',
        id: ep.id,
        ext: file?.ext || ep.ext,
        fileId: file?.fileId || null,
        quality: chosen?.resolution || quality || file?.resolution || null,
        title: episodeTitle(ep),
        subtitle: `S${ep.season}:E${ep.episode}`,
        poster: series.poster,
        backdrop: ep.image || series.backdrop || '',
        durationSecs: ep.durationSecs,
        source: series.source,
        series: {
            id: series.id, name: series.name, poster: series.poster, source: series.source, copies: series.copies || null,
            imdb: series.imdb || null, tmdb: series.tmdb || null,
        },
        season: ep.season,
        episode: ep.episode,
        startAt,
    };
};

/** A series as its episodes' play items name it. */
export const seriesOf = (title, info) => ({
    id: title.id, source: title.source || 'xtream', name: displayName(info?.name || title.name), poster: info?.poster || title.poster, backdrop: info?.backdrop,
    copies: copiesOf(title), imdb: info?.imdb || title.imdb || null, tmdb: info?.tmdb || title.tmdb || null,
});

/** Where to pick a series up: the last episode touched, or the one after it if it was finished. */
export const upNextIn = (seriesId, episodes, progress) => {
    let latest = null;
    for (const e of Object.values(progress)) {
        if (e.series && String(e.series.id) === String(seriesId) && (!latest || e.updated > latest.updated)) latest = e;
    }
    const at = latest ? episodes.findIndex((ep) => String(ep.id) === String(latest.id)) : -1;
    if (at < 0) return { ep: episodes[0], startAt: 0 };
    if (progressFraction(latest) >= WATCHED_AT) return { ep: episodes[at + 1] || episodes[0], startAt: 0 };
    return { ep: episodes[at], startAt: latest.pos > 30 ? latest.pos : 0 };
};

/** The episode `step` places from a play item (or watch history entry) in its series, or null when there's none. */
export const episodeBeside = async (item, step) => {
    if (!item.series) return null;
    const sourceId = item.series.source || item.source || 'xtream';
    const source = getSource(sourceId);
    if (!source) return null;
    const info = await source.seriesInfo(item.series.id);
    const episodes = info.seasons.flatMap((s) => s.episodes);
    let index = episodes.findIndex((ep) => String(ep.id) === String(item.id));
    if (index < 0) {
        // Its id changed: the last one at or before its number
        episodes.forEach((ep, i) => { if (ep.season < item.season || (ep.season === item.season && ep.episode <= item.episode)) index = i; });
    }
    const beside = index < 0 && step < 0 ? null : episodes[index + step];
    if (!beside) return null;
    return episodeItem({
        ...item.series, source: sourceId, name: item.series.name || info.name, poster: item.series.poster || info.poster, backdrop: info.backdrop,
    }, beside, 0, item.quality);
};
export const nextEpisode = (item) => episodeBeside(item, 1);
