// Builds a minimal production bundle: source + production dependencies (no
// peer/dev deps) + the generated Prisma client (WASM, platform independent).
//   default:              <repo>/.aws-build/node-api for AWS Lambda (AWS SDK v3 comes
//                         from the Lambda runtime; `ws` is not needed)
//   BUNDLE_TARGET=server: also keeps `ws` for the long-running server (Docker image)
//   BUNDLE_OUT=<dir>:     output directory
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = process.env.BUNDLE_OUT || join(appDir, '..', '..', '.aws-build', 'node-api');
const forServer = process.env.BUNDLE_TARGET === 'server';
const pkg = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8'));

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'prisma'), { recursive: true });
cpSync(join(appDir, 'src'), join(out, 'src'), { recursive: true });
cpSync(join(appDir, 'prisma', 'schema.prisma'), join(out, 'prisma', 'schema.prisma'));
if (forServer) cpSync(join(appDir, 'scripts'), join(out, 'scripts'), { recursive: true });

// Finds an installed package directory (workspace-local or hoisted to the repo root).
const pkgDir = (name) =>
  [join(appDir, 'node_modules', name), join(appDir, '..', '..', 'node_modules', name)].find((d) => existsSync(join(d, 'package.json')));
const installedVersion = (name) => JSON.parse(readFileSync(join(pkgDir(name), 'package.json'), 'utf8')).version;

const { ws, ...lambdaDeps } = pkg.dependencies; // ws is only used by the long-running server
const dependencies = forServer ? { ...lambdaDeps, ws } : lambdaDeps;
// Pin Prisma packages to the exact versions the client was generated with.
for (const name of ['@prisma/client', '@prisma/adapter-pg']) dependencies[name] = installedVersion(name);
writeFileSync(
  join(out, 'package.json'),
  JSON.stringify({ name: 'curacare-node-api-lambda', private: true, type: 'module', dependencies }, null, 2),
);

const run = (cmd) => execSync(cmd, { cwd: out, stdio: 'inherit' });
run('npm install --omit=dev --omit=peer --no-audit --no-fund --no-package-lock --workspaces=false');

// The generated client is platform independent (WASM query compiler): reuse
// the workspace's generated client instead of regenerating it.
const generated = join(pkgDir('@prisma/client'), '..', '..', '.prisma', 'client');
cpSync(generated, join(out, 'node_modules', '.prisma', 'client'), { recursive: true });

console.log(`\nLambda bundle ready: ${out}`);
