/* eslint-disable no-await-in-loop */
import {EOL} from 'node:os'
import {createInterface} from 'node:readline'

import Cache from '../cache'
import {
  type Arg,
  type ArgParserContext,
  type ArgToken,
  type BooleanFlag,
  type Flag,
  type FlagParserContext,
  type FlagToken,
  type Metadata,
  type MetadataFlag,
  type OptionFlag,
  type OutputArgs,
  type OutputFlags,
  type ParserContext,
  type ParserInput,
  type ParserOutput,
  type ParsingToken,
} from '../interfaces/parser'
import {makeDebug} from '../logger'
import {isTruthy, last, pickBy} from '../util/util'
import {ArgInvalidOptionError, CLIError, FlagInvalidOptionError} from './errors'

let debug: any
try {
  debug =
    process.env.CLI_FLAGS_DEBUG === '1'
      ? makeDebug('parser')
      : () => {
          // noop
        }
} catch {
  debug = () => {
    // noop
  }
}

declare global {
  /**
   * Cache the stdin so that it can be read multiple times.
   *
   * This fixes a bug where the stdin would be read multiple times (because Parser.parse() was called more than once)
   * but only the first read would be successful - all other reads would return null.
   *
   * Storing in global is necessary because we want the cache to be shared across all versions of @oclif/core in
   * in the dependency tree. Storing in a variable would only share the cache within the same version of @oclif/core.
   */

  var oclif: {stdinCache?: string}
}

export const readStdin = async (): Promise<undefined | string> => {
  const {stdin, stdout} = process

  // process.stdin.isTTY is true whenever it's running in a terminal.
  // process.stdin.isTTY is undefined when it's running in a pipe, e.g. echo 'foo' | my-cli command
  // process.stdin.isTTY is undefined when it's running in a spawned process, even if there's no pipe.
  // This means that reading from stdin could hang indefinitely while waiting for a non-existent pipe.
  // Because of this, we have to set a timeout to prevent the process from hanging.

  if (stdin.isTTY) return undefined

  if (globalThis.oclif?.stdinCache) {
    debug('resolved stdin from global cache', globalThis.oclif.stdinCache)
    return globalThis.oclif.stdinCache
  }

  return new Promise((resolve) => {
    const lines: string[] = []
    const ac = new AbortController()
    const {signal} = ac
    const timeout = setTimeout(
      () => {
        ac.abort()
      },
      Number(process.env.OCLIF_STDIN_TIMEOUT_MS) || 10,
    )

    const rl = createInterface({
      input: stdin,
      output: stdout,
      terminal: false,
    })

    rl.on('line', (line) => {
      lines.push(line)
    })

    rl.once('close', () => {
      const result = lines.join(EOL)
      clearTimeout(timeout)
      debug('resolved from stdin', result)
      globalThis.oclif = {...globalThis.oclif, stdinCache: result}
      resolve(result)
    })

    signal.addEventListener(
      'abort',
      () => {
        debug('stdin aborted')
        clearTimeout(timeout)
        rl.close()
        resolve(undefined)
      },
      {once: true},
    )
  })
}

function isNegativeNumber(input: string): boolean {
  return /^-\d/g.test(input)
}

const validateOptions = (flag: OptionFlag<any>, input: string): string => {
  if (flag.options && !flag.options.includes(input)) throw new FlagInvalidOptionError(flag, input)
  return input
}

const NEGATION = '--no-'

export class Parser<
  T extends ParserInput,
  TFlags extends OutputFlags<T['flags']>,
  BFlags extends OutputFlags<T['flags']>,
  TArgs extends OutputArgs<T['args']>,
