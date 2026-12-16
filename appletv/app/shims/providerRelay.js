// The relay is only for browsers: here every provider is asked directly.
export const needsRelay = () => false;
export const canUseServer = () => true;
export const canLoad = () => true;
export const loadableUrl = async (link) => link;
export const fetchProvider = (link) => fetch(link);
