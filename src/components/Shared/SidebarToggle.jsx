import React from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Menu } from 'lucide-react';
import { useStore } from '../../store/useStore';

/**
 * "Show sidebar" button placed in each screen's own header (top-left), so the way back
 * to the sidebar is always where you closed it. Renders nothing while the sidebar is open.
 * @param {'surface'|'overlay'} variant surface: themed header; overlay: white-on-video (player)
 */
const SidebarToggle = ({ variant = 'surface', className = '' }) => {
    const { isSidebarOpen, toggleSidebar } = useStore(useShallow((s) => ({
        isSidebarOpen: s.isSidebarOpen,
        toggleSidebar: s.toggleSidebar,
    })));
    if (isSidebarOpen) return null;

    const styles = variant === 'overlay'
        ? 'text-white/80 hover:text-white hover:bg-white/10'
        : 'text-tv-muted hover:text-tv-text hover:bg-tv-hover';

    return (
        <button
            onClick={(e) => { e.stopPropagation(); toggleSidebar(); }}
            aria-label="Show sidebar"
            title="Show sidebar ( [ )"
            className={`w-10 h-10 flex items-center justify-center rounded-lg transition flex-shrink-0 ${styles} ${className}`}
        >
            <Menu size={20} />
        </button>
    );
};

export default SidebarToggle;
