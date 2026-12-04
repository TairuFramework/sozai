import { acquireFileLock } from '../../src/index.js'

const [lockPath] = process.argv.slice(2) as [string]

await acquireFileLock(lockPath, { timeout: 15_000 })

setInterval(() => {}, 1 << 30)
