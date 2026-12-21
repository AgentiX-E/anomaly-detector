#!/usr/bin/env node
/**
 * Publish-integrity check for the workspace packages.
 *
 * Verifies that every path listed in `package.json#files` exists on disk and
 * that every entry point declared in `main`, `module`, `types` and `exports`
 * resolves to a built file. Run after `pnpm -r build` (CI quality job); a
 * failure means the tarball would be missing files or dangling entry points.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const packagesDir = join(root, 'packages')

function collectTargets(node, out) {
  if (typeof node === 'string') {
    out.add(node)
  } else if (node && typeof node === 'object') {
    for (const value of Object.values(node)) collectTargets(value, out)
  }
}

const problems = []
const checked = []

for (const entry of readdirSync(packagesDir).sort()) {
  const dir = join(packagesDir, entry)
  const manifestPath = join(dir, 'package.json')
  if (!existsSync(manifestPath) || !statSync(dir).isDirectory()) continue
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const name = manifest.name ?? entry

  for (const rel of manifest.files ?? []) {
    if (!existsSync(join(dir, rel))) {
      problems.push(`${name}: files entry "${rel}" does not exist`)
    }
  }

  const targets = new Set()
  for (const field of ['main', 'module', 'types']) {
    if (typeof manifest[field] === 'string') targets.add(manifest[field])
  }
  collectTargets(manifest.exports, targets)

  for (const rel of targets) {
    if (!existsSync(join(dir, rel))) {
      problems.push(`${name}: entry point "${rel}" does not exist (run pnpm -r build)`)
    }
  }

  // Verify the actual publish tarball: pnpm pack rewrites workspace: ranges
  // to concrete versions (npm pack/publish does not) and must contain the
  // declared files.
  const packDir = mkdtempSync(join(tmpdir(), 'check-pack-'))
  try {
    const packed = execFileSync('pnpm', ['pack', '--pack-destination', packDir], {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim().split(/\r?\n/)
    const tarball = packed[packed.length - 1]
    const tarballPath = isAbsolute(tarball) ? tarball : join(packDir, tarball)
    if (!tarball.endsWith('.tgz')) {
      problems.push(`${name}: pnpm pack did not report a tarball`)
    } else {
      const packedManifest = JSON.parse(
        execFileSync('tar', ['-xOf', tarballPath, 'package/package.json'], { encoding: 'utf8' }),
      )
      for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
        for (const [dep, spec] of Object.entries(packedManifest[field] ?? {})) {
          if (typeof spec === 'string' && spec.startsWith('workspace:')) {
            problems.push(`${name}: published ${field}.${dep} still uses "${spec}"`)
          }
        }
      }
      const listing = execFileSync('tar', ['-tzf', tarballPath], { encoding: 'utf8' })
      for (const required of ['package/LICENSE', 'package/README.md', 'package/CHANGELOG.md']) {
        if (!listing.includes(required)) {
          problems.push(`${name}: tarball is missing ${required}`)
        }
      }
    }
  } finally {
    rmSync(packDir, { recursive: true, force: true })
  }

  checked.push(`${name} (${targets.size} entry points, ${(manifest.files ?? []).length} files entries)`)
}

if (checked.length === 0) {
  problems.push('no packages found under packages/')
}

for (const line of checked) console.log(`ok  ${line}`)
if (problems.length > 0) {
  for (const line of problems) console.error(`FAIL ${line}`)
  process.exit(1)
}
console.log(`package integrity verified for ${checked.length} packages`)
