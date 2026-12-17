/** How many rows of channels the guide shows at a time, as chosen in its corner. What's over it has the room left. */
import { create } from 'zustand';
import { GUIDE_EDGE, TABS_H } from './theme';

export const ROW_CHOICES = [2, 3, 4, 5, 6, 7, 8];
const USUAL = 6;
const KEY = 'guide-rows';

export const GUIDE_HEAD = 72; // the line of times over the rows
const GAP = 16; // between the picture and the guide
const ROOM = 1080 - TABS_H - GAP - GUIDE_HEAD;

/** { rowH, top (the guide's, from under the tabs), preview (where the channel being watched plays) } */
const sizeFor = (rows) => {
    const rowH = { 7: 84, 8: 78 }[rows] || 90; // a little lower when there are many, to leave a picture worth having
    const height = ROOM - rows * rowH;
    return { rows, rowH, top: height + GAP, preview: { top: TABS_H, left: GUIDE_EDGE, width: Math.round((height * 16) / 9), height } };
};

const saved = Number(localStorage.getItem(KEY));
export const useGuideSize = create(() => sizeFor(ROW_CHOICES.includes(saved) ? saved : USUAL));
export const setGuideRows = (rows) => {
    localStorage.setItem(KEY, String(rows));
    useGuideSize.setState(sizeFor(rows));
};
