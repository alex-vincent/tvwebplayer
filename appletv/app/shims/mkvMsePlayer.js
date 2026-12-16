// The browser's MKV engine: not needed here. Its header reader is only used for a file's details, which
// then come from the provider instead.
export const readMkvHeader = async () => { throw new Error('Not read on Apple TV'); };
