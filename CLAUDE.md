# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Workflow rules (root-cause rule, branches and PRs, who merges, deploy) are in [AGENTS.md](AGENTS.md). Follow them.

## Project Overview

Implish is a tiny, ultraportable programming language designed to be embedded across different tech stacks. It combines an imperative core (inspired by Eric Hehner's "A Practical Theory of Programming") with functional, array-centric features borrowed from APL/K/J/Nial.

Key principles:
- Programs are specifications of behavior that result in changes to named variables
- Code-as-data: simple token tree syntax that can be extended via domain-specific languages
- Portable across platforms (currently TypeScript/Node.js implementation)

## Commands

### Build and Development
```bash
# Compile TypeScript to JavaScript (outputs to dist/)
npm run build

# Watch mode for continuous compilation
npm run watch

# Run the Node.js REPL
node dist/imp-cmd.mjs

# Run the REPL in quiet mode (no prompt, useful for testing)
node dist/imp-cmd.mjs -q
# or
node dist/imp-cmd.mjs --quiet

# Start the browser development server (with hot reload)
npm run dev

# Preview the built site
npm run preview
```

### Testing
`npm test` builds, then runs every `TEST` heading in `imp-tests.org`, `prim-tests.org` and
`test/*.org` through the quiet REPL (`test/run-org-tests.mjs`, no dependencies).
It also runs the WebSocket kernel tests (`test/impws.test.mjs`).
Add regression tests for each fixed issue in `test/issue-N.org` (fixtures in `test/fixtures/`).

`b4/test` runs the tanco suites: `imp-tests.org` and `prim-tests.org` on TS, plus the b4 suites
(`b4/b4-tests.org` on both TS and b4, `b4/b4-only-tests.org` on b4).
To run one suite: `tanco run -t imp-tests.org -c "'./imp -q'"` (note the inner quotes).

The REPL supports a `-q` or `--quiet` flag that suppresses the prompt, making it easier to pipe test cases and compare outputs.

### Implish on b4
`b4/imp-b4 -e '1 + 2'` evaluates implish on the b4 vm (`~/ver/b4`, or `B4=...`).
The interpreter is b4 assembly in `b4/imp.b4a`, loaded after b4's
`b4a/pre.b4a` (its lexer's matchers) and `b4/mm.b4a` (memory);
`b4/imp-b4.mjs` only feeds it source lines. Plan and milestones: `docs/b4.org`.
`web/b4.html` runs the same code in the browser on b4's js vm (vendored in
`vendor/b4/`) from `web/b4-image.json`; after changing `b4/imp.b4a` or
`b4/mm.b4a`, regenerate it with `B4I=.b4-build/release/b4i node b4/mkimage.mjs`
(`b4/test` fails while it is stale).

### B4K, a K interpreter on b4
`b4k/b4k -e '2 + 3 * 5'` evaluates K on the b4 vm: right to left, and each verb
takes the whole expression on its right. `b4k/b4k.b4a` loads on top of the
unchanged `b4/imp.b4a` and uses its primitives, so a change there can change B4K:
run `b4k/test` too. Implish itself stays left to right. See `b4k/README.md`.

## Architecture

### Core Modules (*.mts files)

**imp-core.mts**: Type system and data structures
- `ImpVal`: Discriminated union for all implish values (INT, NUM, STR, SYM, LST, etc.)
- `ImpT`: Enum of value types (TOP, INT, NUM, STR, SYM, LST, SEP, JSF, JDY, NIL, etc.)
- `SymT`: Enum of symbol variants (RAW, SET, GET, LIT, FILE, URL, etc.)
- `ImpP`: Parts of speech (V=verb, N=noun, O=operator, S=setter, etc.)
- `JSF`: JavaScript function wrapper (with arity)
- `JDY`: JavaScript dyad (infix operator)
- `SymTable`: Symbol interning table
- `TreeBuilder`: Generic tree construction utility

**imp-load.mts**: Lexer/parser ("code-as-data" loader)
- `ImpLoader`: Converts strings to token trees
- `lexerTable`: Regex-based token matching (numbers, strings, symbols, delimiters)
- `load()`: Main entry point to parse implish code
- Handles nested structures with `[`, `(`, `{`, and `.:`...`:.` comments
- Symbol prefixes: `%file`, `:get`, `foo:` set, `'lit`, `` `quote``, `.msg`, `!msg2`, `@ann`, `#ish`, `/refn`, `?err`, `,unq`

**imp-eval.mts**: Evaluator/interpreter
- `ImpEvaluator`: Stack-based evaluator using "parts of speech" for parsing
- `impWords`: Global dictionary of built-in functions
- Handles assignment (`x: 123`), function calls, infix operators, strands (juxtaposed values)
- Async evaluation (supports Promise-returning functions)
- `nextItem()`: Advances through token stream, resolving symbols
- `collectStrand()`: Handles numeric/symbol vectors (e.g., `1 2 3` → INTs vector)
- `modifyNoun()`: Applies infix operators (dyads) to nouns
- `modifyVerb()`: Handles verb composition and adverbs
- `quasiquote()`: Evaluates backtick-quoted expressions with unquote (`,x`)

**imp-show.mts**: Serializer
- `ImpWriter.show()`: Converts ImpVal back to implish source code
- `impShow()`: Public API for showing values

**imp-cmd.mts**: REPL (Read-Eval-Print Loop)
- Interactive shell with readline support
- Tab completion for file paths (`%path`) and word names
- History persistence in `~/.imp-history`
- Handles multi-line input (unclosed delimiters)

**imp-ws.mts**, **impws.mts**: WebSocket kernel for a browser REPL, and its command line
- Jupyter-shaped JSON over `ws://127.0.0.1:4445`; see `docs/impws.md`
- One environment for all connections; requests run one at a time
- Only known web origins may connect, because implish code can run anything
- Tests: `test/impws.test.mjs`

**lib-file.mts**: File path utilities
- `toNativePath()`: Converts implish paths (`%/d/path`) to OS paths (`d:/path` on Windows)
- `toImplishPath()`: Reverse conversion
- `parsePartialPath()`: For tab completion
- Windows drive handling: `%/` lists drives, `%/c/` is C:/, etc.

### Built-in Words (imp-defs.mts)

Arithmetic (element-wise for vectors):
- `+`, `-`, `*`, `%` (integer division)

Functions:
- `!`: Range/iota (e.g., `! 5` → `0 1 2 3 4`)
- `rd`: Read file/URL (async)
- `wr`: Write file (async)
- `e?`: File exists check
- `rm`: Remove file
- `load`: Parse implish code from string or file
- `eval`: Evaluate JavaScript expression (dangerous, use cautiously)
- `echo`: Print value to console
- `show`: Convert value to string representation
- `xmls`: Convert value to XML
- `look`: Show value of a word
- `part`: Get part of speech for a value
- `type?`: Get type of a value

Adverbs (higher-order functions):
- `each[f; x]`: Apply function `f` to each element of `x`
  - Example: `each[{* 2 x}; 5 7 2]` → `10 14 4`
  - Works on atoms, vectors (INTs, NUMs), and lists
  - Preserves the structure of the input (INTs → INTs, lists → lists)
- `each2[f; x; y]`: Apply dyadic function `f` pairwise to elements of `x` and `y`
  - Example: `each2[+; 2 7 9; 1 3 4]` → `[3, 10, 13]`
  - Atom spreading: if `x` or `y` is an atom, it's used for all pairs
  - Example: `each2[+; 5; 1 3 4]` → `[6, 8, 9]`

### Adding New Words to Implish

To add a new built-in function to implish:

1. **Edit imp-defs.mts** where `createImpWords()` function is defined (around line 328)
2. **Add your word** to the `impWords` object using this pattern:
   ```typescript
   'wordname': imp.jsf((arg1, arg2, ...) => {
     // Your implementation here
     // Return an ImpVal (use ImpC.int(), ImpC.str(), ImpC.sym(), etc.)
   }, arity),
   ```
3. **Choose the correct arity** (number of arguments):
   - 0 for nullary functions (no arguments)
   - 1 for unary functions (one argument)
   - 2 for binary functions (two arguments)
4. **Return values** using constructors from ImpC:
   - `ImpC.int(n)` for integers
   - `ImpC.num(n)` for floats
   - `ImpC.str(s)` for strings
   - `ImpC.sym(Symbol('name'), SymT.RAW)` for symbols
   - `ImpC.ints([...])` for integer vectors
   - `ImpC.nums([...])` for float vectors
   - `ImpC.syms([...])` for symbol vectors
   - `imp.lst(type, [...])` for lists
   - `NIL` for nil/void
5. **Rebuild**: Run `npm run build`
6. **Test**: The MCP server will automatically load the fresh code on next eval

Example:
```typescript
'double': imp.jsf(x => {
  if (x[0] === ImpT.INT) {
    return ImpC.int((x[2] as number) * 2)
  }
  throw "double expects an integer"
}, 1),
```

### Important Patterns

**Strands**: Juxtaposed values form vectors
```implish
x: 1 2 3        .: creates INTs vector :.
y: `foo `bar    .: creates SYMs vector :.
```

**Assignment chains**: Right-associative
```implish
a: b: 123       .: sets both a and b to 123 :.
```

**Projection syntax**: Partial/total application
```implish
f[1 2 3]        .: calls f with args [1, 2, 3] :.
f[a; b]         .: calls f with args a and b (semicolon separates) :.
```

**Symbol variants affect evaluation**:
- `foo` → look up word, evaluate
- `foo:` → assignment target (set-word)
- `:foo` → get value of word without further evaluation (get-word)
- `'foo` → literal symbol (lit-word)
- `` `foo`` → quoted symbol (backtick)
- `%foo/bar` → file path
- `http://...` → URL (auto-detected)

**Quasiquotation**: Backtick quotes, comma unquotes
```implish
x: 42
`[1 + ,x]       .: evaluates to [1 + 42] :.
```

### Web Build and Deployment

The browser version of implish is served at **implish.org**.

- Source: `web/` directory (entry point: `web/index.html`)
- Build output: `dist-web/` directory
- Build tool: Vite (configured in `vite.config.js`)

```bash
# Build the web version (outputs to dist-web/)
npx vite build

# Dev server with hot reload
npm run dev

# Preview the built site locally
npm run preview
```

The Vite build automatically runs `npm run build` (TypeScript compilation) first via the `ensureCoreBuild` plugin, then bundles everything for the browser.

**Deployment**: The swarm manages the implish board. Impbot merges a PR into `main` after it passes the Codex and MinBot checks, unless the issue has the `human-review` label. Local host scripts on `tcode` deploy the site: `/home/michal/ver/implish-redeploy` builds `origin/main` for https://implish.org/ (production), and `/home/michal/ver/implish-work-redeploy` builds `origin/work` for https://work.implish.org/ (staging). Each script runs `npx vite build` into a new release directory and switches the live symlink atomically; a failed build leaves the live site as it was. The last 3 releases are kept for rollback. See [AGENTS.md](AGENTS.md#deploy) for details. Do not deploy through GitHub Actions.

### TypeScript Details

- Uses ES2022 modules (`.mts` extension)
- Strict TypeScript with full type checking
- All source files in root directory
- Output goes to `dist/` directory (Node.js), `dist-web/` (browser)
- Discriminated unions for type safety (check `x[0]` for ImpT)
- Async/await throughout evaluation pipeline

### Known TODOs (from source comments)

- imp-load.mts: Nested `.: :. comments, unterminated strings, floats
- imp-eval.mts: Adverbs, prepositions, conjunctions (modifyVerb)
- docs/parse.md: PEG-style parse library not yet implemented

## Project Planning

**Current work is tracked in `plan.org`** - always check this file first to understand:
- Current refactoring efforts
- Architecture decisions
- Test cases and expected behaviors
- Implementation strategy

## Development Notes

- The evaluator uses a "parts of speech" approach (verbs, nouns, operators, etc.) rather than traditional precedence climbing
- Symbol resolution happens during evaluation, not parsing (late binding)
- The loader is deliberately simple: it only recognizes basic token types, leaving semantic interpretation to evaluators
- File paths use a unified syntax (`%/d/path` for Windows, `%/path` for Unix) to avoid platform-specific quoting issues
- always use the mcp server to execute implish code.
- ALWAYS use the mcp server to run implish!
- the implish mcp server reloads implish on each version. you don't have to worry about old versions being cached.
- the implish mcp server maintains state between calls, but reloads and clears state when you change one of its source files.
- you can use the reset_implish mp tool to reset the interpreter state without making a change