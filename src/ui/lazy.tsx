// Minimal code splitting, to avoid pulling in preact/compat.
import type { ComponentType } from 'preact';
import { useEffect, useState } from 'preact/hooks';

export function lazy(load: () => Promise<{ default: ComponentType }>) {
  let loaded: ComponentType | undefined;
  return function Lazy() {
    const [, setReady] = useState(false);
    useEffect(() => {
      if (loaded) return;
      let alive = true;
      void load().then((module) => {
        loaded = module.default;
        if (alive) setReady(true);
      });
      return () => void (alive = false);
    }, []);
    const Component = loaded;
    return Component ? <Component /> : <p class="empty">Loading…</p>;
  };
}

