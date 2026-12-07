import path from 'node:path';
import { packageSource } from './package-macos.mjs';

try {
  const [ref = 'HEAD', outputDir] = process.argv.slice(2);
  const result = await packageSource({
    ref,
    platform: 'Android',
    ...(outputDir ? { outputDir: path.resolve(outputDir) } : {}),
  });
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
