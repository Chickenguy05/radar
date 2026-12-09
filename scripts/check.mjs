import { resolve } from 'node:path';
import { checkOutput } from '../src/artifacts.mjs';
const result = checkOutput(resolve(process.argv[2] ?? 'out'));
console.log(JSON.stringify({ mode: result.mode, assets: result.assets.length, ...result.totals }));