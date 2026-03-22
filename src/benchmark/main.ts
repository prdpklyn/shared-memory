import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { runBenchmarkSuite } from './runner.js';

export type BenchmarkCliOptions = {
  suitePath?: string;
  caseIds: string[];
  format: 'markdown' | 'json';
  outputPath?: string;
  reportStatus: 'sample' | 'draft' | 'final';
  help: boolean;
};

function consumeValue(argv: string[], index: number, flag: string): string {
  const value = argv[index + 1];
  if (!value || value.startsWith('-')) {
    throw new Error(`${flag} requires a value.`);
  }

  return value;
}

export function parseBenchmarkCliArgs(argv: string[]): BenchmarkCliOptions {
  const options: BenchmarkCliOptions = {
    caseIds: [],
    format: 'markdown',
    reportStatus: 'draft',
    help: false
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    switch (arg) {
      case '--suite':
        options.suitePath = consumeValue(argv, index, '--suite');
        index += 1;
        break;
      case '--case':
        options.caseIds.push(consumeValue(argv, index, '--case'));
        index += 1;
        break;
      case '--format': {
        const format = consumeValue(argv, index, '--format');
        if (format !== 'markdown' && format !== 'json') {
          throw new Error(`Unsupported format: ${format}`);
        }
        options.format = format;
        index += 1;
        break;
      }
      case '--output':
        options.outputPath = consumeValue(argv, index, '--output');
        index += 1;
        break;
      case '--status': {
        const status = consumeValue(argv, index, '--status');
        if (status !== 'sample' && status !== 'draft' && status !== 'final') {
          throw new Error(`Unsupported report status: ${status}`);
        }
        options.reportStatus = status;
        index += 1;
        break;
      }
      case '--help':
      case '-h':
        options.help = true;
        break;
      default:
        throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return options;
}

export function renderBenchmarkHelp(): string {
  return [
    'Usage: node dist/src/benchmark/main.js [options]',
    '',
    'Options:',
    '  --suite <path>      Benchmark suite metadata JSON path.',
    '  --case <id>         Limit execution to one case id. Repeat for multiple cases.',
    '  --format <type>     Output format: markdown or json. Default: markdown.',
    '  --output <path>     Optional file path to write the rendered output.',
    '  --status <value>    Report status: sample, draft, or final. Default: draft.',
    '  --help              Show this help text.'
  ].join('\n');
}

export async function runBenchmarkCli(argv = process.argv.slice(2)): Promise<void> {
  const options = parseBenchmarkCliArgs(argv);
  if (options.help) {
    console.log(renderBenchmarkHelp());
    return;
  }

  const result = await runBenchmarkSuite({
    suitePath: options.suitePath,
    caseIds: options.caseIds,
    reportStatus: options.reportStatus
  });

  const rendered = options.format === 'json'
    ? `${JSON.stringify(result.report, null, 2)}\n`
    : `${result.markdown}\n`;

  if (options.outputPath) {
    const outputPath = resolve(options.outputPath);
    mkdirSync(dirname(outputPath), { recursive: true });
    writeFileSync(outputPath, rendered, 'utf8');
  }

  process.stdout.write(rendered);
}

/* c8 ignore start */
if (import.meta.url === `file://${process.argv[1]}`) {
  runBenchmarkCli().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Failed to run benchmark harness: ${message}`);
    process.exit(1);
  });
}
/* c8 ignore stop */
