/** The drawings of the menus' icons (MenuIcon). Only the menu itself needs them, so they load with it. */
import type { IconComponent } from '../ui/Icon.svelte';
import ArrowDownLine from '../ui/icons/ArrowDownLine.svelte';
import ArrowLineLeft from '../ui/icons/ArrowLineLeft.svelte';
import ArrowLineRight from '../ui/icons/ArrowLineRight.svelte';
import ArrowsHorizontal from '../ui/icons/ArrowsHorizontal.svelte';
import ArrowsVertical from '../ui/icons/ArrowsVertical.svelte';
import ArrowUpLine from '../ui/icons/ArrowUpLine.svelte';
import Article from '../ui/icons/Article.svelte';
import Bass from '../ui/icons/Bass.svelte';
import ChartLineUp from '../ui/icons/ChartLineUp.svelte';
import ClipboardText from '../ui/icons/ClipboardText.svelte';
import Clock from '../ui/icons/Clock.svelte';
import ClockCounterClockwise from '../ui/icons/ClockCounterClockwise.svelte';
import Copy from '../ui/icons/Copy.svelte';
import CopySimple from '../ui/icons/CopySimple.svelte';
import DownloadSimple from '../ui/icons/DownloadSimple.svelte';
import Drums from '../ui/icons/Drums.svelte';
import Export from '../ui/icons/Export.svelte';
import Eye from '../ui/icons/Eye.svelte';
import EyeSlash from '../ui/icons/EyeSlash.svelte';
import Faders from '../ui/icons/Faders.svelte';
import FileArrowUp from '../ui/icons/FileArrowUp.svelte';
import FolderOpen from '../ui/icons/FolderOpen.svelte';
import GearSix from '../ui/icons/GearSix.svelte';
import Guitar from '../ui/icons/Guitar.svelte';
import Headphones from '../ui/icons/Headphones.svelte';
import Info from '../ui/icons/Info.svelte';
import Keyboard from '../ui/icons/Keyboard.svelte';
import LinkSimple from '../ui/icons/LinkSimple.svelte';
import Metronome from '../ui/icons/Metronome.svelte';
import MusicNotes from '../ui/icons/MusicNotes.svelte';
import MusicNotesPlus from '../ui/icons/MusicNotesPlus.svelte';
import Note from '../ui/icons/Note.svelte';
import Palette from '../ui/icons/Palette.svelte';
import PauseLine from '../ui/icons/PauseLine.svelte';
import PencilSimple from '../ui/icons/PencilSimple.svelte';
import PianoKeys from '../ui/icons/PianoKeys.svelte';
import PlayLine from '../ui/icons/PlayLine.svelte';
import PlusLine from '../ui/icons/PlusLine.svelte';
import Repeat from '../ui/icons/Repeat.svelte';
import RowsPlusBottom from '../ui/icons/RowsPlusBottom.svelte';
import Scissors from '../ui/icons/Scissors.svelte';
import Selection from '../ui/icons/Selection.svelte';
import ShareNetwork from '../ui/icons/ShareNetwork.svelte';
import SignOut from '../ui/icons/SignOut.svelte';
import SlidersHorizontal from '../ui/icons/SlidersHorizontal.svelte';
import SortAscending from '../ui/icons/SortAscending.svelte';
import Sparkle from '../ui/icons/Sparkle.svelte';
import SpeakerHigh from '../ui/icons/SpeakerHigh.svelte';
import SpeakerSlash from '../ui/icons/SpeakerSlash.svelte';
import Star from '../ui/icons/Star.svelte';
import Tag from '../ui/icons/Tag.svelte';
import TextAa from '../ui/icons/TextAa.svelte';
import Trash from '../ui/icons/Trash.svelte';
import TrendUp from '../ui/icons/TrendUp.svelte';
import UserPlus from '../ui/icons/UserPlus.svelte';
import Waveform from '../ui/icons/Waveform.svelte';
import XCircle from '../ui/icons/XCircle.svelte';
import type { MenuIcon } from './menu.ts';

export const MENU_ICONS: Record<MenuIcon, IconComponent> = {
  add: PlusLine,
  article: Article,
  backup: DownloadSimple,
  bass: Bass,
  copy: Copy,
  cut: Scissors,
  dead: XCircle,
  delete: Trash,
  down: ArrowDownLine,
  drums: Drums,
  duplicate: CopySimple,
  edit: PencilSimple,
  export: Export,
  eye: Eye,
  eyeOff: EyeSlash,
  folder: FolderOpen,
  fretboard: PianoKeys,
  guitar: Guitar,
  history: ClockCounterClockwise,
  import: FileArrowUp,
  info: Info,
  invite: UserPlus,
  keyboard: Keyboard,
  keys: PianoKeys,
  leave: SignOut,
  length: Clock,
  link: LinkSimple,
  loop: Repeat,
  loopEnd: ArrowLineRight,
  loopStart: ArrowLineLeft,
  mixer: Faders,
  mute: SpeakerSlash,
  note: Note,
  notes: MusicNotes,
  offset: Clock,
  palette: Palette,
  pan: ArrowsHorizontal,
  paste: ClipboardText,
  pause: PauseLine,
  play: PlayLine,
  progress: ChartLineUp,
  rename: TextAa,
  rest: PauseLine,
  select: Selection,
  settings: GearSix,
  share: ShareNetwork,
  showToo: RowsPlusBottom,
  sliders: SlidersHorizontal,
  solo: Headphones,
  sort: SortAscending,
  sound: SpeakerHigh,
  spark: Sparkle,
  star: Star,
  tab: MusicNotesPlus,
  tag: Tag,
  tempo: Metronome,
  trainer: TrendUp,
  transpose: ArrowsVertical,
  up: ArrowUpLine,
  waveform: Waveform,
};
