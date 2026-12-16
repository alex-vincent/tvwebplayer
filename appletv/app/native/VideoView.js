import { requireNativeView } from 'expo';

/**
 * source: { uri, engine: 'av' | 'vlc', startAt, live, headers, attempt }; paused; onState, onTime, onTracks.
 * On the ref: seek(seconds), selectAudio(id), selectSubtitle(id | null), addSubtitle(uri).
 */
export default requireNativeView('PlexifyTV');
