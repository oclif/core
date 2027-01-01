import {expect} from 'chai'
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import Module from 'node:module'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import sinon from 'sinon'
import * as tsNode from 'ts-node'

import * as configTsNode from '../../src/config/ts-path'
import {type Interfaces, settings} from '../../src/index'
import * as util from '../../src/util/read-tsconfig'

const root = resolve(__dirname, 'fixtures/typescript')
const tsSource = 'src/hooks/init.ts'
// ts-node can load the file as a module (without ts)
const tsModule = 'src/hooks/init'
const jsCompiledModule = 'lib/hooks/init'
const jsCompiled = 'lib/hooks/init.js'

// Typical root and out options of a typescript project
const DEFAULT_TS_CONFIG: Interfaces.TSConfig = {
  compilerOptions: {
    rootDir: 'src',
    outDir: 'lib',
  },
}

type ModuleInternals = {_resolveFilename: (request: string, ...args: unknown[]) => string}
const fakeTsx = globalThis as {__fakeTsxRegistered?: boolean}

describe('tsPath', () => {
  beforeEach(() => {
    sinon.stub(tsNode, 'register')
  })

  afterEach(() => {
    sinon.restore()
    // Clear caches so that unit tests don't affect each other
    // @ts-expect-error because TS_CONFIGS is not exported
    // eslint-disable-next-line import/namespace
    configTsNode.TS_CONFIGS = {}
    // @ts-expect-error because REGISTERED is not exported
    // eslint-disable-next-line import/namespace
    configTsNode.REGISTERED = new Set()
  })

  it('should resolve a .js file to ts src', async () => {
    sinon.stub(util, 'readTSConfig').resolves(DEFAULT_TS_CONFIG)
    const result = await configTsNode.tsPath(root, jsCompiled)
    expect(result).to.equal(join(root, tsModule))
  })

  it('should resolve a module file to ts src', async () => {
    sinon.stub(util, 'readTSConfig').resolves(DEFAULT_TS_CONFIG)
    const result = await configTsNode.tsPath(root, jsCompiledModule)
    expect(result).to.equal(join(root, tsModule))
  })

  it('should resolve a .ts file', async () => {
    sinon.stub(util, 'readTSConfig').resolves(DEFAULT_TS_CONFIG)
    const result = await configTsNode.tsPath(root, tsSource)
    expect(result).to.equal(join(root, tsSource))
  })

  it('should resolve a .ts file using baseUrl', async () => {
    sinon.stub(util, 'readTSConfig').resolves({
      compilerOptions: {
        baseUrl: '.src/',
        outDir: 'lib',
      },
    })
    const result = await configTsNode.tsPath(root, tsSource)
    expect(result).to.equal(join(root, tsSource))
  })

  it('should resolve .ts with no outDir', async () => {
    sinon.stub(util, 'readTSConfig').resolves({compilerOptions: {rootDir: 'src'}})
    const result = await configTsNode.tsPath(root, tsSource)
    expect(result).to.equal(join(root, tsSource))
  })

  it('should resolve .js with no rootDir and outDir', async () => {
    sinon.stub(util, 'readTSConfig').resolves({compilerOptions: {sourceMap: true}})
    const result = await configTsNode.tsPath(root, jsCompiled)
    expect(result).to.equal(join(root, jsCompiled))
  })

  it('should resolve to .ts file if enabled and prod', async () => {
    sinon.stub(util, 'readTSConfig').resolves(DEFAULT_TS_CONFIG)
    settings.enableAutoTranspile = true
    const originalNodeEnv = process.env.NODE_ENV
    delete process.env.NODE_ENV

    const result = await configTsNode.tsPath(root, jsCompiled)
    expect(result).to.equal(join(root, tsModule))

    process.env.NODE_ENV = originalNodeEnv
    delete settings.enableAutoTranspile
  })

  it('should resolve to js if disabled', async () => {
    sinon.stub(util, 'readTSConfig').resolves(DEFAULT_TS_CONFIG)
    settings.enableAutoTranspile = false
    const result = await configTsNode.tsPath(root, jsCompiled)
    expect(result).to.equal(join(root, jsCompiled))

    delete settings.enableAutoTranspile
  })

  describe('native type stripping', () => {
    let tmpRoot: string
    const originalDescriptor = Object.getOwnPropertyDescriptor(process.features, 'typescript')

    const setNativeTypeScript = (value: 'strip' | 'transform' | false | undefined) => {
      Object.defineProperty(process.features, 'typescript', {configurable: true, enumerable: true, value})
    }

    // Simulates a project where ts-node cannot be resolved (it is a devDependency of this repo, so it always resolves otherwise)
    const hideTsNode = () => {
      const internals = Module as unknown as ModuleInternals
      const original = internals._resolveFilename.bind(Module)
      sinon.stub(internals, '_resolveFilename').callsFake((request: string, ...args: unknown[]) => {
        if (request === 'ts-node') {
          const error: NodeJS.ErrnoException = new Error(`Cannot find module '${request}'`)
          error.code = 'MODULE_NOT_FOUND'
          throw error
        }

        return original(request, ...args)
      })
    }

    // Each test gets its own root because tsPath remembers the roots where a loader was already registered
    beforeEach(() => {
      tmpRoot = mkdtempSync(join(tmpdir(), 'oclif-ts-path-'))
      mkdirSync(join(tmpRoot, 'src/hooks'), {recursive: true})
      writeFileSync(join(tmpRoot, 'src/hooks/init.ts'), 'export default async function () {}\n')
      delete fakeTsx.__fakeTsxRegistered
    })

    afterEach(() => {
      if (originalDescriptor) Object.defineProperty(process.features, 'typescript', originalDescriptor)
      // eslint-disable-next-line n/no-unsupported-features/node-builtins
      else delete (process.features as {typescript?: unknown}).typescript
      rmSync(tmpRoot, {force: true, recursive: true})
      delete fakeTsx.__fakeTsxRegistered
    })

    it('should resolve to ts src when node can strip types and neither tsx nor ts-node is installed', async () => {
      sinon.stub(util, 'readTSConfig').resolves(DEFAULT_TS_CONFIG)
      hideTsNode()
      setNativeTypeScript('strip')

      const result = await configTsNode.tsPath(tmpRoot, jsCompiled)
      expect(result).to.equal(join(tmpRoot, tsModule))
    })

    it('should fall back to compiled source when node cannot strip types and no loader is installed', async () => {
      sinon.stub(util, 'readTSConfig').resolves(DEFAULT_TS_CONFIG)
      hideTsNode()
      setNativeTypeScript(undefined)

      const result = await configTsNode.tsPath(tmpRoot, jsCompiled)
      expect(result).to.equal(join(tmpRoot, jsCompiled))
    })

    it('should keep registering tsx when it is installed, even if node can strip types', async () => {
      sinon.stub(util, 'readTSConfig').resolves(DEFAULT_TS_CONFIG)
      hideTsNode()
      setNativeTypeScript('strip')
      const tsxApi = join(tmpRoot, 'node_modules/tsx/cjs/api')
      mkdirSync(tsxApi, {recursive: true})
      writeFileSync(
        join(tmpRoot, 'node_modules/tsx/package.json'),
        JSON.stringify({name: 'tsx', exports: {'./cjs/api': './cjs/api/index.js'}}),
      )
      writeFileSync(join(tsxApi, 'index.js'), 'exports.register = () => { globalThis.__fakeTsxRegistered = true }\n')

      const result = await configTsNode.tsPath(tmpRoot, jsCompiled)
      expect(fakeTsx.__fakeTsxRegistered).to.equal(true)
      expect(result).to.equal(join(tmpRoot, tsModule))
    })

    it('should keep registering ts-node when it is installed, even if node can strip types', async () => {
      sinon.stub(util, 'readTSConfig').resolves(DEFAULT_TS_CONFIG)
      setNativeTypeScript('strip')

      const result = await configTsNode.tsPath(tmpRoot, jsCompiled)
      expect((tsNode.register as sinon.SinonStub).calledOnce).to.equal(true)
      expect(result).to.equal(join(tmpRoot, tsModule))
    })
  })
})
