import { afterEach, describe, expect, test, vi } from 'vitest'

type RecordModule = typeof import('../src/record.js')

type Sources = {
  platform: NodeJS.Platform
  readFileSync?: (path: string, encoding: string) => string
  execFileSync?: (file: string, args: Array<string>) => string
}

const readFileSpy = vi.fn()
const execFileSpy = vi.fn()

async function loadRecord(sources: Sources): Promise<RecordModule> {
  vi.resetModules()
  readFileSpy.mockReset()
  execFileSpy.mockReset()

  vi.doMock('node:os', async () => {
    const actual = await vi.importActual<typeof import('node:os')>('node:os')
    return { ...actual, platform: () => sources.platform }
  })
  vi.doMock('node:fs', async () => {
    const actual = await vi.importActual<typeof import('node:fs')>('node:fs')
    readFileSpy.mockImplementation((path: string, encoding: string) => {
      if (sources.readFileSync == null) {
        throw new Error(`unexpected readFileSync(${path})`)
      }
      return sources.readFileSync(path, encoding)
    })
    return { ...actual, readFileSync: readFileSpy }
  })
  vi.doMock('node:child_process', async () => {
    const actual = await vi.importActual<typeof import('node:child_process')>('node:child_process')
    execFileSpy.mockImplementation((file: string, args: Array<string>) => {
      if (sources.execFileSync == null) {
        throw new Error(`unexpected execFileSync(${file})`)
      }
      return sources.execFileSync(file, args)
    })
    return { ...actual, execFileSync: execFileSpy }
  })

  return await import('../src/record.js')
}

afterEach(() => {
  vi.doUnmock('node:os')
  vi.doUnmock('node:fs')
  vi.doUnmock('node:child_process')
  vi.resetModules()
})

describe('readBootID()', () => {
  test('linux: the kernel boot_id, trimmed', async () => {
    const { readBootID } = await loadRecord({
      platform: 'linux',
      readFileSync: () => '9a1c4b2e-0c3d-4f5a-8b6c-7d8e9f0a1b2c\n',
    })

    expect(readBootID()).toEqual({ status: 'ok', bootID: '9a1c4b2e-0c3d-4f5a-8b6c-7d8e9f0a1b2c' })
    expect(readFileSpy).toHaveBeenCalledWith('/proc/sys/kernel/random/boot_id', 'utf8')
    expect(execFileSpy).not.toHaveBeenCalled()
  })

  test('darwin: the kernel boot session UUID, trimmed, from a hardened exec', async () => {
    const { readBootID } = await loadRecord({
      platform: 'darwin',
      execFileSync: () => 'B7A91B99-73E1-43BF-BEDC-38BCEADBB0D0\n',
    })

    expect(readBootID()).toEqual({ status: 'ok', bootID: 'B7A91B99-73E1-43BF-BEDC-38BCEADBB0D0' })
    expect(execFileSpy).toHaveBeenCalledWith('/usr/sbin/sysctl', ['-n', 'kern.bootsessionuuid'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 1_000,
    })
    expect(readFileSpy).not.toHaveBeenCalled()
  })

  test('a read failure is a failed read, never a throw', async () => {
    const linux = await loadRecord({
      platform: 'linux',
      readFileSync: () => {
        const err: NodeJS.ErrnoException = new Error('no such file')
        err.code = 'ENOENT'
        throw err
      },
    })
    expect(linux.readBootID()).toEqual({ status: 'failed' })

    const darwin = await loadRecord({
      platform: 'darwin',
      execFileSync: () => {
        throw new Error('sysctl: unknown oid')
      },
    })
    expect(darwin.readBootID()).toEqual({ status: 'failed' })
  })

  test('an empty or blank source is a failed read, not an empty boot ID', async () => {
    const linux = await loadRecord({ platform: 'linux', readFileSync: () => '  \n' })
    expect(linux.readBootID()).toEqual({ status: 'failed' })

    const darwin = await loadRecord({ platform: 'darwin', execFileSync: () => '' })
    expect(darwin.readBootID()).toEqual({ status: 'failed' })
  })

  test('an unsupported platform is unsupported, and neither source is touched', async () => {
    const { readBootID } = await loadRecord({ platform: 'win32' })

    expect(readBootID()).toEqual({ status: 'unsupported' })
    expect(readFileSpy).not.toHaveBeenCalled()
    expect(execFileSpy).not.toHaveBeenCalled()
  })
})

