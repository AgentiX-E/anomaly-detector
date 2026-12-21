#!/usr/bin/env node
/**
 * Publish-integrity check for the workspace packages.
 *
 * Verifies that every path listed in `package.json#files` exists on disk and
 * that every entry point declared in `main`, `module`, `types` and `exports`
 * resolves to a built file. Run after `pnpm -r build` (CI quality job); a
 * failure means the tarball would be missing files or dangling entry points.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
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
