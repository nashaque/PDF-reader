// Looking up selected text with an assistant or a search engine, in the user's
// own browser. Nothing leaves the app until one of these is clicked.
import { signal } from '@preact/signals';
import { platform } from '../platform';
import { alertUser } from '../ui/dialog';
import { showToast } from '../ui/toast';

export type Site = 'claude' | 'chatgpt' | 'google';
export const SITES: [Site, string][] = [
  ['claude', 'Claude'],
  ['chatgpt', 'ChatGPT'],
  ['google', 'Google'],
];

const stored = localStorage.getItem('ask-site');
export const askSite = signal<Site>(SITES.find(([id]) => id === stored)?.[0] ?? 'claude');
export const askEnabled = signal(localStorage.getItem('ask') !== 'off');

export function setAskEnabled(on: boolean) {
  askEnabled.value = on;
  localStorage.setItem('ask', on ? 'on' : 'off');
}

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export async function ask(site: Site, passage: string) {
  const text = passage.trim();
  if (!text) return;
  askSite.value = site;
  localStorage.setItem('ask-site', site);
  const query = site === 'google' ? text : `Explain this passage:\n\n${text}`;
  // The assistants do not promise that a link fills in the question.
  const copied = await copy(query);
  try {
    await platform.openSearch(site, query);
    const name = SITES.find(([id]) => id === site)![1];
    if (copied) showToast({ message: `Opened ${name} in your browser. The text is also copied, in case you need to paste it.` });
  } catch (error) {
    await alertUser(`The browser could not be opened. ${error instanceof Error ? error.message : error}`);
  }
}
