import React, { useId } from 'react';
import { AlertTriangle, Loader2, Plus } from 'lucide-react';

/* Form pieces shared by the sections of Settings */

export const Field = ({ label, hint, icon: Icon, mono, compact, ...inputProps }) => {
    const id = useId();
    // Address fields are plain text, so the browser doesn't reject "provider.com" for lacking
    // https://; the forms add it themselves (withScheme)
    if (inputProps.type === 'url') {
        inputProps = { autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false, ...inputProps, type: 'text' };
    }
    return (
        <div className={compact ? 'min-w-0 space-y-1' : 'space-y-1.5'}>
            <label htmlFor={id} className={`${compact ? 'text-xs' : 'text-sm'} font-medium text-tv-muted`}>{label}</label>
            <div className="relative">
                {Icon && <Icon className={`absolute ${compact ? 'left-3' : 'left-3.5'} top-1/2 -translate-y-1/2 text-tv-subtle pointer-events-none`} size={compact ? 16 : 18} aria-hidden="true" />}
                <input
                    id={id}
                    className={`w-full bg-tv-field border border-tv-border rounded-lg ${compact ? `py-2 text-sm ${Icon ? 'pl-9' : 'pl-3'} pr-3` : `py-3 ${Icon ? 'pl-11' : 'pl-4'} pr-4`} text-tv-text placeholder:text-tv-subtle focus:ring-2 focus:ring-tv-accent focus:border-transparent focus:ring-offset-0 outline-none transition ${mono ? 'font-mono' : ''}`}
                    {...inputProps}
                />
            </div>
            {hint && <p className="text-xs text-tv-subtle">{hint}</p>}
        </div>
    );
};

export const ErrorBox = ({ children }) => (
    <div role="alert" className="flex gap-2 p-3.5 bg-red-500/10 border border-red-500/40 rounded-lg text-tv-danger text-sm">
        <AlertTriangle size={18} className="flex-shrink-0 mt-px" aria-hidden="true" />
        <span>{children}</span>
    </div>
);

export const PrimaryButton = ({ loading, loadingText, icon: Icon = Plus, compact, children, ...props }) => (
    <button
        type="submit"
        disabled={loading}
        className={`${compact ? 'w-full sm:w-auto px-5 py-2.5 text-sm' : 'w-full py-3.5'} bg-tv-accent hover:brightness-110 disabled:opacity-60 disabled:cursor-wait text-tv-on-accent font-semibold rounded-lg flex items-center justify-center gap-2 transition active:scale-[0.99]`}
        {...props}
    >
        {loading ? <Loader2 className="animate-spin" size={compact ? 16 : 20} aria-hidden="true" /> : <Icon size={compact ? 16 : 20} aria-hidden="true" />}
        {loading ? loadingText : children}
    </button>
);
