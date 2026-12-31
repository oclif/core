import ansis from 'ansis'
import {assert, config, expect} from 'chai'
import * as fs from 'node:fs'
import {URL} from 'node:url'
import sinon from 'sinon'

import {Args, Flags} from '../../src'
import {CLIError} from '../../src/errors'
import {type FlagDefault} from '../../src/interfaces/parser'
import {parse} from '../../src/parser'
import * as parser from '../../src/parser/parse'

config.truncateThreshold = 0

describe('parse', () => {
  it('--bool', async () => {
    const out = await parse(['--bool'], {
      flags: {
        bool: Flags.boolean(),
      },
    })
    expect(out).to.deep.include({flags: {bool: true}})
  })

  describe('undefined flags', () => {
    it('omits undefined flags when no flags', async () => {
      const out = await parse([], {
        flags: {
          bool: Flags.boolean(),
        },
      })
      expect(out.flags).to.deep.equal({})
    })

    it('omits undefined flags when some flags exist', async () => {
      const out = await parse(['--bool', '--str', 'k'], {
        flags: {
          bool: Flags.boolean(),
          bool2: Flags.boolean(),
          str: Flags.string(),
          str2: Flags.string(),
        },
      })
      expect(out.flags).to.deep.equal({bool: true, str: 'k'})
    })
  })

  it('arg1', async () => {
    const out = await parse(['arg1'], {
      args: {foo: Args.string()},
    })
    expect(out.argv).to.deep.equal(['arg1'])
    expect(out.args).to.deep.equal({foo: 'arg1'})
  })

  it('arg1 arg2', async () => {
    const out = await parse(['arg1', 'arg2'], {
      args: {foo: Args.string(), bar: Args.string()},
    })
    expect(out.argv).to.deep.equal(['arg1', 'arg2'])
    expect(out.args).to.deep.equal({foo: 'arg1', bar: 'arg2'})
  })

  it('should throw if unexpected argument is provided', async () => {
    try {
      await parse(['arg1'], {})
      expect.fail('should have thrown')
    } catch (error) {
      const err = error as CLIError
      expect(err.message).to.include('Unexpected argument: arg1')
    }
  })

  describe('output: array', () => {
    it('--bool', async () => {
      const out = await parse(['--bool'], {
        flags: {
          bool: Flags.boolean(),
        },
      })
      expect(out.raw[0]).to.deep.include({flag: 'bool'})
    })

    it('arg1', async () => {
      const out = await parse(['arg1'], {
        args: {foo: Args.string()},
      })
      expect(out.raw[0]).to.have.property('input', 'arg1')
    })

    it('parses args and flags', async () => {
      const out = await parse(['foo', '--myflag', 'bar', 'baz'], {
        args: {myarg: Args.string(), myarg2: Args.string()},
        flags: {myflag: Flags.string()},
      })
      expect(out.argv[0]).to.equal('foo')
      expect(out.argv[1]).to.equal('baz')
      expect(out.flags.myflag).to.equal('bar')
    })

    describe('flags', () => {
      it('parses flags', async () => {
        const out = await parse(['--myflag', '--myflag2'], {
          flags: {myflag: Flags.boolean(), myflag2: Flags.boolean()},
        })
        expect(Boolean(out.flags.myflag)).to.equal(true)
        expect(Boolean(out.flags.myflag2)).to.equal(true)
      })

      it("doesn' throw if defaultHelp func fails", async () => {
        const out = await parse(['--foo', 'baz'], {
          flags: {
            foo: Flags.custom({
              async defaultHelp() {
                throw new Error('failed to get default help value')
              },
            })(),
          },
        })
        expect(out.flags.foo).to.equal('baz')
      })

      it("doesn't throw when 2nd char in value matches a flag char", async () => {
        const out = await parse(['--myflag', 'Ishikawa', '-s', 'value'], {
          flags: {myflag: Flags.string(), second: Flags.string({char: 's'})},
        })
        expect(out.flags.myflag).to.equal('Ishikawa')
        expect(out.flags.second).to.equal('value')
      })

      it("doesn't throw when an unprefixed flag value contains a flag name", async () => {
        const out = await parse(['--myflag', 'a-second-place-finish', '-s', 'value'], {
          flags: {myflag: Flags.string(), second: Flags.string({char: 's'})},
        })
        expect(out.flags.myflag).to.equal('a-second-place-finish')
        expect(out.flags.second).to.equal('value')
      })

      it('throws error when no value provided to required flag', async () => {
        try {
          await parse(['--myflag', '--second', 'value'], {
            flags: {myflag: Flags.string({required: true}), second: Flags.string()},
          })
          assert.fail('should have thrown')
        } catch (error) {
          expect((error as CLIError).message).to.include('Flag --myflag expects a value')
        }
      })

      it('throws error when no value provided to required flag with options', async () => {
        try {
          await parse(['--myflag', '--second', 'value'], {
            flags: {
              myflag: Flags.string({
                required: true,
                options: ['a', 'b'],
              }),
              second: Flags.string(),
            },
          })
          assert.fail('should have thrown')
        } catch (error) {
          expect((error as CLIError).message).to.include('Flag --myflag expects one of these values: a, b')
        }
      })

      it('throws error when no value provided to required flag before a short char flag', async () => {
        try {
          await parse(['--myflag', '-s', 'value'], {
            flags: {myflag: Flags.string({required: true}), second: Flags.string({char: 's'})},
          })
          assert.fail('should have thrown')
        } catch (error) {
          expect((error as CLIError).message).to.include('Flag --myflag expects a value')
        }
      })

      it("doesn't throw when boolean flag passed", async () => {
        const out = await parse(['--myflag', '--second', 'value'], {
          flags: {myflag: Flags.boolean(), second: Flags.string()},
        })
        expect(out.flags.myflag).to.be.true
        expect(out.flags.second).to.equal('value')
      })

      it("doesn't throw when negative number passed", async () => {
        const out = await parse(['--myflag', '-s', '-9'], {
          flags: {myflag: Flags.boolean(), second: Flags.integer({char: 's'})},
        })
        expect(out.flags.myflag).to.be.true
        expect(out.flags.second).to.equal(-9)
      })

      it("doesn't throw when boolean short char is passed", async () => {
        const out = await parse(['--myflag', '-s', 'value'], {
          flags: {myflag: Flags.boolean(), second: Flags.string({char: 's'})},
        })
        expect(out.flags.myflag).to.be.true
        expect(out.flags.second).to.equal('value')
      })

      it("doesn't throw when  short char is passed as a string value", async () => {
        const out = await parse(['--myflag', "'-s'", '-s', 'value'], {
          flags: {myflag: Flags.string(), second: Flags.string({char: 's'})},
        })
        expect(out.flags.myflag).to.equal("'-s'")
        expect(out.flags.second).to.equal('value')
      })

      it('parses short flags', async () => {
        const out = await parse(['-mf'], {
          flags: {
            force: Flags.boolean({char: 'f'}),
            myflag: Flags.boolean({char: 'm'}),
          },
        })
        expect(Boolean(out.flags.myflag)).to.equal(true)
        expect(Boolean(out.flags.force)).to.equal(true)
      })
    })

    it('parses flag value with "=" to separate', async () => {
      const out = await parse(['--myflag=foo'], {
        flags: {
          myflag: Flags.string({char: 'm'}),
        },
      })
      expect(out.flags).to.deep.equal({myflag: 'foo'})
    })

    it('parses flag value with "=" in value', async () => {
      const out = await parse(['--myflag', '=foo'], {
        flags: {
          myflag: Flags.string({char: 'm'}),
        },
      })
      expect(out.flags).to.deep.equal({myflag: '=foo'})
    })

    it('parses short flag value with "="', async () => {
      const out = await parse(['-m=foo'], {
        flags: {
          myflag: Flags.string({char: 'm'}),
        },
      })
      expect(out.flags).to.deep.equal({myflag: 'foo'})
    })

    it('parses value of ""', async () => {
      const out = await parse(['-m', ''], {
        flags: {
          myflag: Flags.string({char: 'm'}),
        },
      })
      expect(out.flags).to.deep.equal({myflag: ''})
    })

    it('requires required flag', async () => {
      let message = ''
      try {
        await parse([], {
          flags: {
            myflag: Flags.string({
              description: 'flag description',
              required: true,
            }),
          },
        })
      } catch (error: any) {
        message = ansis.strip(error.message)
      }

      expect(message).to.include('Missing required flag myflag')
    })

    it('removes flags from argv', async () => {
      const out = await parse(['--myflag', 'bar', 'foo'], {
        args: {myarg: Args.string()},
        flags: {myflag: Flags.string()},
      })
      expect(out.flags).to.deep.equal({myflag: 'bar'})
      expect(out.argv).to.deep.equal(['foo'])
    })

    describe('args', () => {
      it('requires required args with names', async () => {
        let message = ''
        try {
          await parse(['arg1'], {
            args: {
              arg1: Args.string({required: true}),
              arg2: Args.string({required: true, description: 'arg2 desc', options: ['a', 'b']}),
              arg3: Args.string({required: true, description: 'arg3 desc'}),
            },
          })
        } catch (error: any) {
          message = error.message
        }

        expect(message).to.include(`Missing 2 required args:
arg2  (a|b) arg2 desc
arg3  arg3 desc
See more help with --help`)
      })

      it('warns about having one flag with multiple values when missing an arg', async () => {
        let message = ''
        try {
          await parse(['--flag1', 'val1', 'arg1'], {
            args: {
              arg1: Args.string({required: true, description: 'arg1 desc'}),
            },
            flags: {
              flag1: Flags.string({multiple: true}),
            },
          })
        } catch (error: any) {
          message = error.message
        }

        expect(message).to.include(`Missing 1 required arg:
arg1  arg1 desc

Note: --flag1 allows multiple values. Because of this you need to provide all arguments before providing that flag.
Alternatively, you can use "--" to signify the end of the flags and the beginning of arguments.
See more help with --help`)
      })

      it('warns about having many flags with multiple values when missing an arg', async () => {
        let message = ''
        try {
          await parse(['--flag1', 'val1', '--flag2', 'val1', 'val2', 'arg1'], {
            args: {
              arg1: Args.string({required: true, description: 'arg1 desc'}),
            },
            flags: {
              flag1: Flags.string({multiple: true}),
              flag2: Flags.string({multiple: true}),
            },
          })
        } catch (error: any) {
          message = error.message
        }

        expect(message).to.include(`Missing 1 required arg:
arg1  arg1 desc

Note: --flag1, --flag2 allow multiple values. Because of this you need to provide all arguments before providing those flags.
Alternatively, you can use "--" to signify the end of the flags and the beginning of arguments.
See more help with --help`)
      })

      it('too many args', async () => {
        let message = ''
        try {
          await parse(['arg1', 'arg2'], {
            args: {
              arg1: Args.string({required: true}),
            },
          })
        } catch (error: any) {
          message = error.message
        }

        expect(message).to.include('Unexpected argument: arg2')
      })

      it('parses args', async () => {
        const out = await parse(['foo', 'bar'], {
          args: {myarg: Args.string(), myarg2: Args.string()},
        })
        expect(out.argv).to.deep.equal(['foo', 'bar'])
      })

      it('skips optional args', async () => {
        const out = await parse(['foo'], {
          args: {myarg: Args.string(), myarg2: Args.string()},
        })
        expect(out.argv).to.deep.equal(['foo'])
      })

      it('skips non-required args', async () => {
        const out = await parse(['foo'], {
          args: {myarg: Args.string(), myarg2: Args.string()},
        })
        expect(out.argv).to.deep.equal(['foo'])
      })

      it('throws an error when parsing a non-existent flag', async () => {
        try {
          await parse(['arg', '--foo'], {
            args: {
              myArg: Args.string(),
            },
          })
          assert.fail('should have thrown')
        } catch (error) {
          const err = error as Error
          expect(err.message).to.include('Nonexistent flag: --foo')
        }
      })

      it('parses negative number arg', async () => {
        const out = await parse(['-119.1949853', '34.14986578'], {
          args: {longitude: Args.string(), latitude: Args.string()},
        })
        expect(out.argv).to.deep.equal(['-119.1949853', '34.14986578'])
      })

      it('parses - as an arg', async () => {
        const out = await parse(['-'], {
          args: {myarg: Args.string()},
        })
        expect(out.argv).to.deep.equal(['-'])
      })
    })

    describe('args - no args passed in, with defaults', () => {
      it('two args: only first is required, only second has a default', async () => {
        let message = ''
        try {
          await parse([], {
            args: {
              arg1: Args.string({required: true}),
              arg2: Args.string({required: false, default: 'some_default'}),
            },
          })
        } catch (error: any) {
          message = error.message
        }

        expect(message).to.include(`Missing 1 required arg:
arg1
See more help with --help`)
      })

      it('two args: only first is required, only first has a default', async () => {
        await parse([], {
          args: {
            arg1: Args.string({required: true, default: 'my_default'}),
            arg2: Args.string({required: false}),
          },
        })
        // won't reach here if thrown
        expect(() => {}).to.not.throw()
      })

      it('two args: both have a default, only first is required', async () => {
        await parse([], {
          args: {
            arg1: Args.string({required: true, default: 'my_default'}),
            arg2: Args.string({required: false, default: 'some_default'}),
          },
        })
        // won't reach here if thrown
        expect(() => {}).to.not.throw()
      })
    })

    describe('optional args should always be after required args', () => {
      it('required arg after optional arg', async () => {
        let message = ''
        try {
          await parse([], {
            args: {
              arg1: Args.string({required: false}),
              arg2: Args.string({required: true, default: 'some_default'}),
            },
          })
        } catch (error: any) {
          message = error.message
        }

        expect(message).to.include(`Invalid argument spec:
arg1 (optional)
arg2 (required)
See more help with --help`)
      })

      it('required arg after multiple optional args', async () => {
        let message = ''
        try {
          await parse([], {
            args: {
              arg1: Args.string({required: false}),
              arg2: Args.string({required: false, default: 'my_default'}),
              arg3: Args.string({required: false}),
              arg4: Args.string({required: true}),
            },
          })
        } catch (error: any) {
          message = error.message
        }

        expect(message).to.include(`Invalid argument spec:
arg1 (optional)
arg2 (optional)
arg3 (optional)
arg4 (required)
See more help with --help`)
      })
    })

    describe('multiple flags', () => {
      it('parses multiple flags', async () => {
        const out = await parse(['--bar', 'a', '--bar=b', '--foo=c', '--baz=d'], {
          flags: {
            foo: Flags.string(),
            bar: Flags.string({multiple: true, required: true}),
            baz: Flags.string({required: true}),
          },
        })
        expect(out.flags.foo!.toUpperCase()).to.equal('C')
        expect(out.flags.baz.toUpperCase()).to.equal('D')
        expect(out.flags.bar.join('|')).to.equal('a|b')
      })

      it('parses multiple flags on custom flags', async () => {
        const out = await parse(['--foo', 'a', '--foo=b'], {
          flags: {
            foo: Flags.custom({multiple: true, parse: async (i) => i})(),
          },
        })
        expect(out.flags).to.deep.include({foo: ['a', 'b']})
      })

      it(`parses single flag starting with with escape char`, async () => {
        const out = await parse(['--foo', String.raw`\file:foo`], {
          flags: {
            foo: Flags.custom({multiple: true})(),
          },
        })
        expect(out.flags).to.deep.include({foo: [String.raw`\file:foo`]})
      })

      it('parses multiple space-delimited flags', async () => {
        const out = await parse(['--foo', 'a', 'b', 'c'], {
          flags: {foo: Flags.string({multiple: true})},
        })
        expect(out.flags).to.deep.include({foo: ['a', 'b', 'c']})
      })

      it(`parses multiple space-delimited flags ending with with escape char`, async () => {
        const out = await parse(['--foo', 'c:\\', 'd:\\'], {
          flags: {foo: Flags.string({multiple: true})},
        })
        expect(out.flags).to.deep.include({foo: ['c:\\', 'd:\\']})
      })

      it(`parses multiple space-delimited flags ending with with escape char`, async () => {
        const out = await parse(['--foo', 'c:\\', 'd:\\'], {
          flags: {foo: Flags.string({multiple: true})},
        })
        expect(out.flags).to.deep.include({foo: ['c:\\', 'd:\\']})
      })

      it('allowed options on multiple', async () => {
        const out = await parse(['--foo', 'a', '--foo=b'], {
          flags: {
            foo: Flags.string({multiple: true, parse: async (i) => i, options: ['a', 'b']}),
          },
        })
        expect(out.flags).to.deep.include({foo: ['a', 'b']})
      })

      it('one of allowed options on multiple', async () => {
        const out = await parse(['--foo', 'a'], {
          flags: {
            foo: Flags.string({multiple: true, options: ['a', 'b']}),
          },
        })
        expect(out.flags).to.deep.include({foo: ['a']})
      })

      it('throws if non-allowed options on multiple', async () => {
        try {
          await parse(['--foo', 'a', '--foo=c'], {
            flags: {
              foo: Flags.string({multiple: true, options: ['a', 'b']}),
            },
          })
        } catch (error: any) {
          expect(error.message).to.include('Expected --foo=c to be one of: a, b')
        }
      })

      describe('comma delimiter', () => {
        it('basic', async () => {
          const out = await parse(['--foo', 'a,b'], {
            flags: {
              foo: Flags.string({multiple: true, delimiter: ','}),
            },
          })
          expect(out.flags).to.deep.include({foo: ['a', 'b']})
        })

        it('preserves non-exterior double quotes (single and pairs)', async () => {
          const out = await parse(['--foo', 'a,",b,hi"yo"'], {
            flags: {
              foo: Flags.string({multiple: true, delimiter: ','}),
            },
          })
          expect(out.flags).to.deep.include({foo: ['a', '"', 'b', 'hi"yo"']})
        })

        it('preserves non-exterior single quotes (single and pairs)', async () => {
          const out = await parse(['--foo', "a,',b,hi'yo'"], {
            flags: {
              foo: Flags.string({multiple: true, delimiter: ','}),
            },
          })
          expect(out.flags).to.deep.include({foo: ['a', "'", 'b', "hi'yo'"]})
        })

        it('with spaces inside double quotes', async () => {
          const out = await parse(['--foo', '"a a","b b"'], {
            flags: {
              foo: Flags.string({multiple: true, delimiter: ','}),
            },
          })
          expect(out.flags).to.deep.include({foo: ['a a', 'b b']})
        })

        it('with spaces inside single quotes', async () => {
          const out = await parse(['--foo', "'a a','b b'"], {
            flags: {
              foo: Flags.string({multiple: true, delimiter: ','}),
            },
          })
          expect(out.flags).to.deep.include({foo: ['a a', 'b b']})
        })

        it('with options', async () => {
          const out = await parse(['--foo', 'a,b'], {
            flags: {
              foo: Flags.string({multiple: true, delimiter: ',', options: ['a', 'b']}),
            },
          })
          expect(out.flags).to.deep.include({foo: ['a', 'b']})
        })

        it('throws if non-allowed options on multiple', async () => {
          try {
            await parse(['--foo', 'a,c'], {
              flags: {
                foo: Flags.string({multiple: true, options: ['a', 'b']}),
              },
            })
          } catch (error: any) {
            expect(error.message).to.include('Expected --foo=a,c to be one of: a, b')
          }
        })

        it('with options and double quotes with spaces', async () => {
          const out = await parse(['--foo', '"a a","b b"'], {
            flags: {
              foo: Flags.string({multiple: true, delimiter: ',', options: ['a a', 'b b']}),
            },
          })
          expect(out.flags).to.deep.include({foo: ['a a', 'b b']})
        })

        it('with options and single quotes with spaces', async () => {
          const out = await parse(['--foo', "'a a','b b'"], {
            flags: {
              foo: Flags.string({multiple: true, delimiter: ',', options: ['a a', 'b b']}),
            },
          })
          expect(out.flags).to.deep.include({foo: ['a a', 'b b']})
        })

        it('throws if non-allowed with options and double quotes with spaces', async () => {
          try {
            await parse(['--foo', '"a a","b c"'], {
              flags: {
                foo: Flags.string({multiple: true, delimiter: ',', options: ['a a', 'b b']}),
              },
            })
          } catch (error: any) {
            expect(error.message).to.include('Expected --foo=b c to be one of: a a, b b')
          }
        })

        it('throws if non-allowed with options and single quotes with spaces', async () => {
          try {
            await parse(['--foo', "'a a','b c'"], {
              flags: {
                foo: Flags.string({multiple: true, delimiter: ',', options: ['a a', 'b b']}),
              },
            })
          } catch (error: any) {
            expect(error.message).to.include('Expected --foo=b c to be one of: a a, b b')
          }
        })

        it('retains escape char without delimiter', async () => {
          const out = await parse(['--foo', 'a\\'], {
            flags: {
              foo: Flags.string({multiple: true, delimiter: ','}),
            },
          })
          expect(out.flags).to.deep.include({foo: ['a\\']})
        })

        it('does not split on escaped delimiter', async () => {
          const out = await parse(['--foo', String.raw`a\,b,c`], {
            flags: {
              foo: Flags.string({multiple: true, delimiter: ','}),
            },
          })
          expect(out.flags).to.deep.include({foo: ['a,b', 'c']})
        })

        it('escapes with multiple invocation', async () => {
          const out = await parse(['--foo', String.raw`a\,b`, '--foo', 'b'], {
            flags: {
              foo: Flags.string({multiple: true, delimiter: ','}),
            },
          })
          expect(out.flags).to.deep.include({foo: ['a,b', 'b']})
        })

        it('comma-escaped stringified json', async () => {
          const val = String.raw`{"a":"b"\,"c":"d"}`
          const expected = '{"a":"b","c":"d"}'
          const out = await parse(['--foo', val], {
            flags: {
              foo: Flags.string({multiple: true, delimiter: ','}),
            },
          })
          expect(out.flags).to.deep.include({foo: [expected]})
        })
      })
    })

    describe('multiple flags with single value', () => {
      it('parses multiple flags with single value', async () => {
        const out = await parse(['--bar', 'a', 'b', '--bar=c', '--baz=d', 'e'], {
          args: {argOne: Args.string()},
          flags: {
            bar: Flags.string({multiple: true, multipleNonGreedy: true}),
            baz: Flags.string({multiple: true}),
          },
        })
        expect(out.flags.baz?.join('|')).to.equal('d|e')
        expect(out.flags.bar?.join('|')).to.equal('a|c')
        expect(out.args).to.deep.equal({argOne: 'b'})
      })

      it('parses multiple flags with single value multiple args', async () => {
        const out = await parse(['c', '--bar', 'a', 'b'], {
          args: {argOne: Args.string(), argTwo: Args.string()},
          flags: {
            bar: Flags.string({multiple: true, multipleNonGreedy: true}),
          },
        })
        expect(out.flags.bar?.join('|')).to.equal('a')
        expect(out.args).to.deep.equal({argOne: 'c', argTwo: 'b'})
      })

      it('fails to parse with single value and no args option', async () => {
        let message = ''

        try {
          await parse(['--bar', 'a', 'b'], {
            flags: {
              bar: Flags.string({multiple: true, multipleNonGreedy: true}),
            },
          })
        } catch (error: any) {
          message = error.message
        }

        expect(message).to.include('Unexpected argument: b')
      })
    })

    describe('strict: false', () => {
      it('skips flag parsing after "--"', async () => {
        const out = await parse(['foo', 'bar', '--', '--myflag'], {
          args: {argOne: Args.string()},
          flags: {myflag: Flags.boolean()},
          strict: false,
        })
        expect(out.argv).to.deep.equal(['foo', 'bar', '--myflag'])
        expect(out.args).to.deep.equal({argOne: 'foo'})
      })

      describe('--: false', () => {
        it('can be disabled', async () => {
          const out = await parse(['foo', 'bar', '--', '--myflag'], {
            args: {argOne: Args.string()},
            strict: false,
            '--': false,
          })
          expect(out.argv).to.deep.equal(['foo', 'bar', '--', '--myflag'])
          expect(out.args).to.deep.equal({argOne: 'foo'})
        })
      })

      it('does not repeat arguments', async () => {
        const out = await parse(['foo', '--myflag=foo bar'], {
          strict: false,
          flags: {
            myflag: Flags.string(),
          },
        })

        expect(out.argv).to.deep.equal(['foo'])
        expect(out.flags).to.deep.equal({myflag: 'foo bar'})
      })
    })

    describe('integer flag', () => {
      it('parses integers', async () => {
        const out = await parse(['--int', '100'], {
          flags: {int: Flags.integer(), s: Flags.string()},
        })
        expect(out.flags).to.deep.include({int: 100})
      })

      it('parses zero', async () => {
        const out = await parse(['--int', '0'], {
          flags: {int: Flags.integer(), s: Flags.string()},
        })
        expect(out.flags).to.deep.include({int: 0})
      })

      it('parses negative integers', async () => {
        const out = await parse(['--int', '-123'], {
          flags: {int: Flags.integer(), s: Flags.string()},
        })
        expect(out.flags).to.deep.include({int: -123})
      })

      it('does not parse floats', async () => {
        let message = ''
        try {
          await parse(['--int', '3.14'], {
            flags: {int: Flags.integer()},
          })
        } catch (error: any) {
          message = error.message
        }

        expect(message).to.include('Parsing --int \n\tExpected an integer but received: 3.14')
      })

      it('does not parse fractions', async () => {
        let message = ''
        try {
          await parse(['--int', '3/4'], {
            flags: {int: Flags.integer()},
          })
        } catch (error: any) {
          message = error.message
        }

        expect(message).to.include('Parsing --int \n\tExpected an integer but received: 3/4')
      })

      it('does not parse strings', async () => {
        let message = ''
        try {
          await parse(['--int', 's10'], {
            flags: {int: Flags.integer()},
          })
        } catch (error: any) {
          message = error.message
        }

        expect(message).to.include('Parsing --int \n\tExpected an integer but received: s10')
      })

      describe('min/max', () => {
        it('min pass equal', async () => {
          const out = await parse(['--int', '10'], {
            flags: {int: Flags.integer({min: 10, max: 20})},
          })
          expect(out.flags).to.deep.include({int: 10})
        })

        it('min pass gt', async () => {
          const out = await parse(['--int', '11'], {
            flags: {int: Flags.integer({min: 10, max: 20})},
          })
          expect(out.flags).to.deep.include({int: 11})
        })

        it('max pass lt', async () => {
          const out = await parse(['--int', '19'], {
            flags: {int: Flags.integer({min: 10, max: 20})},
          })
          expect(out.flags).to.deep.include({int: 19})
        })

        it('max pass equal', async () => {
          const out = await parse(['--int', '20'], {
            flags: {int: Flags.integer({min: 10, max: 20})},
          })
          expect(out.flags).to.deep.include({int: 20})
        })

        it('min fail lt', async () => {
          let message = ''
          try {
            await parse(['--int', '9'], {
              flags: {int: Flags.integer({min: 10, max: 20})},
            })
          } catch (error: any) {
            message = error.message
          }

          expect(message).to.include(
            'Parsing --int \n\tExpected an integer greater than or equal to 10 but received: 9',
          )
        })

        it('max fail gt', async () => {
          let message = ''
          try {
            await parse(['--int', '21'], {
              flags: {int: Flags.integer({min: 10, max: 20})},
            })
          } catch (error: any) {
            message = error.message
          }

          expect(message).to.include('Parsing --int \n\tExpected an integer less than or equal to 20 but received: 21')
        })
      })
    })

    describe('custom parse functions', () => {
      const testIntPass = 6
      const testIntFail = 7
      const customParseException = 'NOT_OK'
      const validateEvenNumberString = async (input: string) =>
        Number.parseInt(input, 10) % 2 === 0 ? Number.parseInt(input, 10) : assert.fail(customParseException)

      it('accepts custom parse that passes', async () => {
        const out = await parse([`--int=${testIntPass}`], {
          flags: {int: Flags.integer({parse: validateEvenNumberString})},
        })
        expect(out.flags).to.deep.include({int: testIntPass})
      })

      it('accepts custom parse that fails', async () => {
        try {
          const out = await parse([`--int=${testIntFail}`], {
            flags: {int: Flags.integer({parse: validateEvenNumberString})},
          })
          throw new Error(`Should have thrown an error ${JSON.stringify(out)}`)
        } catch (error_) {
          const error = error_ as Error
          expect(error.message).to.include(`Parsing --int \n\t${customParseException}`)
        }
      })
    })
  })

  describe('parse', () => {
    it('parse', async () => {
      const out = await parse(['--foo=bar', '100'], {
        args: {num: Args.integer()},
        flags: {foo: Flags.string({parse: async (input) => input.toUpperCase()})},
      })
      expect(out.flags).to.deep.include({foo: 'BAR'})
      expect(out.args).to.deep.include({num: 100})
      expect(out.argv).to.deep.equal([100])
    })

    describe('keeps argv in command line order', () => {
      it('does not move parsed values ahead of string args', async () => {
        const out = await parse(['x', '7', 'z'], {
          args: {a: Args.string(), b: Args.integer(), c: Args.string()},
        })
        expect(out.args).to.deep.equal({a: 'x', b: 7, c: 'z'})
        expect(out.argv).to.deep.equal(['x', 7, 'z'])
      })

      it('does not move boolean args ahead of string args', async () => {
        const out = await parse(['x', 'true', 'z'], {
          args: {a: Args.string(), b: Args.boolean(), c: Args.string()},
        })
        expect(out.argv).to.deep.equal(['x', true, 'z'])
      })

      it('keeps unmatched args in place when strict is false', async () => {
        const out = await parse(['x', '7', 'extra1', 'extra2'], {
          args: {a: Args.string(), b: Args.integer()},
          strict: false,
        })
        expect(out.argv).to.deep.equal(['x', 7, 'extra1', 'extra2'])
      })

      it('does not reorder args that repeat a flag value', async () => {
        const out = await parse(['--name', 'b', 'a', 'b'], {
          args: {first: Args.string(), second: Args.string()},
          flags: {name: Flags.string()},
        })
        expect(out.argv).to.deep.equal(['a', 'b'])
      })

      // Validation rejects unknown flags, so this calls the Parser directly to observe argv before validation.
      it('keeps unknown flags in place among parsed args', async () => {
        const out = await new parser.Parser({
          args: {a: Args.string(), b: Args.integer(), c: Args.string()},
          argv: ['x', '--bogus', '7', '--other', 'z'],
          constraints: undefined,
          context: undefined,
          flags: {},
          strict: false,
        }).parse()
        expect(out.argv).to.deep.equal(['x', '--bogus', 7, '--other', 'z'])
        expect(out.nonExistentFlags).to.deep.equal(['--bogus', '--other'])
      })

      it('keeps "--" in place among parsed args when "--" is false', async () => {
        const out = await parse(['x', '--', '7', 'z'], {
          args: {a: Args.string(), b: Args.integer(), c: Args.string()},
          strict: false,
          '--': false,
        })
        expect(out.argv).to.deep.equal(['x', '--', 7, 'z'])
      })

      it('keeps parsed args after "--" in place', async () => {
        const out = await parse(['x', '--', '7', '-z'], {
          args: {a: Args.string(), b: Args.integer(), c: Args.string()},
        })
        expect(out.args).to.deep.equal({a: 'x', b: 7, c: '-z'})
        expect(out.argv).to.deep.equal(['x', 7, '-z'])
      })

      it('keeps positions correct around short-flag clusters and --flag=value', async () => {
        const out = await parse(['-vq', 'x', '--color=red', '7', '-n', 'c', 'z'], {
          args: {a: Args.string(), b: Args.integer(), c: Args.string()},
          flags: {
            color: Flags.string(),
            name: Flags.string({char: 'n'}),
            quiet: Flags.boolean({char: 'q'}),
            verbose: Flags.boolean({char: 'v'}),
          },
        })
        expect(out.flags).to.deep.include({color: 'red', name: 'c', quiet: true, verbose: true})
        expect(out.argv).to.deep.equal(['x', 7, 'z'])
      })

      it('keeps variadic and post-variadic args in order', async () => {
        const out = await parse(['x', '1', '2', '3', 'z'], {
          args: {
            first: Args.string({required: true}),
            rest: Args.integer({multiple: true}),
            last: Args.string({required: true}),
          },
        })
        expect(out.args).to.deep.equal({first: 'x', last: 'z', rest: [1, 2, 3]})
        expect(out.argv).to.deep.equal(['x', 1, 2, 3, 'z'])
      })

      it('keeps variadic args in order around flags', async () => {
        const out = await parse(['x', '1', '--name', 'n', '2', 'z'], {
          args: {
            first: Args.string({required: true}),
            rest: Args.integer({multiple: true}),
            last: Args.string({required: true}),
          },
          flags: {name: Flags.string()},
        })
        expect(out.argv).to.deep.equal(['x', 1, 2, 'z'])
      })
    })

    describe('arg parser context token', () => {
      it('reports the variadic arg name for every token it consumes', async () => {
        const seen: Array<[string, string | undefined]> = []
        const record = async (input: string, ctx: {token: {arg?: string}}) => {
          seen.push([input, ctx.token.arg])
          return input
        }

        await parse(['a', 'b', 'c', 'd'], {
          args: {
            first: Args.string({parse: record, required: true}),
            rest: Args.string({multiple: true, parse: record}),
            last: Args.string({parse: record, required: true}),
          },
        })
        expect(seen).to.deep.equal([
          ['a', 'first'],
          ['b', 'rest'],
          ['c', 'rest'],
          ['d', 'last'],
        ])
      })

      it('does not let a custom parser mutate the raw tokens', async () => {
        const out = await parse(['a'], {
          args: {
            first: Args.string({
              async parse(input, ctx) {
                ctx.token.input = 'MUTATED'
                return input
              },
            }),
          },
        })
        expect(out.raw).to.deep.equal([{arg: 'first', input: 'a', type: 'arg'}])
      })

      it('gives each parse call its own token object', async () => {
        const tokens: unknown[] = []
        const out = await parse(['a'], {
          args: {
            first: Args.string({
              async parse(input, ctx) {
                tokens.push(ctx.token)
                return input
              },
            }),
          },
        })
        expect(tokens[0]).to.not.equal(out.raw[0])
        expect(tokens[0]).to.deep.equal(out.raw[0])
      })
    })

    it('parse with a default does not parse default', async () => {
      const out = await parse([], {
        flags: {foo: Flags.string({parse: async (input) => input.toUpperCase(), default: 'baz'})},
      })
      expect(out.flags).to.deep.include({foo: 'baz'})
    })

    describe('parse with a default/value of another type (class)', async () => {
      class TestClass {
        public prop: string
        constructor(input: string) {
          this.prop = input
        }

        public toString(): string {
          return this.prop
        }
      }

      it('uses default via value', async () => {
        const out = await parse([], {
          flags: {
            foo: Flags.custom<TestClass>({
              parse: async (input) => new TestClass(input),
              default: new TestClass('baz'),
            })(),
          },
        })
        expect(out.flags.foo?.prop).to.equal('baz')
      })

      it('uses default via function', async () => {
        const out = await parse([], {
          flags: {
            foo: Flags.custom<TestClass>({
              parse: async (input) => new TestClass(input),
              default: async () => new TestClass('baz'),
            })(),
          },
        })
        expect(out.flags.foo?.prop).to.equal('baz')
      })

      it('should error with exclusive flag violation', async () => {
        try {
          const out = await parse(['--foo', 'baz', '--bar'], {
            flags: {
              foo: Flags.custom<TestClass>({
                parse: async (input) => new TestClass(input),
                defaultHelp: new TestClass('bar'),
              })(),
              bar: Flags.boolean({
                exclusive: ['foo'],
              }),
            },
          })
          expect.fail(`Should have thrown an error ${JSON.stringify(out)}`)
        } catch (error) {
          assert(error instanceof Error)
          expect(error.message).to.include('--foo=bar cannot also be provided when using --bar')
        }
      })

      it('should error with exclusive flag violation and defaultHelp value', async () => {
        try {
          const out = await parse(['--foo', 'baz', '--bar'], {
            flags: {
              foo: Flags.custom<TestClass>({
                parse: async (input) => new TestClass(input),
              })(),
              bar: Flags.boolean({
                exclusive: ['foo'],
              }),
            },
          })
          expect.fail(`Should have thrown an error ${JSON.stringify(out)}`)
        } catch (error) {
          assert(error instanceof Error)
          expect(error.message).to.include('--foo=baz cannot also be provided when using --bar')
        }
      })

      it('uses parser when value provided', async () => {
        const out = await parse(['--foo=bar'], {
          flags: {
            foo: Flags.custom<TestClass>({
              parse: async (input) => new TestClass(input),
              default: new TestClass('baz'),
            })(),
          },
        })
        expect(out.flags.foo?.prop).to.equal('bar')
      })
    })

    // it('gets arg/flag in context', async () => {
    //   const out = await parse({
    //     args: [{ name: 'num', parse: (_, ctx) => ctx.arg.name!.toUpperCase() }],
    //     argv: ['--foo=bar', '100'],
    //     flags: { foo: string({ parse: (_, ctx) => ctx.flag.name.toUpperCase() }) },
    //   })
    //   expect(out.flags).to.deep.include({ foo: 'FOO' })
    //   expect(out.args).to.deep.include({ num: 'NUM' })
    // })
  })

  describe('flag with multiple inputs', () => {
    it('flag multiple with flag in the middle', async () => {
      const out = await parse(['--foo=bar', '--foo', '100', '--hello', 'world'], {
        flags: {foo: Flags.string({multiple: true}), hello: Flags.string()},
      })
      expect(out.flags).to.deep.include({foo: ['bar', '100']})
      expect(out.flags).to.deep.include({hello: 'world'})
    })

    it('flag multiple without flag in the middle', async () => {
      const out = await parse(['--foo', './a.txt', './b.txt', './c.txt', '--hello', 'world'], {
        flags: {
          foo: Flags.string({multiple: true}),
          hello: Flags.string(),
        },
      })
      expect(out.flags).to.deep.include({
        foo: ['./a.txt', './b.txt', './c.txt'],
      })
      expect(out.flags).to.deep.include({hello: 'world'})
    })

    it('flag multiple with arguments', async () => {
      const out = await parse(['--foo', './a.txt', './b.txt', './c.txt', '--', '15'], {
        args: {num: Args.string()},
        flags: {foo: Flags.string({multiple: true})},
      })
      expect(out.flags).to.deep.include({
        foo: ['./a.txt', './b.txt', './c.txt'],
      })
      expect(out.args).to.deep.include({num: '15'})
    })

    it('flag multiple with arguments and custom delimiter and parser', async () => {
      const out = await parse(['--foo', './a.txt,./b.txt', '--foo', './c.txt', '--', '15'], {
        args: {num: Args.string()},
        flags: {
          foo: Flags.string({
            multiple: true,
            delimiter: ',',
            parse: async (input) => input.replace('.txt', '.json'),
          }),
        },
      })
      expect(out.flags).to.deep.include({
        foo: ['./a.json', './b.json', './c.json'],
      })
      expect(out.args).to.deep.include({num: '15'})
    })
  })

  describe('defaults', () => {
    it('generates metadata for defaults', async () => {
      const out = await parse(['-n', 'heroku'], {
        flags: {
          name: Flags.string({
            char: 'n',
          }),
          startup: Flags.string({
            char: 's',
            default: 'apero',
          }),
        },
      })
      expect(out.metadata.flags).to.deep.equal({
        startup: {setFromDefault: true},
      })
    })

    it('defaults', async () => {
      const out = await parse([], {
        args: {baz: Args.string({default: 'BAZ'})},
        flags: {foo: Flags.string({default: 'bar'})},
      })
      expect(out.args).to.deep.include({baz: 'BAZ'})
      expect(out.argv).to.deep.equal(['BAZ'])
      expect(out.flags).to.deep.include({foo: 'bar'})
    })

    it('accepts falsy', async () => {
      const out = await parse([], {
        args: {baz: Args.boolean({default: false})},
      })
      expect(out.args).to.deep.include({baz: false})
      expect(out.argv).to.deep.equal([false])
    })

    for (const isRequired of [false, true]) {
      for (const [label, run, expected] of [
        [
          'zero',
          async () => parse([], {args: {value: Args.integer({default: 0, ignoreStdin: true, required: isRequired})}}),
          0,
        ],
        [
          'empty string',
          async () => parse([], {args: {value: Args.string({default: '', ignoreStdin: true, required: isRequired})}}),
          '',
        ],
        [
          'function returning zero',
          async () =>
            parse([], {args: {value: Args.integer({default: async () => 0, ignoreStdin: true, required: isRequired})}}),
          0,
        ],
        [
          'function returning empty string',
          async () =>
            parse([], {args: {value: Args.string({default: async () => '', ignoreStdin: true, required: isRequired})}}),
          '',
        ],
      ] as const) {
        it(`uses ${label} as a default for a ${isRequired ? 'required' : 'optional'} argument`, async () => {
          const out = await run()
          expect(out.args).to.deep.equal({value: expected})
          expect(out.argv).to.deep.equal([expected])
        })
      }
    }

    it('prefers explicit argument input over falsy defaults', async () => {
      const out = await parse(['42', 'hello'], {
        args: {
          number: Args.integer({default: 0, ignoreStdin: true}),
          text: Args.string({default: '', ignoreStdin: true}),
        },
      })
      expect(out.args).to.deep.equal({number: 42, text: 'hello'})
      expect(out.argv).to.deep.equal([42, 'hello'])
    })

    it('keeps null and undefined literal defaults absent', async () => {
      const out = await parse([], {
        args: {
          nullValue: Args.custom<unknown>({})({default: null, ignoreStdin: true}),
          undefinedValue: Args.string({default: undefined, ignoreStdin: true}),
        },
      })
      expect(out.args).to.deep.equal({})
      expect(out.argv).to.deep.equal([])
    })

    it('preserves null and undefined returned by default functions', async () => {
      const out = await parse([], {
        args: {
          nullValue: Args.custom<unknown>({})({default: async () => null, ignoreStdin: true}),
          undefinedValue: Args.string({default: async () => undefined, ignoreStdin: true}),
        },
      })
      expect(out.args).to.deep.equal({nullValue: null, undefinedValue: undefined})
      expect(out.argv).to.deep.equal([null, undefined])
    })

    it('accepts falsy flags', async () => {
      const out = await parse([], {
        flags: {
          foo1: Flags.string({default: ''}),
          foo2: Flags.string({default: '0'}),
          foo3: Flags.string({default: 'false'}),
          foo4: Flags.string({default: 'undefined'}),
          bar: Flags.integer({default: 0}),
          baz: Flags.boolean({default: false}),
        },
      })
      expect(out.flags).to.deep.include({foo1: ''})
      expect(out.flags).to.deep.include({foo2: '0'})
      expect(out.flags).to.deep.include({foo3: 'false'})
      expect(out.flags).to.deep.include({foo4: 'undefined'})
      expect(out.flags).to.deep.include({bar: 0})
      expect(out.flags).to.deep.include({baz: false})
    })

    it('default as function', async () => {
      const out = await parse([], {
        args: {baz: Args.string({default: async () => 'BAZ'})},
        flags: {foo: Flags.string({default: async () => 'bar'})},
      })
      expect(out.args).to.deep.include({baz: 'BAZ'})
      expect(out.argv).to.deep.equal(['BAZ'])
      expect(out.flags).to.deep.include({foo: 'bar'})
    })

    it('default has options', async () => {
      const def: FlagDefault<string | undefined> = async ({options}) => options.description
      const out = await parse([], {
        flags: {foo: Flags.string({description: 'bar', default: def})},
      })
      expect(out.flags).to.deep.include({foo: 'bar'})
    })

    it('can default to a different flag', async () => {
      const def: FlagDefault<string | undefined> = async (opts) => opts.flags.foo
      const out = await parse(['--foo=bar'], {
        flags: {
          bar: Flags.string({
            default: def,
          }),
          foo: Flags.string(),
        },
      })
      expect(out.flags).to.deep.include({foo: 'bar', bar: 'bar'})
    })
  })

  describe('boolean defaults', () => {
    it('default is true', async () => {
      const out = await parse([], {
        flags: {
          color: Flags.boolean({default: true}),
        },
      })
      expect(out).to.deep.include({flags: {color: true}})
    })

    it('default is false', async () => {
      const out = await parse([], {
        flags: {
          color: Flags.boolean({default: false}),
        },
      })
      expect(out).to.deep.include({flags: {color: false}})
    })

    it('default as function', async () => {
      const out = await parse([], {
        flags: {
          color: Flags.boolean({default: async () => true}),
        },
      })
      expect(out).to.deep.include({flags: {color: true}})
    })

    it('overridden true default', async () => {
      const out = await parse(['--no-color'], {
        flags: {
          color: Flags.boolean({allowNo: true, default: true}),
        },
      })
      expect(out).to.deep.include({flags: {color: false}})
    })

    it('overridden false default', async () => {
      const out = await parse(['--color'], {
        flags: {
          color: Flags.boolean({default: false}),
        },
      })
      expect(out).to.deep.include({flags: {color: true}})
    })
  })

  describe('custom option', () => {
    it('can pass parse fn', async () => {
      const foo = Flags.custom({char: 'f', parse: async () => 100})()
      const out = await parse(['-f', 'bar'], {
        flags: {foo},
      })
      expect(out.flags).to.deep.include({foo: 100})
    })
  })

  describe('build', () => {
    it('can pass parse fn', async () => {
      const foo = Flags.custom({char: 'f', parse: async () => 100})
      const out = await parse(['-f', 'bar'], {
        flags: {foo: foo()},
      })
      expect(out.flags).to.deep.include({foo: 100})
    })

    it('does not require parse fn', async () => {
      const foo = Flags.custom({char: 'f'})
      const out = await parse(['-f', 'bar'], {
        flags: {foo: foo()},
      })
      expect(out.flags).to.deep.include({foo: 'bar'})
    })
  })

  describe('flag options', () => {
    it('accepts valid option', async () => {
      const out = await parse(['--foo', 'myotheropt'], {
        flags: {foo: Flags.string({options: ['myopt', 'myotheropt']})},
      })
      expect(out.flags.foo).to.equal('myotheropt')
    })

    it('fails when invalid', async () => {
      let message = ''
      try {
        await parse(['--foo', 'invalidopt'], {
          flags: {foo: Flags.string({options: ['myopt', 'myotheropt']})},
        })
      } catch (error: any) {
        message = error.message
      }

      expect(message).to.include('Expected --foo=invalidopt to be one of: myopt, myotheropt')
    })

    it('fails when invalid env var', async () => {
      let message = ''
      process.env.TEST_FOO = 'invalidopt'
      try {
        await parse([], {
          flags: {foo: Flags.string({options: ['myopt', 'myotheropt'], env: 'TEST_FOO'})},
        })
      } catch (error: any) {
        message = error.message
      }

      expect(message).to.include('Expected --foo=invalidopt to be one of: myopt, myotheropt')
    })

    it('accepts valid option env var', async () => {
      process.env.TEST_FOO = 'myopt'

      const out = await parse([], {
        flags: {foo: Flags.string({options: ['myopt', 'myotheropt'], env: 'TEST_FOO'})},
      })
      expect(out.flags.foo).to.equal('myopt')
    })
  })

  describe('url flag', () => {
    it('accepts valid url', async () => {
      const out = await parse(['--foo', 'https://example.com'], {
        flags: {foo: Flags.url()},
      })
      expect(out.flags.foo).to.be.instanceOf(URL)
      expect(out.flags.foo?.href).to.equal('https://example.com/')
    })

    it('fails when invalid', async () => {
      let message = ''
      try {
        await parse(['--foo', 'example'], {
          flags: {foo: Flags.url()},
        })
      } catch (error: any) {
        message = error.message
      }

      expect(message).to.include('Parsing --foo \n\tExpected a valid url but received: example')
    })
  })

  describe('arg options', () => {
    it('accepts valid option', async () => {
      const out = await parse(['myotheropt'], {
        args: {foo: Args.string({options: ['myopt', 'myotheropt']})},
      })
      expect(out.args.foo).to.equal('myotheropt')
    })

    it('fails when invalid', async () => {
      let message = ''
      try {
        await parse(['invalidopt'], {
          args: {foo: Args.string({options: ['myopt', 'myotheropt']})},
        })
      } catch (error: any) {
        message = error.message
      }

      expect(message).to.include('Expected invalidopt to be one of: myopt, myotheropt')
    })

    describe('Args.option()', () => {
      const stages = ['production', 'staging', 'development'] as const

      it('parses a single valid option', async () => {
        const out = await parse(['staging'], {
          args: {stage: Args.option({options: stages})()},
        })
        expect(out.args.stage).to.equal('staging')
      })

      it('rejects an invalid option', async () => {
        try {
          await parse(['invalid'], {
            args: {stage: Args.option({options: stages})()},
          })
          assert.fail('Expected error')
        } catch (error: unknown) {
          if (error instanceof Error) {
            expect(error.message).to.include('Expected invalid to be one of: production, staging, development')
          } else {
            assert.fail('Expected an Error instance')
          }
        }
      })

      it('applies the default when the arg is omitted', async () => {
        const out = await parse([], {
          args: {stage: Args.option({options: stages})({default: 'production'})},
        })
        expect(out.args.stage).to.equal('production')
      })

      it('errors when a required option is missing', async () => {
        try {
          await parse([], {
            args: {stage: Args.option({options: stages})({required: true})},
          })
          assert.fail('Expected error')
        } catch (error: unknown) {
          if (error instanceof Error) {
            expect(error.message).to.include('Missing 1 required arg')
          } else {
            assert.fail('Expected an Error instance')
          }
        }
      })

      it('parses multiple valid options', async () => {
        const out = await parse(['production', 'staging', 'development'], {
          args: {stage: Args.option({options: stages})({multiple: true})},
        })
        expect(out.args.stage).to.deep.equal(['production', 'staging', 'development'])
      })

      it('rejects when one of multiple options is invalid', async () => {
        try {
          await parse(['production', 'invalid'], {
            args: {stage: Args.option({options: stages})({multiple: true})},
          })
          assert.fail('Expected error')
        } catch (error: unknown) {
          if (error instanceof Error) {
            expect(error.message).to.include('Expected invalid to be one of: production, staging, development')
          } else {
            assert.fail('Expected an Error instance')
          }
        }
      })
    })
  })

  describe('env', () => {
    describe('string', () => {
      it('accepts as environment variable', async () => {
        process.env.TEST_FOO = '101'
        const out = await parse([], {
          flags: {foo: Flags.string({env: 'TEST_FOO'})},
        })
        expect(out.flags.foo).to.equal('101')
        delete process.env.TEST_FOO
      })
    })

    describe('boolean', () => {
      const truthy = ['true', 'TRUE', '1', 'yes', 'YES', 'y', 'Y']
      for (const value of truthy) {
        it(`accepts '${value}' as a truthy environment variable`, async () => {
          process.env.TEST_FOO = value
          const out = await parse([], {
            flags: {
              foo: Flags.boolean({env: 'TEST_FOO'}),
            },
          })
          expect(out.flags.foo).to.be.true
          delete process.env.TEST_FOO
        })
      }

      const falsy = ['false', 'FALSE', '0', 'no', 'NO', 'n', 'N']
      for (const value of falsy) {
        it(`accepts '${value}' as a falsy environment variable`, async () => {
          process.env.TEST_FOO = value
          const out = await parse([], {
            flags: {
              foo: Flags.boolean({env: 'TEST_FOO'}),
            },
          })
          expect(out.flags.foo).to.be.false
          delete process.env.TEST_FOO
        })
      }

      it('ignores unset environment variables', async () => {
        delete process.env.TEST_FOO
        const out = await parse([], {
          flags: {
            foo: Flags.boolean({env: 'TEST_FOO'}),
          },
        })
        expect(out.flags.foo).to.be.undefined
      })

      it('uses default when environment variable is unset', async () => {
        delete process.env.TEST_FOO
        const out = await parse([], {
          flags: {
            foo: Flags.boolean({env: 'TEST_FOO', default: true}),
          },
        })
        expect(out.flags.foo).to.be.true
      })
    })
  })

  describe('flag context', () => {
    it('accepts context in parse', async () => {
      const out = await parse(['--foo'], {
        // @ts-expect-error
        context: {a: 101},
        flags: {
          foo: Flags.boolean({
            parse: async (_: any, ctx: any) => ctx.a,
          }),
        },
      })
      expect(out.flags.foo).to.equal(101)
    })
  })

  it('throws an error when multiple flags of non-multiple flag is provided', async () => {
    let message = ''
    try {
      await parse(['--foo=a', '--foo', 'b'], {
        flags: {foo: Flags.string()},
      })
    } catch (error: any) {
      message = error.message
    }

    expect(message).to.include('can only be specified once')
  })

  describe('dependsOn', () => {
    it('ignores', async () => {
      await parse([], {
        flags: {
          foo: Flags.string({dependsOn: ['bar']}),
          bar: Flags.string({char: 'b'}),
        },
      })
    })

    it('succeeds', async () => {
      const out = await parse(['--foo', 'a', '-bb'], {
        flags: {
          foo: Flags.string({dependsOn: ['bar']}),
          bar: Flags.string({char: 'b'}),
        },
      })
      expect(out.flags.foo).to.equal('a')
      expect(out.flags.bar).to.equal('b')
    })

    it('fails', async () => {
      let message = ''
      try {
        await parse(['--foo', 'a'], {
          flags: {
            foo: Flags.string({dependsOn: ['bar']}),
            bar: Flags.string({char: 'b'}),
          },
        })
      } catch (error: any) {
        message = error.message
      }

      expect(message).to.include('All of the following must be provided when using --foo: --bar')
    })
  })

  describe('exclusive', () => {
    it('ignores', async () => {
      await parse([], {
        flags: {
          foo: Flags.string({exclusive: ['bar']}),
          bar: Flags.string({char: 'b'}),
        },
      })
    })

    it('succeeds', async () => {
      const out = await parse(['--foo', 'a'], {
        flags: {
          foo: Flags.string({exclusive: ['bar']}),
          bar: Flags.string({char: 'b'}),
        },
      })
      expect(out.flags.foo).to.equal('a')
    })

    it('fails', async () => {
      let message = ''
      try {
        await parse(['--foo', 'a', '-bb'], {
          flags: {
            foo: Flags.string({exclusive: ['bar']}),
            bar: Flags.string({char: 'b'}),
          },
        })
      } catch (error: any) {
        message = error.message
      }

      expect(message).to.include('--bar=b cannot also be provided when using --foo')
    })
  })

  describe('combinable', () => {
    it('ignores', async () => {
      await parse([], {
        flags: {
          foo: Flags.string({combinable: ['yes', 'force']}),
          bar: Flags.string({char: 'b'}),
          config: Flags.string({char: 'c'}),
          dir: Flags.string({char: 'd'}),
          yes: Flags.boolean({char: 'y'}),
          force: Flags.boolean({char: 'f'}),
        },
      })
    })

    it('succeeds when no combinable flag is provided', async () => {
      const out = await parse(['--foo', 'a'], {
        flags: {
          foo: Flags.string({combinable: ['yes', 'force']}),
          bar: Flags.string({char: 'b'}),
          config: Flags.string({char: 'c'}),
          dir: Flags.string({char: 'd'}),
          yes: Flags.boolean({char: 'y'}),
          force: Flags.boolean({char: 'f'}),
        },
      })
      expect(out.flags.foo).to.equal('a')
    })

    it('succeeds when a combinable flag is provided', async () => {
      const out = await parse(['--foo', 'a', '--yes'], {
        flags: {
          foo: Flags.string({combinable: ['yes', 'force']}),
          bar: Flags.string({char: 'b'}),
          config: Flags.string({char: 'c'}),
          dir: Flags.string({char: 'd'}),
          yes: Flags.boolean({char: 'y'}),
          force: Flags.boolean({char: 'f'}),
        },
      })
      expect(out.flags.foo).to.equal('a')
    })

    it('fails', async () => {
      let message = ''
      try {
        await parse(['--foo', 'a', '--bar', 'b'], {
          flags: {
            foo: Flags.string({combinable: ['yes', 'force']}),
            bar: Flags.string({char: 'b'}),
            config: Flags.string({char: 'c'}),
            dir: Flags.string({char: 'd'}),
            yes: Flags.boolean({char: 'y'}),
            force: Flags.boolean({char: 'f'}),
          },
        })
      } catch (error: any) {
        message = error.message
      }

      expect(message).to.include(`Only the following can be provided when using --foo: --yes, --force`)
    })
  })

  describe('exactlyOne', () => {
    it('throws if neither is set', async () => {
      let message = ''
      try {
        await parse([], {
          flags: {
            foo: Flags.string({exactlyOne: ['bar', 'foo']}),
            bar: Flags.string({char: 'b', exactlyOne: ['bar', 'foo']}),
          },
        })
      } catch (error: any) {
        message = error.message
      }

      expect(message).to.include('Exactly one of the following must be provided: --bar, --foo')
    })

    it('throws if multiple are set', async () => {
      let message = ''
      try {
        await parse(['--foo', 'a', '--bar', 'b'], {
          flags: {
            foo: Flags.string({exactlyOne: ['bar']}),
            bar: Flags.string({char: 'b', exactlyOne: ['foo']}),
          },
        })
      } catch (error: any) {
        message = error.message
      }

      expect(message).to.include('The following errors occurred:')
      expect(message).to.include('--bar cannot also be provided when using --foo')
      expect(message).to.include('--foo cannot also be provided when using --bar')
    })

    it('succeeds if exactly one', async () => {
      const out = await parse(['--foo', 'a', '--else', '4'], {
        flags: {
          foo: Flags.string({exactlyOne: ['bar']}),
          bar: Flags.string({char: 'b', exactlyOne: ['foo']}),
          else: Flags.string({char: 'e'}),
        },
      })
      expect(out.flags.foo).to.equal('a')
    })

    it('succeeds if exactly one (the other option)', async () => {
      const out = await parse(['--bar', 'b', '--else', '4'], {
        flags: {
          foo: Flags.string({exactlyOne: ['bar']}),
          bar: Flags.string({char: 'b', exactlyOne: ['foo']}),
          else: Flags.string({char: 'e'}),
        },
      })
      expect(out.flags.bar).to.equal('b')
    })

    it('succeeds if exactly one of three', async () => {
      const out = await parse(['--bar', 'b'], {
        flags: {
          foo: Flags.string({exactlyOne: ['bar', 'else']}),
          bar: Flags.string({char: 'b', exactlyOne: ['foo', 'else']}),
          else: Flags.string({char: 'e', exactlyOne: ['foo', 'bar']}),
        },
      })
      expect(out.flags.bar).to.equal('b')
    })

    it('lets user list flag in its own list', async () => {
      const out = await parse(['--bar', 'b'], {
        flags: {
          foo: Flags.string({exactlyOne: ['foo', 'bar', 'else']}),
          bar: Flags.string({char: 'b', exactlyOne: ['foo', 'bar', 'else']}),
          else: Flags.string({char: 'e', exactlyOne: ['foo', 'bar', 'else']}),
        },
      })
      expect(out.flags.bar).to.equal('b')
    })

    it('fails if multiple of three', async () => {
      let message = ''
      try {
        await parse(['--foo', 'a', '--else', '4'], {
          flags: {
            foo: Flags.string({exactlyOne: ['bar', 'else']}),
            bar: Flags.string({char: 'b', exactlyOne: ['foo', 'else']}),
            else: Flags.string({char: 'e', exactlyOne: ['foo', 'bar']}),
          },
        })
      } catch (error: any) {
        message = error.message
      }

      expect(message).to.include('The following errors occurred:')
      expect(message).to.include('--else cannot also be provided when using --foo')
      expect(message).to.include('--foo cannot also be provided when using --else')
    })

    it("handles cross-references/pairings that don't make sense", async () => {
      const crazyFlags = {
        foo: Flags.string({exactlyOne: ['bar']}),
        bar: Flags.string({char: 'b', exactlyOne: ['else']}),
        else: Flags.string({char: 'e'}),
      }
      let message1 = ''
      try {
        await parse(['--foo', 'a', '--bar', '4'], {
          flags: crazyFlags,
        })
      } catch (error: any) {
        message1 = error.message
      }

      expect(message1).to.include('--bar cannot also be provided when using --foo')

      let message2 = ''
      try {
        await parse(['--bar', 'a', '--else', '4'], {
          flags: crazyFlags,
        })
      } catch (error: any) {
        message2 = error.message
      }

      expect(message2).to.include('--else cannot also be provided when using --bar')

      const out = await parse(['--foo', 'a', '--else', '4'], {
        flags: crazyFlags,
      })
      expect(out.flags.foo).to.equal('a')
      expect(out.flags.else).to.equal('4')
      expect(out.flags.bar).to.equal(undefined)
    })
  })

  describe('atLeastOne', () => {
    it('throws if none are set', async () => {
      let message = ''
      try {
        await parse([], {
          flags: {
            foo: Flags.string({atLeastOne: ['foo', 'bar']}),
            bar: Flags.string({char: 'b', atLeastOne: ['foo', 'bar']}),
          },
        })
      } catch (error: any) {
        message = error.message
      }

      expect(message).to.include('At least one of the following must be provided: --bar, --foo')
    })

    it('succeeds if one is set', async () => {
      const out = await parse(['--foo', 'a'], {
        flags: {
          foo: Flags.string({atLeastOne: ['foo', 'bar', 'baz']}),
          bar: Flags.string({char: 'b', atLeastOne: ['foo', 'bar', 'baz']}),
          baz: Flags.string({char: 'z'}),
        },
      })
      expect(out.flags.foo).to.equal('a')
    })

    it('succeeds if some are set', async () => {
      const out = await parse(['--foo', 'a', '--bar', 'b'], {
        flags: {
          foo: Flags.string({atLeastOne: ['foo', 'bar', 'baz']}),
          bar: Flags.string({char: 'b', atLeastOne: ['foo', 'bar', 'baz']}),
          baz: Flags.string({char: 'z'}),
        },
      })
      expect(out.flags.foo).to.equal('a')
      expect(out.flags.bar).to.equal('b')
    })

    it('succeeds if all are set', async () => {
      const out = await parse(['--foo', 'a', '--bar', 'b', '--baz', 'c'], {
        flags: {
          foo: Flags.string({atLeastOne: ['foo', 'bar', 'baz']}),
          bar: Flags.string({char: 'b', atLeastOne: ['foo', 'bar', 'baz']}),
          baz: Flags.string({char: 'z'}),
        },
      })
      expect(out.flags.foo).to.equal('a')
      expect(out.flags.bar).to.equal('b')
      expect(out.flags.baz).to.equal('c')
    })
  })

  describe('allowNo', () => {
    it('is undefined if not set', async () => {
      const out = await parse([], {
        flags: {
          foo: Flags.boolean({allowNo: true}),
        },
      })
      expect(out.flags.foo).to.equal(undefined)
    })

    it('is false when negation is used', async () => {
      const out = await parse(['--no-foo'], {
        flags: {
          foo: Flags.boolean({allowNo: true}),
        },
      })
      expect(out.flags.foo).to.equal(false)
    })

    it('is true when negation is not used', async () => {
      const out = await parse(['--foo'], {
        flags: {
          foo: Flags.boolean({allowNo: true}),
        },
      })
      expect(out.flags.foo).to.equal(true)
    })

    it('is false with negation of alias', async () => {
      const out = await parse(['--no-bar'], {
        flags: {
          foo: Flags.boolean({char: 'f', allowNo: true, aliases: ['bar']}),
        },
      })
      expect(out.flags.foo).to.equal(false)
    })
  })

  describe('fs flags', () => {
    let statStub: sinon.SinonStub

    beforeEach(() => {
      statStub = sinon.stub(fs.promises, 'stat')
    })

    afterEach(() => {
      sinon.restore()
    })

    describe('directory', () => {
      const testDir = 'some/dir'

      it('passes if dir !exists but exists:false', async () => {
        const out = await parse([`--dir=${testDir}`], {
          flags: {dir: Flags.directory({exists: false})},
        })
        expect(out.flags).to.deep.include({dir: testDir})
      })

      it('passes if dir !exists but exists not defined', async () => {
        const out = await parse([`--dir=${testDir}`], {
          flags: {dir: Flags.directory()},
        })
        expect(out.flags).to.deep.include({dir: testDir})
      })

      it('passes when dir exists', async () => {
        statStub.returns({isDirectory: () => true})
        const out = await parse([`--dir=${testDir}`], {
          flags: {dir: Flags.directory({exists: true})},
        })
        expect(out.flags).to.deep.include({dir: testDir})
      })

      it("fails when dir doesn't exist", async () => {
        statStub.throws()
        try {
          const out = await parse([`--dir=${testDir}`], {
            flags: {dir: Flags.directory({exists: true})},
          })
          throw new Error(`Should have thrown an error ${JSON.stringify(out)}`)
        } catch (error_) {
          const error = error_ as Error
          expect(error.message).to.include(`Parsing --dir \n\tNo directory found at ${testDir}`)
        }
      })

      it('fails when dir exists but is not a dir', async () => {
        statStub.returns({isDirectory: () => false})
        try {
          const out = await parse([`--dir=${testDir}`], {
            flags: {dir: Flags.directory({exists: true})},
          })
          throw new Error(`Should have thrown an error ${JSON.stringify(out)}`)
        } catch (error_) {
          const error = error_ as Error
          expect(error.message).to.include(`Parsing --dir \n\t${testDir} exists but is not a directory`)
        }
      })

      describe('custom parse functions', () => {
        const customParseException = 'NOT_OK'

        it('accepts custom parse that passes', async () => {
          statStub.returns({isDirectory: () => true})
          const out = await parse([`--dir=${testDir}`], {
            flags: {
              dir: Flags.directory({
                exists: true,
                parse: async (input) => (input.includes('some') ? input : assert.fail(customParseException)),
              }),
            },
          })
          expect(out.flags).to.deep.include({dir: testDir})
        })

        it('accepts custom parse that fails', async () => {
          statStub.returns({isDirectory: () => true})
          try {
            const out = await parse([`--dir=${testDir}`], {
              flags: {
                dir: Flags.directory({
                  exists: true,
                  parse: async (input) => (input.includes('NOT_THERE') ? input : assert.fail(customParseException)),
                }),
              },
            })
            throw new Error(`Should have thrown an error ${JSON.stringify(out)}`)
          } catch (error_) {
            const error = error_ as Error
            expect(error.message).to.include(`Parsing --dir \n\t${customParseException}`)
          }
        })
      })
    })

    describe('file', () => {
      const testFile = 'some/file.ext'

      it("passes if file doesn't exist but not exists:true", async () => {
        const out = await parse([`--file=${testFile}`], {
          flags: {file: Flags.file({exists: false})},
        })
        expect(out.flags).to.deep.include({file: testFile})
      })

      it("passes if file doesn't exist but not exists not defined", async () => {
        const out = await parse([`--file=${testFile}`], {
          flags: {file: Flags.file()},
        })
        expect(out.flags).to.deep.include({file: testFile})
      })

      it('passes when file exists', async () => {
        statStub.returns({isFile: () => true})
        const out = await parse([`--file=${testFile}`], {
          flags: {file: Flags.file({exists: true})},
        })
        expect(out.flags).to.deep.include({file: testFile})
      })

      it("fails when dir doesn't exist", async () => {
        statStub.throws()
        try {
          const out = await parse([`--file=${testFile}`], {
            flags: {file: Flags.file({exists: true})},
          })
          throw new Error(`Should have thrown an error ${JSON.stringify(out)}`)
        } catch (error_) {
          const error = error_ as Error
          expect(error.message).to.include(`Parsing --file \n\tNo file found at ${testFile}`)
        }
      })

      it('fails when file exists but is not a file', async () => {
        statStub.returns({isFile: () => false})
        try {
          const out = await parse([`--file=${testFile}`], {
            flags: {file: Flags.file({exists: true})},
          })
          throw new Error(`Should have thrown an error ${JSON.stringify(out)}`)
        } catch (error_) {
          const error = error_ as Error
          expect(error.message).to.include(`Parsing --file \n\t${testFile} exists but is not a file`)
        }
      })

      describe('custom parse functions', () => {
        const customParseException = 'NOT_OK'

        it('accepts custom parse that passes', async () => {
          statStub.returns({isFile: () => true})
          const out = await parse([`--dir=${testFile}`], {
            flags: {
              dir: Flags.file({
                exists: false,
                parse: async (input) => (input.includes('some') ? input : assert.fail(customParseException)),
              }),
            },
          })
          expect(out.flags).to.deep.include({dir: testFile})
        })

        it('accepts custom parse that fails', async () => {
          statStub.returns({isFile: () => true})
          try {
            const out = await parse([`--dir=${testFile}`], {
              flags: {
                dir: Flags.file({
                  exists: true,
                  parse: async (input) => (input.includes('NOT_THERE') ? input : assert.fail(customParseException)),
                }),
              },
            })
            throw new Error(`Should have thrown an error ${JSON.stringify(out)}`)
          } catch (error_) {
            const error = error_ as Error
            expect(error.message).to.include(`Parsing --dir \n\t${customParseException}`)
          }
        })
      })
    })
  })

  describe('flag aliases', () => {
    it('works with defined name', async () => {
      const out = await parse(['--foo'], {
        flags: {
          foo: Flags.boolean({
            aliases: ['bar'],
          }),
        },
      })
      expect(out.flags.foo).to.equal(true)
    })

    it('works with aliased name', async () => {
      const out = await parse(['--bar'], {
        flags: {
          foo: Flags.boolean({
            aliases: ['bar'],
          }),
        },
      })
      expect(out.flags.foo).to.equal(true)
    })

    describe('aliased short char', () => {
      it('boolean', async () => {
        const out = await parse(['-b'], {
          flags: {
            foo: Flags.boolean({
              charAliases: ['b'],
            }),
          },
        })
        expect(out.flags.foo).to.equal(true)
      })

      it('string', async () => {
        const out = await parse(['-b', 'hello'], {
          flags: {
            foo: Flags.string({
              charAliases: ['b'],
            }),
          },
        })
        expect(out.flags.foo).to.equal('hello')
      })

      it('empty charAliases', async () => {
        const out = await parse(['--foo', 'hello'], {
          flags: {
            foo: Flags.string({
              charAliases: [],
            }),
          },
        })
        expect(out.flags.foo).to.equal('hello')
      })

      it('duplicated flag via charAliases and full name throws error', async () => {
        let message = ''
        try {
          await parse(['--foo', 'hello', '--foo', 'hi'], {
            flags: {
              foo: Flags.string({
                charAliases: ['b'],
              }),
            },
          })
        } catch (error: any) {
          message = error.message
        }

        expect(message).to.include('can only be specified once')
      })

      it('duplicated via aliases charAliases throws error', async () => {
        let message = ''
        try {
          await parse(['-b', 'hello', '-b', 'hi'], {
            flags: {
              foo: Flags.string({
                aliases: ['b'],
                charAliases: ['b'],
              }),
            },
          })
        } catch (error: any) {
          message = error.message
        }

        expect(message).to.include('can only be specified once')
      })
    })
  })
})