> {
  private readonly argTokenPositions = new Map<ArgToken, number>()
  private readonly argv: string[]
  private readonly booleanFlags: Record<string, BooleanFlag<any>>
  private readonly context: ParserContext
  private currentFlag?: OptionFlag<any>
  private readonly flagAliases: Record<string, BooleanFlag<any> | OptionFlag<any>>
  private readonly raw: ParsingToken[] = []

  constructor(private readonly input: T) {
    this.context = input.context ?? ({} as ParserContext)
    this.argv = [...input.argv]
    this._setNames()
    this.booleanFlags = pickBy(input.flags, (f) => f.type === 'boolean') as any
    this.flagAliases = Object.fromEntries(
      Object.values(input.flags).flatMap((flag) =>
        [...(flag.aliases ?? []), ...(flag.charAliases ?? [])].map((a) => [a, flag]),
      ),
    )
  }

  private get _argTokens(): ArgToken[] {
    return this.raw.filter((o) => o.type === 'arg')
  }

  public async parse(): Promise<ParserOutput<TFlags, BFlags, TArgs>> {
    this._debugInput()

    // eslint-disable-next-line complexity
    const parseFlag = async (arg: string): Promise<boolean> => {
      const {isLong, name} = this.findFlag(arg)
      if (!name) {
        const i = arg.indexOf('=')
        if (i !== -1) {
          const sliced = arg.slice(i + 1)
          this.argv.unshift(sliced)

          const isEqualsParsed = await parseFlag(arg.slice(0, i))
          if (!isEqualsParsed) {
            this.argv.shift()
          }

          return isEqualsParsed
        }

        return false
      }

      const flag = this.input.flags[name]

      if (flag.type === 'option') {
        if (!flag.multiple && this.raw.some((o) => o.type === 'flag' && o.flag === name)) {
          throw new CLIError(`Flag --${name} can only be specified once`)
        }

        this.currentFlag = flag
        let input = isLong || arg.length < 3 ? this.argv.shift() : arg.slice(arg[2] === '=' ? 3 : 2)

        if (flag.allowStdin === 'only' && input !== '-' && input !== undefined && !this.findFlag(input).name) {
          throw new CLIError(
            `Flag --${name} can only be read from stdin. The value must be "-" or not provided at all.`,
          )
        }

        if ((flag.allowStdin && input === '-') || flag.allowStdin === 'only') {
          const stdin = await readStdin()
          if (stdin) {
            input = stdin.trim()
          }
        }

        // if the value ends up being one of the command's flags, the user didn't provide an input
        if (typeof input !== 'string' || this.findFlag(input).name) {
          if (flag.options) {
            throw new CLIError(`Flag --${name} expects one of these values: ${flag.options.join(', ')}`)
          }

          throw new CLIError(`Flag --${name} expects a value`)
        }

        this.raw.push({flag: flag.name, input, type: 'flag'})
      } else {
        this.raw.push({flag: flag.name, input: arg, type: 'flag'})
        // push the rest of the short characters back on the stack
        if (!isLong && arg.length > 2) {
          this.argv.unshift(`-${arg.slice(2)}`)
        }
      }

      return true
    }

    let isParsingFlags = true
    const nonExistentFlags: string[] = []
    const nonExistentFlagPositions: number[] = []
    let isDashdash = false
    let dashdashPosition = -1
    const originalArgv = [...this.argv]

    while (this.argv.length > 0) {
      const position = originalArgv.length - this.argv.length
      const input = this.argv.shift()!
      if (isParsingFlags && input.startsWith('-') && input !== '-') {
        // attempt to parse as arg
        if (this.input['--'] !== false && input === '--') {
          isParsingFlags = false
          continue
        }

        if (await parseFlag(input)) {
          continue
        }

        if (input === '--') {
          isDashdash = true
          dashdashPosition = position
          continue
        }

        if (this.input['--'] !== false && !isNegativeNumber(input)) {
          // At this point we have a value that begins with '-' or '--'
          // but doesn't match up to a flag definition. So we assume that
          // this is a misspelled flag or a non-existent flag,
          // e.g. --hekp instead of --help
          nonExistentFlags.push(input)
          nonExistentFlagPositions.push(position)
          continue
        }
      }

      if (isParsingFlags && this.currentFlag && this.currentFlag.multiple && !this.currentFlag.multipleNonGreedy) {
        this.raw.push({flag: this.currentFlag.name, input, type: 'flag'})
        continue
      }

      // not a flag, parse as arg
      const arg = Object.keys(this.input.args)[this._argTokens.length]
      const token: ArgToken = {arg, input, type: 'arg'}
      this.raw.push(token)
      this.argTokenPositions.set(token, position)
    }

    const [{args, argv}, {flags, metadata}] = await Promise.all([this._args(), this._flags()])
    this._debugOutput(argv, args, flags)

    const argvWithPositions = [
      ...argv,
      ...nonExistentFlags.map((value, index) => ({position: nonExistentFlagPositions[index], value})),
    ]

    if (isDashdash) argvWithPositions.push({position: dashdashPosition, value: '--'})
    argvWithPositions.sort((a, b) => a.position - b.position)

    return {
      args: args as TArgs,
      argv: argvWithPositions.map(({value}) => value),
      flags,
      metadata,
      nonExistentFlags,
      raw: this.raw,
    }
  }

  private async _args(): Promise<{
    args: Record<string, unknown>
    argv: Array<{position: number; value: unknown}>
  }> {
    const argv: Array<{position: number; value: unknown}> = []
    const args = {} as Record<string, unknown>
    const tokens = this._argTokens
    let isStdinRead = false
    const ctx = this.context as ArgParserContext

    const pushValue = (value: unknown, token?: ArgToken): void => {
      argv.push({position: token ? (this.argTokenPositions.get(token) ?? -1) : -1, value})
    }

    const parseArgInput = async (name: string, arg: Arg<unknown>, input: string, token?: ArgToken): Promise<void> => {
      if (arg.options && !arg.options.includes(input)) {
        throw new ArgInvalidOptionError(arg, input)
      }

      // Copy the token so custom parsers can't mutate `raw`, and name the arg actually being parsed.
      ctx.token = token ? {...token, arg: name} : {arg: name, input, type: 'arg'}
      const parsed = await arg.parse(input, ctx, arg)
      pushValue(parsed, token)
      args[name] = parsed
    }

    const applyDefault = async (name: string, arg: Arg<unknown>): Promise<void> => {
      if (args[name] !== undefined) return
      if (!arg.default && arg.default !== false) return
      const value = typeof arg.default === 'function' ? await arg.default() : arg.default
      if (Array.isArray(value)) {
        for (const v of value) pushValue(v)
      } else {
        pushValue(value)
      }

      args[name] = value
    }

    const tryStdin = async (name: string, arg: Arg<unknown>): Promise<void> => {
      if (arg.ignoreStdin || isStdinRead) return
      let stdin = await readStdin()
      isStdinRead = true
      if (!stdin) return
      stdin = stdin.trim()
      await parseArgInput(name, arg, stdin)
    }

    const argEntries = Object.entries(this.input.args)
    const variadicIndex = argEntries.findIndex(([, arg]) => arg.multiple)

    if (variadicIndex === -1) {
      for (const [name, arg] of argEntries) {
        const token = tokens.find((t) => t.arg === name)

        await (token ? parseArgInput(name, arg, token.input, token) : tryStdin(name, arg))
        await applyDefault(name, arg)
      }

      // Append unmatched tokens to argv (for strict: false)
      for (const token of tokens) {
        if (args[token.arg] !== undefined) continue
        pushValue(token.input, token)
      }
    } else {
      const tokenQueue = [...tokens]

      // Consume pre-variadic args from the front
      for (let i = 0; i < variadicIndex; i++) {
        const [name, arg] = argEntries[i]
        const token = tokenQueue.shift()
        await (token === undefined ? tryStdin(name, arg) : parseArgInput(name, arg, token.input, token))
        await applyDefault(name, arg)
      }

      // Consume post-variadic args from the back
      const postVariadicParsing: Array<{arg: Arg<unknown>; input: string; name: string; token: ArgToken}> = []
      for (let i = argEntries.length - 1; i > variadicIndex; i--) {
        const [name, arg] = argEntries[i]
        const token = tokenQueue.pop()
        if (token !== undefined) {
          postVariadicParsing.unshift({arg, input: token.input, name, token})
        }
      }

      // Everything remaining goes to the variadic arg
      const [variadicName, variadicArg] = argEntries[variadicIndex]
      if (tokenQueue.length > 0) {
        const parsedValues: unknown[] = []
        for (const token of tokenQueue) {
          await parseArgInput(variadicName, variadicArg, token.input, token)
          parsedValues.push(args[variadicName])
        }

        args[variadicName] = parsedValues
      }

      for (const {arg, input, name, token} of postVariadicParsing) {
        await parseArgInput(name, arg, input, token)
      }

      // Apply defaults for any args that didn't receive values
      await applyDefault(variadicName, variadicArg)
      for (let i = variadicIndex + 1; i < argEntries.length; i++) {
        const [name, arg] = argEntries[i]
        await applyDefault(name, arg)
      }
    }

    return {args, argv}
  }

  private _debugInput() {
    debug('input: %s', this.argv.join(' '))
    const args = Object.keys(this.input.args)
    if (args.length > 0) {
      debug('available args: %s', args.join(' '))
    }

    if (Object.keys(this.input.flags).length === 0) return
    debug(
      'available flags: %s',
      Object.keys(this.input.flags)
        .map((f) => `--${f}`)
        .join(' '),
    )
  }

  private _debugOutput(args: any, flags: any, argv: any) {
    if (argv.length > 0) {
      debug('argv: %o', argv)
    }

    if (Object.keys(args).length > 0) {
      debug('args: %o', args)
    }

    if (Object.keys(flags).length > 0) {
      debug('flags: %o', flags)
    }
  }

  private async _flags(): Promise<{
    flags: TFlags & BFlags & {json: boolean | undefined}
    metadata: Metadata
  }> {
    type ValueFunction = (fws: FlagWithStrategy, flags?: Record<string, string>) => Promise<any>

    const parseFlagOrThrowError = async (
      input: any,
      flag: BooleanFlag<any> | OptionFlag<any>,
      context: ParserContext | undefined,
      token?: FlagToken,
    ) => {
      if (!flag.parse) return input

      const ctx = {
        ...context,
        error: context?.error,
        exit: context?.exit,
        jsonEnabled: context?.jsonEnabled,
        log: context?.log,
        logToStderr: context?.logToStderr,
        token,
        warn: context?.warn,
      } as FlagParserContext

      try {
        if (flag.type === 'boolean') {
          return await flag.parse(input, ctx, flag)
        }

        return await flag.parse(input, ctx, flag)
      } catch (error: any) {
        error.message = `Parsing --${flag.name} \n\t${error.message}\nSee more help with --help`
        if (Cache.getInstance().get('exitCodes')?.failedFlagParsing)
          error.oclif = {exit: Cache.getInstance().get('exitCodes')?.failedFlagParsing}
        throw error
      }
    }

    /* Could add a valueFunction (if there is a value/env/default) and could metadata.
     *  Value function can be resolved later.
     */
    const addValueFunction = (fws: FlagWithStrategy): FlagWithStrategy => {
      const tokenLength = fws.tokens?.length
      // user provided some input
      if (tokenLength) {
        // boolean
        if (fws.inputFlag.flag.type === 'boolean' && last(fws.tokens)?.input) {
          const doesNotContainNegation = (i: FlagWithStrategy) => {
            const possibleNegations = [i.inputFlag.name, ...(i.inputFlag.flag.aliases ?? [])].map(
              (n) => `${NEGATION}${n}`,
            )
            const input = last(i.tokens)?.input
            if (!input) return true
            return !possibleNegations.includes(input)
          }

          return {
            ...fws,
            valueFunction: async (i) =>
              parseFlagOrThrowError(doesNotContainNegation(i), i.inputFlag.flag, this.context, last(i.tokens)),
          }
        }

        // multiple with custom delimiter
        if (fws.inputFlag.flag.type === 'option' && fws.inputFlag.flag.delimiter && fws.inputFlag.flag.multiple) {
          // regex that will identify unescaped delimiters
          const makeDelimiter = (delimiter: string) => new RegExp(String.raw`(?<!\\)${delimiter}`)
          return {
            ...fws,
            valueFunction: async (i) =>
              (
                await Promise.all(
                  (i.tokens ?? [])
                    .flatMap((token) =>
                      token.input.split(makeDelimiter((i.inputFlag.flag as OptionFlag<any>).delimiter ?? ',')),
                    )
                    // trim, and remove surrounding doubleQuotes (which would hav been needed if the elements contain spaces)
                    .map((v) =>
                      v
                        .trim()
                        // remove escaped characters from delimiter
                        // example: --opt="a\,b,c" -> ["a,b", "c"]
                        .replaceAll(
                          new RegExp(`\\\\${(i.inputFlag.flag as OptionFlag<any>).delimiter}`, 'g'),
                          (i.inputFlag.flag as OptionFlag<any>).delimiter ?? ',',
                        )
                        .replace(/^"(.*)"$/, '$1')
                        .replace(/^'(.*)'$/, '$1'),
                    )
                    .map(async (v) =>
                      parseFlagOrThrowError(v, i.inputFlag.flag, this.context, {
                        ...last(i.tokens)!,
                        input: v,
                      }),
                    ),
                )
              ).map((v) => validateOptions(i.inputFlag.flag as OptionFlag<any>, v)),
          }
        }

        // multiple in the oclif-core style
        if (fws.inputFlag.flag.type === 'option' && fws.inputFlag.flag.multiple) {
          return {
            ...fws,
            valueFunction: async (i: FlagWithStrategy) =>
              Promise.all(
                (fws.tokens ?? []).map(async (token) =>
                  parseFlagOrThrowError(
                    validateOptions(i.inputFlag.flag as OptionFlag<any>, token.input),
                    i.inputFlag.flag,
                    this.context,
                    token,
                  ),
                ),
              ),
          }
        }

        // simple option flag
        if (fws.inputFlag.flag.type === 'option') {
          return {
            ...fws,
            valueFunction: async (i: FlagWithStrategy) =>
              parseFlagOrThrowError(
                validateOptions(i.inputFlag.flag as OptionFlag<any>, last(fws.tokens)?.input!),
                i.inputFlag.flag,
                this.context,
                last(fws.tokens),
              ),
          }
        }
      }

      // no input: env flags
      if (fws.inputFlag.flag.env && process.env[fws.inputFlag.flag.env]) {
        const valueFromEnv = process.env[fws.inputFlag.flag.env]
        if (fws.inputFlag.flag.type === 'option' && valueFromEnv) {
          return {
            ...fws,
            valueFunction: async (i: FlagWithStrategy) => {
              const flag = i.inputFlag.flag as OptionFlag<any>
              const parseValue = async (value: string) =>
                parseFlagOrThrowError(validateOptions(flag, value), flag, this.context)
              if (!flag.multiple) return parseValue(valueFromEnv)
              // A multiple flag resolves to an array, also when it comes from the
              // environment. Split on the delimiter, as on the command line.
              const values = flag.delimiter
                ? valueFromEnv.split(flag.delimiter).map((value) => value.trim())
                : [valueFromEnv]
              return Promise.all(values.map(async (value) => parseValue(value)))
            },
          }
        }

        if (fws.inputFlag.flag.type === 'boolean') {
          return {
            ...fws,
            valueFunction: async (i: FlagWithStrategy) => isTruthy(process.env[i.inputFlag.flag.env!] ?? 'false'),
          }
        }
      }

      // no input, but flag has default value
      // eslint-disable-next-line no-constant-binary-expression, valid-typeof
      if (typeof fws.inputFlag.flag.default !== undefined) {
        return {
          ...fws,
          metadata: {setFromDefault: true},
          valueFunction:
            typeof fws.inputFlag.flag.default === 'function'
              ? (i: FlagWithStrategy, allFlags = {}) =>
                  fws.inputFlag.flag.default({flags: allFlags, options: i.inputFlag.flag})
              : async () => fws.inputFlag.flag.default,
        }
      }

      // base case (no value function)
      return fws
    }

    const addHelpFunction = (fws: FlagWithStrategy): FlagWithStrategy => {
      if (fws.inputFlag.flag.type === 'option' && fws.inputFlag.flag.defaultHelp) {
        return {
          ...fws,
          helpFunction:
            typeof fws.inputFlag.flag.defaultHelp === 'function'
              ? (i: FlagWithStrategy, flags: Record<string, string>, ...context) =>
                  // @ts-expect-error flag type isn't specific enough to know defaultHelp will definitely be there
                  i.inputFlag.flag.defaultHelp({flags, options: i.inputFlag}, ...context)
              : // @ts-expect-error flag type isn't specific enough to know defaultHelp will definitely be there
                (i: FlagWithStrategy) => i.inputFlag.flag.defaultHelp,
        }
      }

      return fws
    }

    const addDefaultHelp = async (fwsArray: FlagWithStrategy[]): Promise<FlagWithStrategy[]> => {
      const valueReferenceForHelp = fwsArrayToObject(flagsWithAllValues.filter((fws) => !fws.metadata?.setFromDefault))
      return Promise.all(
        fwsArray.map(async (fws) => {
          try {
            if (fws.helpFunction) {
              return {
                ...fws,
                metadata: {
                  ...fws.metadata,
                  defaultHelp: await fws.helpFunction?.(fws, valueReferenceForHelp, this.context),
                },
              }
            }
          } catch {
            // no-op
          }

          return fws
        }),
      )
    }

    const fwsArrayToObject = (fwsArray: FlagWithStrategy[]) =>
      Object.fromEntries(
        fwsArray.filter((fws) => fws.value !== undefined).map((fws) => [fws.inputFlag.name, fws.value]),
      ) as TFlags & BFlags & {json: boolean | undefined}

    type FlagWithStrategy = {
      helpFunction?: (
        fws: FlagWithStrategy,
        flags: Record<string, string>,
        ...args: any
      ) => Promise<string | undefined> | undefined
      inputFlag: {
        flag: Flag<any>
        name: string
      }
      metadata?: MetadataFlag | undefined
      tokens?: FlagToken[] | undefined
      value?: any | undefined
      valueFunction?: ValueFunction | undefined
    }

    const flagTokenMap = this.mapAndValidateFlags()
    const flagsWithValues = await Promise.all(
      Object.entries(this.input.flags)
        // we check them if they have a token, or might have env, default, or defaultHelp.  Also include booleans so they get their default value
        .filter(
          ([name, flag]) =>
            flag.type === 'boolean' ||
            flag.env ||
            flag.default !== undefined ||
            'defaultHelp' in flag ||
            flagTokenMap.has(name),
        )
        // match each possible flag to its token, if there is one
        .map(([name, flag]): FlagWithStrategy => ({inputFlag: {flag, name}, tokens: flagTokenMap.get(name)}))
        .map((fws) => addValueFunction(fws))
        .filter((fws) => fws.valueFunction !== undefined)
        .map((fws) => addHelpFunction(fws))
        // we can't apply the default values until all the other flags are resolved because `flag.default` can reference other flags
        .map(async (fws) => (fws.metadata?.setFromDefault ? fws : {...fws, value: await fws.valueFunction?.(fws)})),
    )

    const valueReference = fwsArrayToObject(flagsWithValues.filter((fws) => !fws.metadata?.setFromDefault))

    const flagsWithAllValues = await Promise.all(
      flagsWithValues.map(async (fws) =>
        fws.metadata?.setFromDefault ? {...fws, value: await fws.valueFunction?.(fws, valueReference)} : fws,
      ),
    )

    const finalFlags = flagsWithAllValues.some((fws) => typeof fws.helpFunction === 'function')
      ? await addDefaultHelp(flagsWithAllValues)
      : flagsWithAllValues

    return {
      flags: fwsArrayToObject(finalFlags),
      metadata: {
        flags: Object.fromEntries(
          finalFlags.filter((fws) => fws.metadata).map((fws) => [fws.inputFlag.name, fws.metadata!]),
        ),
      },
    }
  }

  private _setNames() {
    for (const [k, value] of Object.entries(this.input.flags)) {
      value.name = k
    }

    for (const [k, value] of Object.entries(this.input.args)) {
      value.name = k
    }
  }

  private findFlag(arg: string): {isLong: boolean; name?: string | undefined} {
    const isLong = arg.startsWith('--')
    const isShort = isLong ? false : arg.startsWith('-')
    const name = isLong ? this.findLongFlag(arg) : isShort ? this.findShortFlag(arg) : undefined
    return {isLong, name}
  }

  private findLongFlag(arg: string): string | undefined {
    const name = arg.slice(2)
    if (this.input.flags[name]) {
      return name
    }

    if (this.flagAliases[name]) {
      return this.flagAliases[name].name
    }

    if (arg.startsWith(NEGATION)) {
      const flag = this.booleanFlags[arg.slice(NEGATION.length)]
      if (flag && flag.allowNo) return flag.name

      const flagAlias = this.flagAliases[arg.slice(NEGATION.length)]
      if (flagAlias && flagAlias.type === 'boolean' && flagAlias.allowNo) {
        return flagAlias.name
      }
    }
  }

  private findShortFlag([_, char]: string): string | undefined {
    if (this.flagAliases[char]) {
      return this.flagAliases[char].name
    }

    return Object.keys(this.input.flags).find(
      (k) => this.input.flags[k].char === char && char !== undefined && this.input.flags[k].char !== undefined,
    )
  }

  private mapAndValidateFlags(): Map<string, FlagToken[]> {
    const flagTokenMap = new Map<string, FlagToken[]>()
    for (const token of this.raw.filter((o) => o.type === 'flag')) {
      // fail fast if there are any invalid flags
      if (!(token.flag in this.input.flags)) {
        throw new CLIError(`Unexpected flag ${token.flag}`)
      }

      const existing = flagTokenMap.get(token.flag) ?? []
      flagTokenMap.set(token.flag, [...existing, token])
    }

    return flagTokenMap
  }
}
