import { getContext, setContext } from 'svelte';
import { placeOf, type SettingsPart, type SettingsSection } from './sections.ts';

/** What Settings shows. One for the page and the window, so either opens where the other was left (for this run of the app). */
class SettingsView {
  section = $state<SettingsSection>('look');
  /** Something that takes the section's place for a while, as a second window would: a list, a form, a question. */
  part = $state<SettingsPart | null>(null);

  /** What was typed about a problem or as feedback. It isn't lost when Settings closes. */
  report = $state({ happened: '', text: '' });
  feedback = $state({ doing: '', like: '', reply: '' });

  go(link: string): void {
    const to = placeOf(link);
    this.section = to.section;
    this.part = to.part;
  }
  back(): void {
    this.part = null;
  }
}
export const view = new SettingsView();

const LEVEL = Symbol('level');
/** How deep the section's own heading is: the page has a heading above it that the window doesn't. */
export const setLevel = (level: 2 | 3) => setContext(LEVEL, level);
export const getLevel = (): 2 | 3 => getContext(LEVEL) ?? 3;