describe('readStdin', () => {
  let originalEnv: string | undefined
  const wasTTY = process.stdin.isTTY

  beforeEach(() => {
    originalEnv = process.env.OCLIF_STDIN_TIMEOUT_MS
    delete globalThis.oclif?.stdinCache
  })

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env.OCLIF_STDIN_TIMEOUT_MS
    } else {
      process.env.OCLIF_STDIN_TIMEOUT_MS = originalEnv
    }

    Object.defineProperty(process.stdin, 'isTTY', {configurable: true, value: wasTTY})
    sinon.restore()
  })

  it('should use OCLIF_STDIN_TIMEOUT_MS env var for timeout', async () => {
    process.env.OCLIF_STDIN_TIMEOUT_MS = '5000'
    const spy = sinon.spy(globalThis, 'setTimeout')

    Object.defineProperty(process.stdin, 'isTTY', {configurable: true, value: undefined})
    try {
      await parser.readStdin()
    } catch {
      // may abort, that's fine
    }

    const stdinTimeoutCall = spy.getCalls().find((call) => {
      const delay = call.args[1]
      return delay === 5000
    })
    expect(stdinTimeoutCall).to.not.be.undefined
  })

  it('should default to 10ms when OCLIF_STDIN_TIMEOUT_MS is not set', async () => {
    delete process.env.OCLIF_STDIN_TIMEOUT_MS
    const spy = sinon.spy(globalThis, 'setTimeout')

    Object.defineProperty(process.stdin, 'isTTY', {configurable: true, value: undefined})
    try {
      await parser.readStdin()
    } catch {
      // may abort, that's fine
    }

    const stdinTimeoutCall = spy.getCalls().find((call) => {
      const delay = call.args[1]
      return delay === 10
    })
    expect(stdinTimeoutCall).to.not.be.undefined
  })

  it('should default to 10ms when OCLIF_STDIN_TIMEOUT_MS is invalid', async () => {
    process.env.OCLIF_STDIN_TIMEOUT_MS = 'not-a-number'
    const spy = sinon.spy(globalThis, 'setTimeout')

    Object.defineProperty(process.stdin, 'isTTY', {configurable: true, value: undefined})
    try {
      await parser.readStdin()
    } catch {
      // may abort, that's fine
    }

    const stdinTimeoutCall = spy.getCalls().find((call) => {
      const delay = call.args[1]
      return delay === 10
    })
    expect(stdinTimeoutCall).to.not.be.undefined
  })

  it('should default to 10ms when OCLIF_STDIN_TIMEOUT_MS is 0', async () => {
    process.env.OCLIF_STDIN_TIMEOUT_MS = '0'
    const spy = sinon.spy(globalThis, 'setTimeout')

    Object.defineProperty(process.stdin, 'isTTY', {configurable: true, value: undefined})
    try {
      await parser.readStdin()
    } catch {
      // may abort, that's fine
    }

    const stdinTimeoutCall = spy.getCalls().find((call) => {
      const delay = call.args[1]
      return delay === 10
    })
    expect(stdinTimeoutCall).to.not.be.undefined
  })
})

