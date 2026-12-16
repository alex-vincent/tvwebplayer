// The relay is only for browsers, which refuse http:// video on an https:// page.
export const relay = null;
export const reachableLink = async (url) => ({ url });
