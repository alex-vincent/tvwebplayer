/**
 * Android TV looks for where the focus goes next among everything laid out, pages underneath included. There a
 * guide (one with autoFocus or destinations) stands in for all it holds, even when none of that can have the focus:
 * going up from a page opened over another, it can land on the page below's guide, which then can't hand the focus
 * on, and the focus goes nowhere. So a guide on a page that isn't on top is taken out of the search, all it holds too.
 */
import React, { useRef } from 'react';
import { TVFocusGuideView } from 'react-native';
import { useLayer } from './layers';

export default function FocusGuide({ focusable, ...props }) {
    const { active } = useLayer();
    // Once given, `focusable` has to stay: Android takes a guide without it for one that can't be focused
    const given = useRef(false);
    const guide = !!props.autoFocus || !!props.destinations?.length;
    if ((guide && !active) || focusable !== undefined) given.current = true;
    return <TVFocusGuideView {...props} {...(given.current && { focusable: active && focusable !== false })} />;
}
