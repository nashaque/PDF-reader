import { useEffect, useRef } from 'preact/hooks';
import { activate, activePath, closeTab, stepTab, tabs } from './tabs';

/** Ctrl+Tab and Ctrl+W, which work in full screen too, where the tabs are hidden. */
export function useTabKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || document.querySelector('dialog[open]')) return;
      if (e.key === 'Tab') stepTab(e.shiftKey ? -1 : 1);
      else if (e.key.toLowerCase() === 'w' && activePath()) void closeTab(activePath()!);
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

  if (!tabs.value.length) return null;
  return (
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
  );
}
