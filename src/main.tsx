import { render } from 'preact';
import { initPlatform } from './platform';

await initPlatform();
render(<h1>PDF Reader</h1>, document.getElementById('app')!);
