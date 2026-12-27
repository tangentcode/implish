/** IK parser
 *
 * Turns a token tree from imp-load into a small syntax tree (Node) that
 * ik-eval runs. IK reads the same tokens as implish, but it uses the
 * rules of K:
 *
 *  - Code runs right to left. There is no precedence.
 *  - A dyad (arity-2 verb after a noun) takes the whole expression to its
 *    right as its right argument:  2 + 3 * 5  is  2 + (3 * 5).
 *  - A monad (prefix verb) takes the whole expression to its right as its
 *    argument:  rev a + 10 * a  is  rev (a + (10 * a)).
 *  - A noun with a term after it is applied to the whole expression to its
 *    right:  x 1  is  x[1]  and  (rev !) 5  is  rev (! 5).
 *  - A set-word takes the whole expression to its right.
 *  - A comma is a verb: join after a noun, enlist as a prefix.
 *  - Only ; | and newlines end a statement.
 *
 * See ik/README.md for the full description.
 */
import * as imp from '../imp-core.mjs'
import {ImpT, ImpVal, ImpQ, SymT, ImpC, ImpJsfA, ImpIfnA, ImpLst} from '../imp-core.mjs'
import {impShow} from '../imp-show.mjs'
import {scanArity} from '../imp-eval.mjs'

export type WordDict = Record<string, ImpVal>

/** Extra attributes that IK puts on some words (see ik-words.mts). */
export type IkJsfA = ImpJsfA & {
  lazy?: boolean     // f[a; b] passes the code of each argument, not its value
  rawArg?: boolean   // a prefix use passes the next token as it is (the ? word)
}

/** Names of the comma verbs in the word dictionary, as in K. */
export const JOIN = ',', ENLIST = ',:'

export type Node =
  | {k: 'val', v: ImpVal}                     // literal, or source list that eval() handles
  | {k: 'quote', v: ImpVal}                   // a token passed as it is, never run (? arg)
  | {k: 'ref', name: string}                  // a word used as a noun
  | {k: 'get', name: string}                  // :foo
  | {k: 'set', name: string, rhs: Node}       // foo: expr
  | {k: 'verb', name?: string, src?: ImpVal}  // a verb, not applied
  | {k: 'call', fn: Node, args: Node[]}       // verb applied to args (maybe partial)
  | {k: 'apply', fn: Node, arg: Node}         // noun applied to a term: call or index
  | {k: 'compose', f: Node, g: Node}          // f g with no argument: f after g

// Part of speech of an item, found at parse time
type Kind =
  | {pos: 'noun', node: Node}
  | {pos: 'verb', node: Node, arity: number, raw?: boolean}
  | {pos: 'set', name: string}

export function isVerbVal(x: ImpVal | undefined): boolean {
  return !!x && (x[0] === ImpT.JSF || x[0] === ImpT.IFN)
}

function getArity(x: ImpVal): number {
  return (x[1] as ImpJsfA | ImpIfnA).arity
}

/** Is name a fold (+/) or a scan (+\) of a built-in dyad? */
export function isFold(name: string, dict: WordDict): boolean {
  if (!(name.endsWith('/') || name.endsWith('\\'))) return false
  const base = dict[name.slice(0, -1)]
  return !!base && base[0] === ImpT.JSF && base[1].arity === 2
}

/** Split tokens on ; | and newlines. A comma does not split: it is a verb.
 *  Returns [] for no tokens. */
export function splitItems(items: ImpVal[]): ImpVal[][] {
  if (items.length === 0) return []
  const out: ImpVal[][] = [[]]
  for (const x of items) {
    if (ImpQ.endsExpr(x)) out.push([])
    else out[out.length - 1].push(x)
  }
  return out
}

/** Join adjacent number tokens into INTs/NUMs, and adjacent backtick
 *  symbols into SYMs. This is purely lexical: 1 2 3 is one strand. */
export function formStrands(items: ImpVal[]): ImpVal[] {
  const isNum = (x: ImpVal) => x[0] === ImpT.INT || x[0] === ImpT.NUM
  const isBqt = (x: ImpVal) => ImpQ.isSym(x) && x[1].kind === SymT.BQT
  const out: ImpVal[] = []
  let i = 0
  while (i < items.length) {
    const same = isNum(items[i]) ? isNum : isBqt(items[i]) ? isBqt : null
    let j = i + 1
    if (same) while (j < items.length && same(items[j])) j++
    const run = items.slice(i, j)
    if (run.length === 1) out.push(run[0])
    else if (same === isBqt) out.push(ImpC.syms(run.map(x => x[2] as symbol)))
    else {
      const nums = run.map(x => x[2] as number)
      out.push(run.some(x => x[0] === ImpT.NUM) ? ImpC.nums(nums) : ImpC.ints(nums))
    }
    i = j
  }
  return out
}

/** Read a [ ] block as data. Nothing is looked up or run.
 *  Strands are formed, ; and , separate items (and are dropped),
 *  and nested [ ] blocks are read the same way. Other nested lists
 *  ( ), { }, '[ ], name[ ] stay as they are. */
export function readData(x: ImpLst): ImpLst {
  const items = formStrands(x[2])
    .filter(item => item[0] !== ImpT.SEP)
    .map(item => (ImpQ.isLst(item) && item[1].open === '[') ? readData(item) : item)
  return imp.lst(x[1], items)
}

/** Parse code one statement at a time. The caller runs each statement
 *  before it asks for the next one, so words that a statement defines are
 *  known when the next statement is parsed. */
export function* statements(items: ImpVal[], dict: WordDict): Generator<Node, void, void> {
  for (const stmt of splitItems(items)) {
    if (stmt.length > 0) yield new Parser(formStrands(stmt), dict).expr()
  }
}

