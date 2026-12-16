/** Whether the page is out of sight (another tab, a minimized window), and being told when that changes. */
export const pageHidden = () => document.hidden;
export const onPageVisibility = (listener) => {
    document.addEventListener('visibilitychange', listener);
    return () => document.removeEventListener('visibilitychange', listener);
};
