# B4K

B4K is a K interpreter for the [b4](https://github.com/tangentstorm/b4)
virtual machine, in b4 assembly. It follows the rules of IK, the K
interpreter in TypeScript (`ik/`, issue #21), and it shares the primitives
of implish on b4.

**Implish on b4 stays left to right.** B4K is a second interpreter:

| Code                   | `b4/imp-b4`       | `b4k/b4k`         |
|------------------------|-------------------|-------------------|
| `1 + 2 * 3`            | `(1 + 2) * 3` = 9 | `1 + (2 * 3)` = 7 |
| `rev 1 2 3 + 10 20 30` | 13 22 31          | 33 22 11          |

## Run it

```bash
b4k/b4k -e '2 + 3 * 5'     # prints 17
b4k/b4k                    # line repl (-q: no prompt)
B4I=~/ver/b4/imp/pas/b4i b4k/b4k -e '2 + 3 * 5'   # on the Pascal vm
b4k/test                   # the tests (needs npm ci)
IK=path/to/ik/ik b4k/test  # also run the shared tests on IK
```

It needs a b4 checkout at `~/ver/b4` (or set `B4=...`), and only reads it.
The driver is that of implish, `b4/imp-b4.mjs`. So the prompt, and the
messages when the vm fails, say `imp-b4`.

## The rules

Code runs right to left, with no precedence.

1. A dyad takes the whole expression on its right: `2 + 3 * 5` is 17.
2. A prefix verb takes the whole expression on its right:
   `rev a + 10 * a` is `rev (a + (10 * a))`.
3. A set-word takes the whole expression on its right: `x: 2 + 3 * 4`.
4. A verb with too few arguments is a value: `+ 1` is `+[1]`.
5. A comma is a verb: join after a term (`1 2 , 3`), and enlist as a
   prefix (`, 5` is `[5]`). It does not end a clause, as in implish.
6. `;` and `|` end a statement.

With `a: 1 + ! 3`, the line `rev a , + 10 * a` gives
`[+[10 20 30]; 3, 2, 1]`, the same as IK. The `+` has nothing on its left,
so it is a prefix verb and gives the function `+[10 20 30]`. The comma joins
that to `a`, and `rev` reverses the result.

## How it shares the b4 primitives

`b4i` loads four files, in this order:

1. `b4a/pre.b4a` (from b4): matchers for the lexer
2. `b4/mm.b4a`: memory
3. `b4/imp.b4a`: implish on b4, with no change
4. `b4k/b4k.b4a`: the parser and the evaluator of B4K

So B4K calls the words of `imp.b4a` for `+ - * ^ ! rev`, arrays, variables,
output and tokens. There is no second copy of them. `b4k.b4a` adds only what
implish on b4 does not have: lists, join, enlist, and a `rev` that gives
lists to the shared `rev`. `b4k/test` fails if `b4k.b4a` defines a word that
the shared files have, other than `imp-eval`. That word is the entry point
for the drivers.

The left-to-right evaluator of implish is loaded too, but B4K does not use
it. It takes about 1.7k of the 32k for code.

## Limits

- The verbs are `+ - * ^ ! rev` and `,`. All but `rev` and `,` take int
  arrays only. `!` takes one int.
- Ints have 32 bits and wrap. There are no floats, strings or symbols.
- There is no `( )`, `[ ]`, `f[a; b]` or `:name`.
- There is no indexing yet: `a 1` is an error (in IK it is `a[1]`).
- There is no composition (`rev !`) and no nil: both are errors.
- Verbs have only one form each: `- 5` is the function `-[5]`, not -5.
  Verbs need spaces around them, as in implish.
- About 11 calls can be active at once, because the control stack of b4 has
  256 cells. More is an error (`nested too deeply`).
- The memory for values is 26k. Running out is an error, and the variables
  keep their values.
- Some error messages are shorter than those of IK.

## Files

- `b4k.b4a`: the interpreter
- `b4k`: the command. `b4i-k` makes `b4i` load `b4k.b4a` as the last file
- `b4k-tests.org`: tests with the same results on B4K and IK
- `b4k-only-tests.org`: tests of the limits
- `run-tests.mjs`, `test`: the test runner
