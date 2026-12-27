# IK

IK is a K interpreter in TypeScript. It uses the evaluation rules of K,
and it shares the primitives of implish.

**Implish stays left to right.** IK is a second interpreter. It does not
change how implish runs code:

| Code                   | implish            | IK                  |
|------------------------|--------------------|---------------------|
| `1 + 2 * 3`            | `(1 + 2) * 3` = 9  | `1 + (2 * 3)` = 7   |
| `rev 1 2 3 + 10 20 30` | 13 22 31           | 33 22 11            |

## Run it

```bash
npm ci
npm run build
npm run ik        # REPL (or: ./ik/ik)
./ik/ik -q        # quiet mode, no prompt, for tests and pipes
npm run test:ik   # the IK tests
```

`/reset` clears all words that you defined. `npm test` runs the implish
tests and the IK tests.

## The rules

You read code left to right, but it runs right to left. There is no
precedence.

1. **A dyad takes the whole expression to its right.** A dyad is a verb
   with two arguments that has a noun on its left. `2 + 3 * 5` is
   `2 + (3 * 5)` = 17.
2. **A monad takes the whole expression to its right.** A verb with no
   noun on its left is a prefix verb. `rev a + 10 * a` is
   `rev (a + (10 * a))`. To stop it, use `( )`: `(rev a) + 10 * a`.
3. **A verb with too few arguments gives a projection.** `+ 2 * 3` is
   `+[6]`, and `2 +` is `+[2]`. To give more than one argument, use
   `f[a; b]`, or `a f b` for a dyad.
4. **A noun with a term after it is applied to the whole expression to
   its right.** If the value is a function, IK calls it: `(rev !) 5`. If
   it is data, IK indexes it: `a 1 + 1` is `a[2]`. So there are no
   postfix verbs. A `( )` group and `f[a]` are always nouns.
5. **A set-word takes the whole expression to its right.**
   `x: 2 + 3 * 4` sets x to 14.
6. **Arguments run right to left**, also in `f[a; b]`. `x + x: 5` is 10.
   The word that is called or indexed is looked up after its arguments run.
   `ite`, `while` and `cond` are lazy: `ite[c; a; b]` passes the code of the
   arguments, and only the code that is needed runs. A projection such as
   `ite[c]` is lazy too. Its code runs when the last argument arrives. All
   other calls, such as `ite[c; a] b`, compute the argument first.
7. **A comma is a verb.** After a noun it is join: `1 2 , 3 4` is
   `1 2 3 4`. As a prefix it is enlist: `, 5` is a list with one item. It
   does not end a clause, as it does in implish.
8. **`;`, `|` and newlines end a statement.** Statements run left to
   right. Each statement is parsed after the one before it runs.

A word is a verb if it holds a function when its statement is parsed. A
function literal `{ }` that uses `x`, `y` or `z` is a verb too, so
`3 {x + y} 5` works.

## Tokens

IK uses the loader of implish (`imp-load.mts`), so it reads implish tokens
and not all K text:

- Put a space on each side of a verb: `1 + 2`, `a , b`.
- Verbs have the implish names: `! 5`, `rev`, `count`, `flip`. A symbol
  such as `+` has only its dyadic form. It has no monadic form (in K,
  monadic `+` is flip).
- `[ ]` is a data block. It is not run. `( )` runs code and gives the last
  value, so `(1; 2)` is 2 and not a list.
- `|` ends a statement.
- Brackets cannot follow a `)`: use `(f) 5`, or a name, and not `(f)[5]`.

## Files

- `ik-parse.mts`: the parser (token tree to syntax tree)
- `ik-eval.mts`: the evaluator. `IkEvaluator` extends the implish
  `ImpEvaluator`, and replaces the parts that decide evaluation order.
- `ik-words.mts`: the word dictionary. It takes all primitives from
  `createImpWords()` in `imp-defs.mts`.
- `ik-cmd.mts`, `ik`: the REPL
- `test/`: the tests

To add a primitive, add it to `imp-defs.mts`. Then both languages have it.
`ik-words.mts` only adds the names `,` and `,:` for `concat` and `enlist`,
and adapts the words that read or run code (`?`, `set`, `value`,
`imparse`, `ite`, `while`, `cond`).

The two languages have separate dictionaries. A word that you define in one
is not known in the other.
