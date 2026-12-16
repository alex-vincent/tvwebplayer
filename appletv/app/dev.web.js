// Handles for trying things from the browser's console while developing.
import { nav, useNav } from './nav';
import { connect } from './data/connect';
import { useStore } from '../../src/store/useStore';
import { useVodStore } from '../../src/store/useVodStore';

window.tv = { nav, useNav, connect, useStore, useVodStore };
