import React, { useCallback, useEffect, useState } from 'react';
import { fetchXtreamAccount } from '../../utils/xtreamClient';
import { StatusBadge, CheckAgainButton } from './formParts';

const formatDate = (ms) => new Date(ms).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });

const relativeDays = (ms) => {
    const days = Math.round((ms - Date.now()) / 86400000);
    if (days === 0) return 'today';
    if (days > 0) return days === 1 ? 'in 1 day' : `in ${days.toLocaleString()} days`;
    return days === -1 ? '1 day ago' : `${(-days).toLocaleString()} days ago`;
};

/** The Xtream account's status, expiry and connections (credentials null: nothing to load). */
export const useXtreamAccount = (credentials) => {
    const [state, setState] = useState({ account: null, loading: false, error: null, checkedAt: null });
    const { url, user, pass } = credentials || {};

    const load = useCallback(async () => {
        if (!url) return;
        setState((s) => ({ ...s, loading: true, error: null }));
        try {
            const account = await fetchXtreamAccount(url, user, pass);
            setState({ account, loading: false, error: null, checkedAt: Date.now() });
        } catch (err) {
            setState((s) => ({ ...s, loading: false, error: err.message || 'Network error' }));
        }
    }, [url, user, pass]);

    useEffect(() => {
        if (url) load();
        else setState({ account: null, loading: false, error: null, checkedAt: null });
    }, [url, load]);

    return { ...state, reload: load };
};

const accountTone = (account) => (/^active$/i.test(account.status) ? 'good' : /expired/i.test(account.status) ? 'bad' : 'warn');

/** "Active", "Expired"…, with a refresh button that checks the account again. */
export const AccountBadge = ({ state }) => {
    const { account, loading, checkedAt, reload } = state;
    return (
        <span className="inline-flex items-center gap-1">
            {account && (
                <StatusBadge tone={accountTone(account)}>{account.status}{account.isTrial ? ' · Trial' : ''}</StatusBadge>
            )}
            <CheckAgainButton label="Check account again" what="Account" checkedAt={checkedAt} loading={loading} onClick={reload} />
        </span>
    );
};

/** Expiry, connections and member since, for the playlist card's second line. */
export const accountFacts = (account) => {
    if (!account) return [];
    const expired = account.expiresAt && account.expiresAt < Date.now();
    const expiringSoon = account.expiresAt && !expired && account.expiresAt - Date.now() < 7 * 86400000;
    const full = account.maxConnections && account.activeConnections >= account.maxConnections;
    return [
        <span key="expiry" className={expired ? 'text-tv-danger' : expiringSoon ? 'text-amber-500' : ''}>
            {account.expiresAt
                ? `${expired ? 'Expired' : 'Expires'} ${formatDate(account.expiresAt)} (${relativeDays(account.expiresAt)})`
                : 'Never expires'}
        </span>,
        <span key="connections" className={`tabular-nums ${full ? 'text-tv-danger' : ''}`} title="Each device or tab playing a stream uses one connection">
            {account.activeConnections}/{account.maxConnections || '?'} connections
        </span>,
        account.createdAt && <span key="since">Member since {formatDate(account.createdAt)}</span>,
    ].filter(Boolean);
};

/** Provider message or load errors, under the playlist card's first lines. */
export const AccountExtras = ({ state }) => {
    const { account, error, loading } = state;
    if (account) return account.message ? <p className="mt-1.5 text-xs text-tv-accent-fg">Provider: {account.message}</p> : null;
    if (!error && !loading) return null;
    return <p className={`mt-1.5 text-xs ${error ? 'text-tv-danger' : 'text-tv-subtle'}`}>{error ? `Couldn't load account details: ${error}` : 'Checking account…'}</p>;
};
