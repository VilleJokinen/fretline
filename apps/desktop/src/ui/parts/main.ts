import { mount } from 'svelte';
import '../../app.css';
import '../../forced-colors.css';
import { applyThemeCss } from '../../theme/theme.ts';
import Parts from './Parts.svelte';

const theme = new URLSearchParams(location.search).get('theme') === 'light' ? 'light' : 'dark';
applyThemeCss(theme);
mount(Parts, { target: document.getElementById('parts')!, props: { start: theme } });
