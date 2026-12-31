/**
 * The sections of Settings (docs/07#settings): their order, names and icons, what else finds them in the search, and where
 * the sections of before went. Loaded with Settings and with the search, not at the start.
 */
import type { IconComponent } from '../../ui/Icon.svelte';
import CloudArrowUp from '../../ui/icons/CloudArrowUp.svelte';
import Info from '../../ui/icons/Info.svelte';
import Keyboard from '../../ui/icons/Keyboard.svelte';
import Metronome from '../../ui/icons/Metronome.svelte';
import Microphone from '../../ui/icons/Microphone.svelte';
import PaintBrush from '../../ui/icons/PaintBrush.svelte';
import PlugsConnected from '../../ui/icons/PlugsConnected.svelte';
import SpeakerHigh from '../../ui/icons/SpeakerHigh.svelte';
import UserCircle from '../../ui/icons/UserCircle.svelte';
import UsersThree from '../../ui/icons/UsersThree.svelte';
import Wrench from '../../ui/icons/Wrench.svelte';

export type SettingsSection =
  'look' | 'sound' | 'practice' | 'recording' | 'shortcuts' | 'account' | 'bands' | 'backup' | 'claude' | 'about' | 'advanced';
/** What takes the place of a section's content for a while, with a way back. */
export type SettingsPart =
  | 'recording/input'
  | 'recording/timing'
  | 'recording/picture'
  | 'account/devices'
  | 'account/delete'
  | 'bands/links'
  | 'backup/songs'
  | 'claude/other'
  | 'claude/manual'
  | 'about/licences'
  | 'about/report'
  | 'about/feedback'
  | 'advanced/server';
type OldSection = 'general' | 'audio' | 'sharing' | 'updates' | 'help';
/** For `app.openSettings`. */
export type SettingsLink = SettingsSection | SettingsPart | OldSection;

export interface SectionInfo {
  id: SettingsSection;
  name: string;
  icon: IconComponent;
  /** Sections of one group lie together. */
  group: number;
  /** Other words that find it: its settings, and what they and it were called before. */
  also: string;
}

export const SECTIONS: readonly SectionInfo[] = [
  {
    id: 'look',
    name: 'Look',
    icon: PaintBrush,
    group: 0,
    also: 'general appearance theme dark light default view open songs as string colours colour blind fretboard panel lowest string reduced less motion demo songs tips',
  },
  {
    id: 'sound',
    name: 'Sound',
    icon: SpeakerHigh,
    group: 0,
    also: 'audio sounds soundfont better sounds mix master volume click metronome reverb compressor muted guitar',
  },
  {
    id: 'practice',
    name: 'Practice',
    icon: Metronome,
    group: 0,
    also: 'looping count-in grade loop passes ask after stop returns daily goal speed trainer defaults',
  },
  {
    id: 'recording',
    name: 'Recording',
    icon: Microphone,
    group: 0,
    also: 'audio input microphone interface test timing calibrate latency offset export folder format wav flac',
  },
  { id: 'shortcuts', name: 'Shortcuts', icon: Keyboard, group: 0, also: 'keyboard keys remap reset all' },
  {
    id: 'account',
    name: 'Account and plan',
    icon: UserCircle,
    group: 1,
    also: 'sign in sign out pro subscription restore purchase devices download my data delete account privacy',
  },
  { id: 'bands', name: 'Bands', icon: UsersThree, group: 1, also: 'sharing your name colour shared songs open invite links' },
  { id: 'backup', name: 'Backup', icon: CloudArrowUp, group: 1, also: 'cloud backup back up all songs restore storage browser' },
  {
    id: 'claude',
    name: 'Claude',
    icon: PlugsConnected,
    group: 1,
    also: 'connection extension server mcp default tuning new songs review edits',
  },
  { id: 'about', name: 'About and updates', icon: Info, group: 2, also: 'help version check for updates startup licences logs' },
  {
    id: 'advanced',
    name: 'Advanced',
    icon: Wrench,
    group: 2,
    also: 'general editor tab editor hear notes key hints experimental harmonize write takes as tab audio engine spessasynth amp sim sharing sync server create token developer test songs',
  },
];

const OLD: Record<OldSection, SettingsLink> = {
  general: 'look',
  audio: 'sound',
  sharing: 'bands',
  updates: 'about',
  help: 'about/report',
};

/** Where a link leads, also one with a section's old name. */
export function placeOf(link: string): { section: SettingsSection; part: SettingsPart | null } {
  const now = Object.hasOwn(OLD, link) ? OLD[link as OldSection] : link;
  const section = SECTIONS.find((s) => s.id === now.split('/')[0])?.id;
  return { section: section ?? 'look', part: section && now.includes('/') ? (now as SettingsPart) : null };
}
