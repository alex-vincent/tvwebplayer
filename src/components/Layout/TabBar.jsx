import React from 'react';
import { useSections, goToSection } from './sections';

/**
 * The sections along the bottom of the screen on phones, with their names, in thumb's reach
 * (wider screens have them in the top bar). Sits under whatever's playing.
 */
const TabBar = () => {
    const { sections, active } = useSections();
    // Just the room an iPhone's home bar needs, under whatever's playing
    if (sections.length < 2) return <div className="sm:hidden flex-shrink-0 bg-tv-surface h-[env(safe-area-inset-bottom)]" aria-hidden="true" />;
    return (
        <nav
            aria-label="Section"
            className="sm:hidden flex-shrink-0 z-30 flex bg-tv-surface border-t border-tv-border pb-[env(safe-area-inset-bottom)]"
        >
            {sections.map(({ id, label, icon: Icon }) => {
                const on = active === id;
                return (
                    <button
                        key={id}
                        onClick={() => goToSection(id)}
                        aria-current={on ? 'page' : undefined}
                        className={`flex-1 min-w-0 h-[52px] flex flex-col items-center justify-center gap-[3px] text-[11px] font-medium transition-colors ${on ? 'text-tv-text' : 'text-tv-subtle'}`}
                    >
                        <span className={`px-3.5 py-0.5 rounded-full transition-colors duration-200 ${on ? 'bg-tv-text/15' : ''}`}>
                            <Icon size={20} aria-hidden="true" />
                        </span>
                        <span className="truncate max-w-full px-0.5 leading-none">{label}</span>
                    </button>
                );
            })}
        </nav>
    );
};

export default TabBar;
