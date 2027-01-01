// Which part of the left panel is open. Apart from the panel itself, so that
// the toolbar button does not load it.
import { signal } from '@preact/signals';
import { panel } from './notes';

export type SidebarTab = 'pages' | 'contents';
const KEY = 'sidebar';
const stored = localStorage.getItem(KEY);
const isTab = (v: string | null): v is SidebarTab => v === 'pages' || v === 'contents';

/** Here panels lie over the page (see styles.css), so only one fits. */
const narrow = () => innerWidth <= 760;

export const sidebar = signal<SidebarTab | null>(!narrow() && isTab(stored) ? stored : null);
sidebar.subscribe((open) => localStorage.setItem(KEY, open ?? ''));

const lastTab = () => {
  const last = localStorage.getItem('sidebar-tab');
  return isTab(last) ? last : 'pages';
};
sidebar.subscribe((open) => open && localStorage.setItem('sidebar-tab', open));
export const toggleSidebar = () => (sidebar.value = sidebar.value ? null : lastTab());

sidebar.subscribe((open) => open && narrow() && (panel.value = null));
panel.subscribe((open) => open && narrow() && (sidebar.value = null));
