import { build } from 'esbuild';

await build({
  entryPoints: ['src/studio/studio.tsx'],
  outfile: 'public/studio/studio.js',
  bundle: true,
  format: 'esm',
  minify: true,
  target: 'es2020',
  platform: 'browser',
});
