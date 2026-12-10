#!/usr/bin/env node
// Mbiling: puts a standalone Python in build/portable-python, so execute_code works through the Mains
// on a PC without Python (on Windows « python3 » is often only the Microsoft Store redirect).
// electron-builder ships it as resources/python (see electron-builder.config.cjs).
//
// The download is the one pinned in pm/lock.json (packages.python, win32-<arch>): same URL and
// SHA-256 as the installers use. Nothing is extracted unless the checksum matches.
//
//   node scripts/fetch-portable-python.mjs     (Windows only; reruns are no-ops)
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const root = path.resolve(desktop, '..', '..')
const target = path.join(desktop, 'build', 'portable-python')
const cacheDir = path.join(desktop, 'build', 'cache')

if (process.platform !== 'win32') {
  console.log('[portable-python] skipped: Windows only')
  process.exit(0)
}

const lock = JSON.parse(fs.readFileSync(path.join(root, 'pm', 'lock.json'), 'utf8'))
const pin = lock.packages?.python?.artifacts?.[`win32-${process.arch}`]

if (!pin?.url || !pin?.sha256) {
  throw new Error(`[portable-python] no pin for win32-${process.arch} in pm/lock.json`)
}

const stamp = path.join(target, '.mbiling-pin')

if (fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8').trim() === pin.sha256) {
  console.log('[portable-python] already present')
  process.exit(0)
}

fs.mkdirSync(cacheDir, { recursive: true })
const archive = path.join(cacheDir, decodeURIComponent(path.basename(new URL(pin.url).pathname)))
const sha256 = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')

if (!fs.existsSync(archive) || sha256(archive) !== pin.sha256) {
  console.log(`[portable-python] downloading ${pin.url}`)
  const response = await fetch(pin.url)

  if (!response.ok) {
    throw new Error(`[portable-python] download failed: HTTP ${response.status}`)
  }

  fs.writeFileSync(archive, Buffer.from(await response.arrayBuffer()))
}

const actual = sha256(archive)

if (actual !== pin.sha256) {
  fs.rmSync(archive, { force: true })
  throw new Error(`[portable-python] checksum mismatch: expected ${pin.sha256}, got ${actual}`)
}

// The "install_only" archive holds one top-level « python » folder (python.exe at its root).
const extraction = `${target}.tmp`
fs.rmSync(extraction, { recursive: true, force: true })
fs.mkdirSync(extraction, { recursive: true })
// Windows 10+ ships bsdtar as tar.exe.
const result = spawnSync('tar', ['-xzf', archive, '-C', extraction], { stdio: 'inherit', windowsHide: true })

if (result.status !== 0 || !fs.existsSync(path.join(extraction, 'python', 'python.exe'))) {
  throw new Error(`[portable-python] extraction failed (status ${result.status})`)
}

fs.rmSync(target, { recursive: true, force: true })
fs.renameSync(path.join(extraction, 'python'), target)
fs.rmSync(extraction, { recursive: true, force: true })
fs.writeFileSync(stamp, `${pin.sha256}\n`)
console.log(`[portable-python] ready in ${target}`)
