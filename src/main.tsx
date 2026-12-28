import { render } from 'preact';
import { App, openInReader } from './app';
import { initPlatform, platform } from './platform';
import './styles.css';

await initPlatform();
render(<App />, document.getElementById('app')!);

platform.onFilesDropped((paths) => void openInReader(paths[0]));
const [launched] = await platform.takePendingFiles();
if (launched) await openInReader(launched);
