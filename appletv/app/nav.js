/** What's open: the tab, and the pages on top of it, the last one showing. */
import { create } from 'zustand';

let nextKey = 1;

export const useNav = create((set) => ({
    tab: 'live',
    pages: [], // { key, name, props }
    setTab: (tab) => set({ tab }),
    open: (name, props = {}) => set((s) => ({ pages: [...s.pages, { key: nextKey++, name, props }] })),
    /** Opens in place of the page on top (the next episode, another copy of a title). */
    replace: (name, props = {}) => set((s) => ({ pages: [...s.pages.slice(0, -1), { key: nextKey++, name, props }] })),
    close: () => set((s) => ({ pages: s.pages.slice(0, -1) })),
    closeAll: () => set({ pages: [] }),
}));

export const nav = {
    open: (...args) => useNav.getState().open(...args),
    replace: (...args) => useNav.getState().replace(...args),
    close: () => useNav.getState().close(),
    closeAll: () => useNav.getState().closeAll(),
    /** A list of choices over the page: [{ title, detail?, selected?, danger?, icon?, onPress }]. */
    menu: (title, options, text) => useNav.getState().open('menu', { title, options, text }),
    /** A small list by what opened it, "at" a place on the screen: { left, width, and top or bottom }. */
    dropdown: (at, options) => useNav.getState().open('dropdown', { at, options }),
    /** Asks before doing something that can't be undone. */
    confirm: (title, action, text, run) => nav.menu(title, [{ title: 'Cancel' }, { title: action, danger: true, icon: 'trash', onPress: run }], text),
};
