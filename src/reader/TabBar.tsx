import { useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { fileName } from '../platform';
import { MoreMenu } from '../ui/menu';
import { activate, activePath, closeAllTabs, closed, closeTab, reopenTab, stepTab, tabs } from './tabs';

/** Ctrl+Tab, Ctrl+W and Ctrl+Shift+T, which work in full screen too, where the tabs are hidden. */
export function useTabKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || document.querySelector('dialog[open]')) return;
      if (e.key === 'Tab') stepTab(e.shiftKey ? -1 : 1);
      else if (e.key.toLowerCase() === 'w' && activePath()) void closeTab(activePath()!);
      else if (e.shiftKey && e.key.toLowerCase() === 't') void reopenTab();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

export function TabBar() {
  const front = activePath();
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    bar.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [front]);

  const menu = useSignal(false);
  if (!tabs.value.length) return null;
  const recent = closed.value.flat().slice(0, 10);
  return (
    <div class="doc-tab-row">
    <nav ref={bar} class="doc-tabs" aria-label="Open PDFs">
      {tabs.value.map((tab) => (
        <div
          key={tab.path}
          class={`doc-tab${tab.path === front ? ' front' : ''}`}
          // Middle click closes, as in a browser.
          onMouseDown={(e) => e.button === 1 && e.preventDefault()}
          onAuxClick={(e) => e.button === 1 && void closeTab(tab.path)}
        >
          <button class="name" title={tab.path} aria-current={tab.path === front ? 'page' : undefined} onClick={() => void activate(tab.path)}>
            <span>{tab.name}</span>
            {tab.dirty && (
              <span class="dirty">
                ●<span class="visually-hidden">Unsaved changes</span>
              </span>
            )}
          </button>
          <button class="close" aria-label={`Close ${tab.name}`} title="Close (Ctrl+W)" onClick={() => void closeTab(tab.path)}>
            ×
          </button>
        </div>
      ))}
    </nav>
    <MoreMenu open={menu} label="Tab actions">
      <button onClick={() => void closeAllTabs()}>Close all tabs</button>
      <button disabled={!closed.value.length} onClick={() => void reopenTab()}>
        {(closed.value[0]?.length ?? 0) > 1 ? `Reopen ${closed.value[0].length} closed tabs` : 'Reopen closed tab'}
        <kbd>Ctrl+Shift+T</kbd>
      </button>
      {recent.length > 0 && <span class="menu-title">Recently closed</span>}
      {recent.map((path) => (
        <button key={path} class="recent" title={path} onClick={() => void reopenTab(path)}>{fileName(path)}</button>
      ))}
    </MoreMenu>
    </div>
  );
}
