import { render } from 'preact';
import { App, openInReader, route } from './app';
import { initPlatform, platform } from './platform';
import './styles.css';

await initPlatform();
render(<App />, document.getElementById('app')!);

platform.onCloseRequested(async () => {
  const { mayClose } = await import('./reader/save');
  return mayClose();
});
platform.onOpenFiles((paths) => void openInReader(paths[0]));
platform.onFilesDropped(async (paths) => {
  // On the library page a drop adds documents; elsewhere it opens one.
  if (route.value === 'library') {
    const { addFiles } = await import('./library/store');
    await addFiles(paths);
  } else await openInReader(paths[0]);
});
const [launched] = await platform.takePendingFiles();
if (launched) await openInReader(launched);
