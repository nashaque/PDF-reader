import { render } from 'preact';
import { App, openFiles, route } from './app';
import { initPlatform, platform } from './platform';
import './styles.css';

await initPlatform();
render(<App />, document.getElementById('app')!);

platform.onCloseRequested(async () => {
  const { mayClose } = await import('./reader/save');
  return mayClose();
});
platform.onOpenFiles((paths) => void openFiles(paths));
platform.onFilesDropped(async (paths) => {
  // On the library page a drop adds documents; elsewhere it opens one.
  if (route.value === 'library') {
    const { addFiles } = await import('./library/store');
    await addFiles(paths);
  } else await openFiles(paths);
});
platform.onPinch((pinch) => window.dispatchEvent(new CustomEvent('pinch', { detail: pinch })));
await openFiles(await platform.takePendingFiles());
