/**
 * How the website's src/utils/sports.js paces looking for games on the channels (see metro.config.js). It works in
 * slices of a few milliseconds, and on a page that can be seen it waits for the screen to be drawn between them. Here
 * that waits far longer than it works, and drawing doesn't need it: so it goes on as if out of sight, after letting
 * the remote in.
 */
export const pageHidden = () => true;
