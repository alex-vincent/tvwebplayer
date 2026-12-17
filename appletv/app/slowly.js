/** Long work a little at a time, so the screen keeps up with the remote meanwhile. */
const SLICE_MS = 12; // work this long, then let the screen catch up

/** A function to call now and then during the work: it's a promise to wait for when it's time to pause, else null. */
export const breather = () => {
    let started = Date.now();
    return () => {
        if (Date.now() - started <= SLICE_MS) return null;
        return new Promise((resolve) => { setTimeout(() => { started = Date.now(); resolve(); }, 0); });
    };
};
