import { parseOptions } from './runner/cli.ts';
import { prepareConfig } from './runner/config.ts';
import { loadProjectEnv } from './runner/env.ts';
import { createMetadata } from './runner/metadata.ts';
import { executeRun } from './runner/execute.ts';

export function prepareRun(argv: string[]) {
  loadProjectEnv();
  const options = parseOptions(argv);
  const prepared = prepareConfig(options);
  return { options, prepared, metadata: createMetadata(options, prepared) };
}

if (import.meta.main) {
  try {
    const { options, prepared, metadata } = prepareRun(process.argv.slice(2));
    process.exitCode = executeRun(options, prepared, metadata);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
}
