import { readFileSync, writeFileSync } from 'node:fs';
import vm from 'node:vm';

// One-time import of documented evidence and route assumptions. Runtime reads the exported data.
const imported = vm.runInNewContext(readFileSync(process.argv[2], 'utf8') +
  '\n;({sources:RadarSources, focus:RadarFocus, routes:RadarRoutes, workflows:RadarWorkflows})');
const workflows = imported.workflows.workflows.map(([pattern, ...fields]) => [pattern.source, ...fields]);
const content = { sources: imported.sources, focus: imported.focus, routes: imported.routes,
  workflows, fallback: imported.workflows.general };
writeFileSync(process.argv[3], 'globalThis.RADAR_EVIDENCE = ' + JSON.stringify(content, null, 2) + ';\n');