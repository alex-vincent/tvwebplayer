import React from 'react';
import { Play, Star, X } from 'lucide-react';
import AnchoredPanel from '../Shared/AnchoredPanel';
import { formatProgramTime } from '../../utils/xmltvParser';

const MINUTE = 60 * 1000;

/** "45 min", "2 h", "2 h 15 min" */
const lengthLabel = (ms) => {
    const minutes = Math.max(1, Math.round(ms / MINUTE));
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return [h && `${h} h`, m && `${m} min`].filter(Boolean).join(' ');
};

/**
 * A programme that's on later, from the guide: when it starts, what it's about, and a button to
 * watch its channel now. (Clicking what's on now just plays it.)
 */
const ProgrammeDetails = ({ channel, programme, anchor, now, isFavorite, onToggleFavorite, onWatch, onClose }) => {
    const sameDay = new Date(programme.startMs).toDateString() === new Date(now).toDateString();
    const day = sameDay ? '' : `${new Date(programme.startMs).toLocaleDateString([], { weekday: 'long' })}, `;
    return (
        <AnchoredPanel anchor={anchor} width={Math.min(320, window.innerWidth - 16)} place="below" ignore="[data-programme]" label={programme.title || 'Programme'} onClose={onClose}>
            <div className="p-4 overflow-y-auto thin-scrollbar">
                <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                        <p className="font-semibold leading-snug">{programme.title || 'Untitled'}</p>
                        <p className="mt-1 text-xs text-tv-muted tabular-nums">
                            {day}{formatProgramTime(programme.startMs)} – {formatProgramTime(programme.endMs)}
                            <span className="text-tv-subtle"> · {lengthLabel(programme.endMs - programme.startMs)}</span>
                        </p>
                        <p className="mt-0.5 text-xs text-tv-subtle truncate">
                            {programme.startMs > now ? `Starts in ${lengthLabel(programme.startMs - now)} · ` : ''}{channel.name}
                        </p>
                    </div>
                    <button onClick={onClose} aria-label="Close" className="p-1.5 -mt-1 -mr-1.5 rounded-md text-tv-muted hover:text-tv-text hover:bg-tv-hover transition-colors">
                        <X size={14} />
                    </button>
                </div>
                {programme.description && <p className="mt-3 text-[0.8125rem] leading-relaxed text-tv-muted">{programme.description}</p>}
                <div className="mt-4 flex items-center gap-2">
                    <button
                        data-autofocus
                        onClick={onWatch}
                        className="flex-1 inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-tv-accent text-tv-on-accent font-semibold hover:opacity-90 transition"
                    >
                        <Play size={14} fill="currentColor" aria-hidden="true" /> Watch channel
                    </button>
                    <button
                        onClick={onToggleFavorite}
                        aria-pressed={isFavorite}
                        aria-label={isFavorite ? `Remove ${channel.name} from favorites` : `Add ${channel.name} to favorites`}
                        title={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
                        className={`p-2 rounded-lg bg-tv-field hover:bg-tv-hover transition ${isFavorite ? 'text-amber-500' : 'text-tv-muted'}`}
                    >
                        <Star size={16} fill={isFavorite ? 'currentColor' : 'none'} />
                    </button>
                </div>
            </div>
        </AnchoredPanel>
    );
};

export default ProgrammeDetails;
