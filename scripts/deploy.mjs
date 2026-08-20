/**
 * Deploys the worker (Cloudflare Workers + Durable Objects) and the client
 * (Cloudflare Pages), wired to each other.
 *
 *   npm run deploy
 *
 * Requires `wrangler login` first. Set PAGES_PROJECT to override the Pages
 * project name (default: chess-app) — it must match the pages.dev origin
 * listed in worker/wrangler.jsonc's CLIENT_ORIGIN, or CORS will reject the
 * deployed client.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PAGES_PROJECT = process.env.PAGES_PROJECT || 'chess-app';

function run(cmd, args, { allowFailure = false, env = process.env } = {}) {
  console.log(`\n$ ${cmd} ${args.join(' ')}`);
  const res = spawnSync(cmd, args, { cwd: ROOT, stdio: ['inherit', 'pipe', 'pipe'], encoding: 'utf8', env });
  const output = (res.stdout || '') + (res.stderr || '');
  process.stdout.write(output);
  if (res.status !== 0 && !allowFailure) {
    console.error(`\n${cmd} ${args[0]} exited with status ${res.status}`);
    process.exit(res.status ?? 1);
  }
  return output;
}

console.log(`Deploying worker, then client to Pages project "${PAGES_PROJECT}"...`);

const workerOutput = run('npm', ['run', 'deploy', '--workspace', 'worker']);
const workerUrlMatch = workerOutput.match(/https:\/\/[a-z0-9.-]+\.workers\.dev/);
if (!workerUrlMatch) {
  console.error('\nCould not find the deployed worker URL in wrangler output.');
  process.exit(1);
}
const workerUrl = workerUrlMatch[0];
console.log(`\nWorker live at ${workerUrl}`);

run('npm', ['run', 'build', '--workspace', 'client'], {
  env: { ...process.env, VITE_TRANSPORT: 'ws', VITE_SERVER_URL: workerUrl },
});

// Idempotent: fails harmlessly if the project already exists.
run('npx', ['wrangler', 'pages', 'project', 'create', PAGES_PROJECT, '--production-branch', 'main'], {
  allowFailure: true,
});

// --branch pins this as the Production deployment (matching the project's
// production branch set above) regardless of the local git branch name.
run('npx', ['wrangler', 'pages', 'deploy', 'client/dist', '--project-name', PAGES_PROJECT, '--branch', 'main']);

console.log(
  `\nDone. Client should be live at https://${PAGES_PROJECT}.pages.dev\n` +
    `If that host doesn't match worker/wrangler.jsonc's CLIENT_ORIGIN, update it and rerun this script.`,
);