describe('allowStdin', () => {
  const stdinValue = 'x'
  const stdinPromise = new Promise<undefined | string>((resolve) => {
    resolve(stdinValue)
  })

  afterEach(() => {
    sinon.restore()
  })

  it('should read stdin as input for flag when value is "-"', async () => {
    sinon.stub(parser, 'readStdin').returns(stdinPromise)
    const out = await parse(['--myflag', '-'], {
      flags: {
        myflag: Flags.string({allowStdin: true}),
      },
    })

    expect(out.flags.myflag).to.equals(stdinValue)
    expect(out.raw[0].input).to.equal('x')
  })

  it('should not read stdin when value is not "-"', async () => {
    sinon.stub(parser, 'readStdin').returns(stdinPromise)
    const out = await parse(['--myflag', 'foo'], {
      flags: {
        myflag: Flags.string({allowStdin: true}),
      },
    })

    expect(out.flags.myflag).to.equals('foo')
    expect(out.raw[0].input).to.equal('foo')
  })

  it('should read stdin as input for flag when allowStdin is "only" and when value is "-"', async () => {
    sinon.stub(parser, 'readStdin').returns(stdinPromise)
    const out = await parse(['--myflag', '-'], {
      flags: {
        myflag: Flags.string({allowStdin: 'only'}),
      },
    })

    expect(out.flags.myflag).to.equals(stdinValue)
    expect(out.raw[0].input).to.equal('x')
  })

  it('should read stdin as input for flag when allowStdin is "only" and no value is given', async () => {
    sinon.stub(parser, 'readStdin').returns(stdinPromise)
    const out = await parse(['--myflag'], {
      flags: {
        myflag: Flags.string({allowStdin: 'only'}),
      },
    })

    expect(out.flags.myflag).to.equals(stdinValue)
    expect(out.raw[0].input).to.equal('x')
  })

  it('should throw if allowStdin is "only" but value is not "-" or undefined', async () => {
    sinon.stub(parser, 'readStdin').returns(stdinPromise)
    try {
      await parse(['--myflag', 'INVALID'], {
        flags: {
          myflag: Flags.string({allowStdin: 'only'}),
        },
      })
      expect.fail('Should have thrown an error')
    } catch (error) {
      if (error instanceof CLIError) {
        expect(error.message).to.equal(
          'Flag --myflag can only be read from stdin. The value must be "-" or not provided at all.',
        )
      } else {
        expect.fail('Should have thrown a CLIError')
      }
    }
  })

  it('should read stdin as input for flag when allowStdin is "only" and no value is given, and a second flag is used after', async () => {
    sinon.stub(parser, 'readStdin').returns(stdinPromise)
    const out = await parse(['--myflag', '--myflag2'], {
      flags: {
        myflag: Flags.string({allowStdin: 'only'}),
        myflag2: Flags.boolean(),
      },
    })

    expect(out.flags.myflag).to.equals(stdinValue)
    expect(out.raw[0].input).to.equal('x')
  })

  describe('variadic args', () => {
    describe('definition-time validation', () => {
      it('throws when more than one arg has multiple: true', async () => {
        try {
          await parse(['a', 'b'], {
            args: {
              first: Args.string({multiple: true}),
              second: Args.string({multiple: true, required: true}),
            },
          })
          assert.fail('Expected error')
        } catch (error: unknown) {
          if (error instanceof Error) {
            expect(error.message).to.include('only one variadic arg')
          } else {
            assert.fail('Expected an Error instance')
          }
        }
      })

      it('throws when an optional arg follows a variadic arg', async () => {
        try {
          await parse(['a', 'b'], {
            args: {
              first: Args.string({multiple: true}),
              second: Args.string(),
            },
          })
          assert.fail('Expected error')
        } catch (error: unknown) {
          if (error instanceof Error) {
            expect(error.message).to.include('args after a variadic arg must be required')
          } else {
            assert.fail('Expected an Error instance')
          }
        }
      })

      it('throws when an optional arg precedes a variadic arg', async () => {
        try {
          await parse(['a', 'b'], {
            args: {
              first: Args.string(),
              second: Args.string({multiple: true}),
            },
          })
          assert.fail('Expected error')
        } catch (error: unknown) {
          if (error instanceof Error) {
            expect(error.message).to.include('args before a variadic arg must be required')
          } else {
            assert.fail('Expected an Error instance')
          }
        }
      })

      it('allows a required arg after a variadic arg', async () => {
        const out = await parse(['a', 'b'], {
          args: {
            source: Args.string({multiple: true}),
            dest: Args.string({required: true}),
          },
        })
        expect(out.args).to.deep.equal({source: ['a'], dest: 'b'})
      })
    })

    describe('parsing', () => {
      it('variadic as only arg', async () => {
        const out = await parse(['a', 'b', 'c'], {
          args: {
            files: Args.string({multiple: true}),
          },
        })
        expect(out.args).to.deep.equal({files: ['a', 'b', 'c']})
        expect(out.argv).to.deep.equal(['a', 'b', 'c'])
      })

      it('variadic as last arg', async () => {
        const out = await parse(['json', 'a', 'b', 'c'], {
          args: {
            format: Args.string({required: true}),
            files: Args.string({multiple: true}),
          },
        })
        expect(out.args).to.deep.equal({format: 'json', files: ['a', 'b', 'c']})
        expect(out.argv).to.deep.equal(['json', 'a', 'b', 'c'])
      })

      it('variadic as first arg with required trailing arg', async () => {
        const out = await parse(['a', 'b', 'c', './dest'], {
          args: {
            source: Args.string({multiple: true}),
            dest: Args.string({required: true}),
          },
        })
        expect(out.args).to.deep.equal({source: ['a', 'b', 'c'], dest: './dest'})
        expect(out.argv).to.deep.equal(['a', 'b', 'c', './dest'])
      })

      it('variadic arg in the middle', async () => {
        const out = await parse(['tar', 'a', 'b', 'c', './out.tar'], {
          args: {
            format: Args.string({required: true}),
            source: Args.string({multiple: true}),
            dest: Args.string({required: true}),
          },
        })
        expect(out.args).to.deep.equal({format: 'tar', source: ['a', 'b', 'c'], dest: './out.tar'})
        expect(out.argv).to.deep.equal(['tar', 'a', 'b', 'c', './out.tar'])
      })

      it('variadic arg with single value', async () => {
        const out = await parse(['a', './dest'], {
          args: {
            source: Args.string({multiple: true}),
            dest: Args.string({required: true}),
          },
        })
        expect(out.args).to.deep.equal({source: ['a'], dest: './dest'})
      })

      it('variadic arg with no values when not required', async () => {
        const out = await parse([], {
          args: {
            files: Args.string({multiple: true}),
          },
        })
        expect(out.args).to.deep.equal({})
      })

      it('variadic arg with array default when no values provided', async () => {
        const out = await parse([], {
          args: {
            files: Args.string({multiple: true, default: ['a', 'b']}),
          },
        })
        expect(out.args).to.deep.equal({files: ['a', 'b']})
        expect(out.argv).to.deep.equal(['a', 'b'])
      })

      it('variadic arg ignores array default when values are provided', async () => {
        const out = await parse(['x', 'y'], {
          args: {
            files: Args.string({multiple: true, default: ['a', 'b']}),
          },
        })
        expect(out.args).to.deep.equal({files: ['x', 'y']})
        expect(out.argv).to.deep.equal(['x', 'y'])
      })

      it('variadic required arg with no values throws', async () => {
        try {
          await parse([], {
            args: {
              files: Args.string({multiple: true, required: true}),
            },
          })
          assert.fail('Expected error')
        } catch (error: unknown) {
          if (error instanceof Error) {
            expect(error.message).to.include('Missing 1 required arg')
          } else {
            assert.fail('Expected an Error instance')
          }
        }
      })

      it('variadic arg with flags interspersed', async () => {
        const out = await parse(['a', '--flag', 'val', 'b', 'c'], {
          args: {
            files: Args.string({multiple: true}),
          },
          flags: {
            flag: Flags.string(),
          },
        })
        expect(out.args).to.deep.equal({files: ['a', 'b', 'c']})
        expect(out.flags).to.deep.equal({flag: 'val'})
      })

      it('variadic arg with flags interspersed and trailing required arg', async () => {
        const out = await parse(['a', '--flag', 'val', 'b', 'c', '/dest'], {
          args: {
            files: Args.string({multiple: true, required: true}),
            dest: Args.string({required: true}),
          },
          flags: {
            flag: Flags.string(),
          },
        })
        expect(out.args).to.deep.equal({files: ['a', 'b', 'c'], dest: '/dest'})
        expect(out.flags).to.deep.equal({flag: 'val'})
      })

      it('variadic arg with boolean flag interspersed', async () => {
        const out = await parse(['--verbose', 'a', 'b', '-f', 'c'], {
          args: {
            files: Args.string({multiple: true}),
          },
          flags: {
            verbose: Flags.boolean({char: 'v'}),
            force: Flags.boolean({char: 'f'}),
          },
        })
        expect(out.args).to.deep.equal({files: ['a', 'b', 'c']})
        expect(out.flags).to.deep.equal({verbose: true, force: true})
      })

      it('variadic arg with flags interspersed and leading required arg', async () => {
        const out = await parse(['src', 'a', '--flag=val', 'b', 'c'], {
          args: {
            source: Args.string({required: true}),
            files: Args.string({multiple: true}),
          },
          flags: {
            flag: Flags.string(),
          },
        })
        expect(out.args).to.deep.equal({source: 'src', files: ['a', 'b', 'c']})
        expect(out.flags).to.deep.equal({flag: 'val'})
      })

      it('variadic middle arg with flags interspersed and both leading and trailing required args', async () => {
        const out = await parse(['src', '--verbose', 'a', 'b', '--flag', 'val', 'c', '/dest'], {
          args: {
            source: Args.string({required: true}),
            files: Args.string({multiple: true, required: true}),
            dest: Args.string({required: true}),
          },
          flags: {
            verbose: Flags.boolean(),
            flag: Flags.string(),
          },
        })
        expect(out.args).to.deep.equal({source: 'src', files: ['a', 'b', 'c'], dest: '/dest'})
        expect(out.flags).to.deep.equal({verbose: true, flag: 'val'})
      })

      it('variadic integer arg', async () => {
        const out = await parse(['1', '2', '3'], {
          args: {
            nums: Args.integer({multiple: true}),
          },
        })
        expect(out.args).to.deep.equal({nums: [1, 2, 3]})
      })

      it('variadic arg with options validation rejects invalid', async () => {
        try {
          await parse(['a', 'b', 'invalid'], {
            args: {
              vals: Args.string({multiple: true, options: ['a', 'b', 'c']}),
            },
          })
          assert.fail('Expected error')
        } catch (error: unknown) {
          if (error instanceof Error) {
            expect(error.message).to.include('Expected invalid to be one of')
          } else {
            assert.fail('Expected an Error instance')
          }
        }
      })

      it('variadic arg with valid options', async () => {
        const out = await parse(['a', 'b', 'c'], {
          args: {
            vals: Args.string({multiple: true, options: ['a', 'b', 'c']}),
          },
        })
        expect(out.args).to.deep.equal({vals: ['a', 'b', 'c']})
      })

      it('does not throw UnexpectedArgsError with variadic args', async () => {
        const out = await parse(['a', 'b', 'c', 'd', 'e'], {
          args: {
            files: Args.string({multiple: true}),
          },
        })
        expect(out.args).to.deep.equal({files: ['a', 'b', 'c', 'd', 'e']})
      })
    })
  })
})
