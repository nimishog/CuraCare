// The stub AI service (src/stubAi.js), runnable on its own:
//   node test/support/stubAi.js --port 8001 --key <INTERNAL_API_KEY>
import { pathToFileURL } from 'node:url';
import { startStubAi } from '../../src/stubAi.js';

export { startStubAi, embed } from '../../src/stubAi.js';

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = (name, fallback) => {
    const i = process.argv.indexOf(`--${name}`);
    return i > -1 ? process.argv[i + 1] : fallback;
  };
  // Standalone (e.g. docker-compose): listen on all interfaces.
  const stub = await startStubAi({ port: Number(arg('port', 8001)), key: arg('key', process.env.INTERNAL_API_KEY ?? ''), host: arg('host', '0.0.0.0') });
  console.log(`AI stub listening on ${stub.url}`);
}
