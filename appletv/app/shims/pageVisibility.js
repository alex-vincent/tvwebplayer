/** The website's src/utils/pageVisibility.js for Apple TV: out of sight when the app isn't the one on screen. */
import { AppState } from 'react-native';

export const pageHidden = () => AppState.currentState === 'background';
export const onPageVisibility = (listener) => {
    const sub = AppState.addEventListener('change', listener);
    return () => sub.remove();
};