describe('getBootID()', () => {
  test('reads the source at most once per process', async () => {
    const { getBootID } = await loadRecord({
      platform: 'linux',
      readFileSync: () => 'cached-boot-id\n',
    })

    expect(getBootID()).toBe('cached-boot-id')
    expect(getBootID()).toBe('cached-boot-id')
    expect(getBootID()).toBe('cached-boot-id')
    expect(readFileSpy).toHaveBeenCalledTimes(1)
  })

  test('an unsupported platform is null forever, and never touches a source', async () => {
    const { getBootID } = await loadRecord({ platform: 'win32' })

    expect(getBootID()).toBeNull()
    expect(getBootID()).toBeNull()
    expect(getBootID()).toBeNull()
    expect(readFileSpy).not.toHaveBeenCalled()
    expect(execFileSpy).not.toHaveBeenCalled()
  })

  test('a failed read is retried before anybody is answered, and the boot ID is cached', async () => {
    let attempt = 0
    const { getBootID } = await loadRecord({
      platform: 'linux',
      readFileSync: () => {
        attempt += 1
        if (attempt === 1) {
          const err: NodeJS.ErrnoException = new Error('too many open files')
          err.code = 'EMFILE'
          throw err
        }
        return 'late-boot-id\n'
      },
    })

    expect(getBootID()).toBe('late-boot-id')
    expect(readFileSpy).toHaveBeenCalledTimes(2)
    expect(getBootID()).toBe('late-boot-id')
    expect(readFileSpy).toHaveBeenCalledTimes(2)
  })

  test('a persistently failing read is retried once, then cached as null', async () => {
    const { getBootID } = await loadRecord({
      platform: 'linux',
      readFileSync: () => {
        throw new Error('boom')
      },
    })

    for (let call = 0; call < 5; call += 1) {
      expect(getBootID()).toBeNull()
    }
    expect(readFileSpy).toHaveBeenCalledTimes(2)
  })
})

describe('retryBootIDRead()', () => {
  test('a source that failed for a whole acquisition is read again on the next one', async () => {
    let failing = true
    const { getBootID, retryBootIDRead } = await loadRecord({
      platform: 'linux',
      readFileSync: () => {
        if (failing) {
          const err: NodeJS.ErrnoException = new Error('too many open files')
          err.code = 'EMFILE'
          throw err
        }
        return 'recovered-boot-id\n'
      },
    })

    expect(getBootID()).toBeNull()
    expect(readFileSpy).toHaveBeenCalledTimes(2)

    failing = false
    expect(getBootID()).toBeNull()
    expect(readFileSpy).toHaveBeenCalledTimes(2)

    retryBootIDRead()
    expect(getBootID()).toBe('recovered-boot-id')
  })

  test('an unsupported platform is never read again, however many acquisitions there are', async () => {
    const { getBootID, retryBootIDRead } = await loadRecord({ platform: 'win32' })

    expect(getBootID()).toBeNull()
    retryBootIDRead()
    expect(getBootID()).toBeNull()
    expect(readFileSpy).not.toHaveBeenCalled()
    expect(execFileSpy).not.toHaveBeenCalled()
  })

  test('a boot ID that has been read is not read again', async () => {
    const { getBootID, retryBootIDRead } = await loadRecord({
      platform: 'linux',
      readFileSync: () => 'cached-boot-id\n',
    })

    expect(getBootID()).toBe('cached-boot-id')
    retryBootIDRead()
    expect(getBootID()).toBe('cached-boot-id')
    expect(readFileSpy).toHaveBeenCalledTimes(1)
  })
})

describe('createLockRecord()', () => {
  test('never writes a null boot ID the source would have answered on a retry', async () => {
    let attempt = 0
    const { createLockRecord } = await loadRecord({
      platform: 'linux',
      readFileSync: () => {
        attempt += 1
        if (attempt === 1) {
          const err: NodeJS.ErrnoException = new Error('too many open files')
          err.code = 'EMFILE'
          throw err
        }
        return 'late-boot-id\n'
      },
    })

    expect(createLockRecord().bootID).toBe('late-boot-id')
    expect(readFileSpy).toHaveBeenCalledTimes(2)
  })

  test('writes a null boot ID when the source will not answer at all', async () => {
    const { createLockRecord } = await loadRecord({
      platform: 'darwin',
      execFileSync: () => {
        throw new Error('sandbox denied the exec')
      },
    })

    expect(createLockRecord().bootID).toBeNull()
    expect(execFileSpy).toHaveBeenCalledTimes(2)
  })
})