/** The parser for one statement. */
class Parser {
  pos = 0
  constructor(private items: ImpVal[], private dict: WordDict) {}

  done(): boolean { return this.pos >= this.items.length }

  /** Classify an item. A word that holds a function is a verb, and so is
   *  a function literal that uses x, y or z. A ( ) group and a projection
   *  f[ ] are nouns, as in K. If their value is a function, it is applied
   *  when the code runs. */
  kind(x: ImpVal): Kind {
    if (ImpQ.isComma(x)) return {pos: 'verb', node: {k: 'verb', name: JOIN}, arity: 2}
    if (ImpQ.isSym(x)) {
      const name = x[2].description!
      switch (x[1].kind) {
        case SymT.RAW: {
          const w = this.dict[name]
          if (isVerbVal(w)) {
            return {pos: 'verb', node: {k: 'verb', name}, arity: getArity(w),
                    raw: !!(w[1] as IkJsfA).rawArg}
          }
          if (w === undefined && isFold(name, this.dict)) {
            return {pos: 'verb', node: {k: 'verb', name}, arity: 1}
          }
          return {pos: 'noun', node: {k: 'ref', name}}
        }
        case SymT.SET: return {pos: 'set', name}
        case SymT.GET: return {pos: 'noun', node: {k: 'get', name}}
        // The loader reads ,x as an unquote. Outside a quasiquote it would
        // be a silent wrong result, so it is an error.
        case SymT.UNQ: throw `put a space after the comma: , ${name}`
        default: return {pos: 'noun', node: {k: 'val', v: x}}
      }
    }
    if (ImpQ.isLst(x) && x[1].open === '{') {
      const arity = scanArity(x[2])
      if (arity > 0) return {pos: 'verb', node: {k: 'verb', src: x}, arity}
    }
    // A function value in the tree (from the embedding API or an unquote)
    if (isVerbVal(x)) return {pos: 'verb', node: {k: 'verb', src: x}, arity: getArity(x)}
    return {pos: 'noun', node: {k: 'val', v: x}}
  }

  /** expr := set-word expr | verb [expr] | noun tail */
  expr(): Node {
    const k = this.kind(this.items[this.pos++])
    if (k.pos === 'set') {
      if (this.done()) throw `SET symbol ${k.name} has no right-hand side`
      return {k: 'set', name: k.name, rhs: this.expr()}
    }
    if (k.pos === 'noun') return this.tail(k.node)
    if (k.raw) {
      const args: Node[] = this.done() ? [] : [{k: 'quote', v: this.items[this.pos++]}]
      if (!this.done()) throw "too many words after " + mName(k.node)
      return {k: 'call', fn: k.node, args}
    }
    if (k.arity === 0) return this.tail({k: 'call', fn: k.node, args: []})
    if (this.done()) return k.node   // a verb as a value
    const isComma = k.node.k === 'verb' && k.node.name === JOIN
    const fn: Node = isComma ? {k: 'verb', name: ENLIST} : k.node
    const arg = this.expr()
    // f g with no noun: composition
    if ((isComma || k.arity === 1) && (arg.k === 'verb' || arg.k === 'compose')) {
      return {k: 'compose', f: fn, g: arg}
    }
    // A verb that needs more arguments gives a projection:  + 1  is  +[1]
    return {k: 'call', fn, args: [arg]}
  }

  /** tail := nothing | dyad [expr] | expr   (after a noun) */
  tail(left: Node): Node {
    if (this.done()) return left
    const k = this.kind(this.items[this.pos])
    if (k.pos === 'verb' && k.arity === 2) {
      this.pos++
      if (this.done()) return {k: 'call', fn: k.node, args: [left]}   // 2 +  is +[2]
      return {k: 'call', fn: k.node, args: [left, this.expr()]}
    }
    return {k: 'apply', fn: left, arg: this.expr()}
  }
}

// ---------------------------------------------------------------------------
// Showing the syntax tree as M-expressions (for the imparse word)

function mCall(name: string, args: ImpVal[]): ImpVal {
  return imp.lst({open: name + '[', close: ']'},
    args.flatMap((a, i) => i > 0 ? [ImpC.sep(';'), a] : [a]))
}

function mName(n: Node): string { return impShow(toMExpr(n)) }

export function toMExpr(n: Node): ImpVal {
  switch (n.k) {
    case 'val':
    case 'quote': return n.v
    case 'ref': return ImpC.sym(Symbol(n.name), SymT.RAW)
    case 'get': return mCall('get', [ImpC.sym(Symbol(n.name), SymT.BQT)])
    case 'set': return mCall('set', [ImpC.sym(Symbol(n.name), SymT.BQT), toMExpr(n.rhs)])
    case 'verb': return n.name !== undefined ? ImpC.sym(Symbol(n.name), SymT.RAW) : n.src!
    case 'compose': return imp.lst({open: '(', close: ')'}, [toMExpr(n.f), toMExpr(n.g)])
    case 'call': return mCall(mName(n.fn), n.args.map(toMExpr))
    case 'apply': return n.fn.k === 'ref'
      ? mCall(n.fn.name, [toMExpr(n.arg)])
      : mCall('at', [toMExpr(n.fn), toMExpr(n.arg)])
  }
}

/** Parse a token tree and return it as M-expressions. It does not run
 *  anything, so words that the code itself defines are not known yet. */
export function ikParse(tree: ImpVal, dict: WordDict): ImpVal {
  if (!ImpQ.isTop(tree) && !ImpQ.isLst(tree)) return tree
  const out: ImpVal[] = []
  for (const stmt of statements(tree[2], dict)) {
    if (out.length) out.push(ImpC.sep(';'))
    out.push(toMExpr(stmt))
  }
  return ImpC.top(out)
}
