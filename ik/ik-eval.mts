/** IK evaluator
 *
 * Runs the syntax tree from ik-parse right to left, as in K. It extends the
 * implish evaluator to share its fold and scan operators, partial
 * application and function calls, and to be the "this" that the shared
 * primitives expect. It replaces everything that decides evaluation order.
 */
import * as imp from '../imp-core.mjs'
import {ImpT, ImpVal, ImpQ, NIL, SymT, ImpJsf, ImpC, ImpTop, ImpErr, ImpLst, ImpDct} from '../imp-core.mjs'
import {impShow} from '../imp-show.mjs'
import {ImpEvaluator, scanArity} from '../imp-eval.mjs'
import {statements, readData, splitItems, formStrands, isFold, isVerbVal,
        type Node, type IkJsfA} from './ik-parse.mjs'
import {createIkWords, codeArg, valueArg} from './ik-words.mjs'

/** The IK words. They are separate from the words of implish. */
export let ikWords: Record<string, ImpVal> = createIkWords()

/** Reset the word dictionary to built-ins only. */
export function resetIkWords() { ikWords = createIkWords() }

// The shared indexing primitive, also if the user stores a new "at".
const at = (createIkWords()['at'] as ImpJsf)[2]

export class IkEvaluator extends ImpEvaluator {
  words: Record<string, ImpVal> = ikWords

  constructor() { super([]) }

  /** Run the items of a list as code; return the value of each statement. */
  evalList = async (xs: ImpLst | ImpTop): Promise<ImpVal[]> => {
    const results: ImpVal[] = []
    for (const stmt of statements(xs[2], this.words)) results.push(await this.evalNode(stmt))
    return results
  }

  /** Run the items of a list as code; return the last value. */
  lastEval = async (xs: ImpLst | ImpTop): Promise<ImpVal> =>
    valueArg(xs) ?? (await this.evalList(xs)).pop() ?? NIL

  /** Look up a word. Fold (+/) and scan (+\) words are made on demand. */
  lookup = (name: string): ImpVal => {
    const w = this.words[name]
    if (w !== undefined) return w
    if (!isFold(name, this.words)) throw "undefined word: " + name
    const base = name.slice(0, -1)
    return name.endsWith('/')
      ? this.createFoldOperator(base, this.words[base])
      : this.createScanOperator(base, this.words[base])
  }

  evalNode = async (n: Node): Promise<ImpVal> => {
    switch (n.k) {
      case 'val': return await this.eval(n.v)
      case 'quote': return n.v
      case 'ref':
      case 'get': return this.lookup(n.name)
      case 'set': return this.words[n.name] = await this.evalNode(n.rhs)
      case 'verb': return n.name !== undefined ? this.lookup(n.name) : await this.eval(n.src!)
      case 'compose': {
        const g = await this.evalNode(n.g), f = await this.evalNode(n.f)
        const h = imp.jsf(async (...xs: ImpVal[]) =>
          await this.apply(f, [await this.apply(g, xs)]), (g[1] as IkJsfA).arity)
        return this.keepLazy(g, h)
      }
      case 'apply': {
        const arg = await this.evalNode(n.arg)   // the right side runs first
        return await this.applyNoun(await this.evalNode(n.fn), arg)
      }
      case 'call': {
        const args = await this.rightToLeft(n.args, a => this.evalNode(a))
        const f = await this.evalNode(n.fn)
        // The argument of a prefix verb can store data in the verb's word.
        if (args.length === 1 && !isVerbVal(f)) return await this.applyNoun(f, args[0])
        return await this.apply(f, args, n.fn.k === 'verb' ? n.fn.name : undefined)
      }
    }
  }

  /** Run f on each item, the last one first. Keep the order of the items. */
  private async rightToLeft<T>(xs: T[], f: (x: T) => Promise<ImpVal>): Promise<ImpVal[]> {
    const out: ImpVal[] = new Array(xs.length)
    for (let i = xs.length - 1; i >= 0; i--) out[i] = await f(xs[i])
    return out
  }

  /** Apply a function value. Too few arguments give a projection. */
  apply = async (f: ImpVal, args: ImpVal[], name?: string): Promise<ImpVal> => {
    if (f[0] !== ImpT.JSF && f[0] !== ImpT.IFN) throw "not a function: " + impShow(f)
    const arity = f[1].arity
    if (arity !== -1 && args.length > arity) {
      const label = name ?? (f[0] === ImpT.JSF ? f[1].sourceName : undefined) ?? impShow(f)
      throw `[project] ${label}: valence error: expected ${arity} args, got ${args.length}`
    }
    const res = await this.applyVerb(f, args)
    return args.length < arity ? this.keepLazy(f, res) : res
  }

  /** Make g lazy if f is lazy. g is a new function that passes its
   *  arguments to f: a projection or a composition. */
  private keepLazy = (f: ImpVal, g: ImpVal): ImpVal => {
    if (this.isLazy(f)) (g[1] as IkJsfA).lazy = true
    return g
  }

  private isLazy = (f: ImpVal | undefined): boolean =>
    f?.[0] === ImpT.JSF && !!(f[1] as IkJsfA).lazy

  /** Apply any value to one argument: call a function, or index data. */
  applyNoun = async (f: ImpVal, arg: ImpVal): Promise<ImpVal> => {
    if (isVerbVal(f)) return await this.apply(f, [arg])
    if (ImpQ.isDct(f)) return this.indexDict(f, arg)
    return await at.call(this, f, arg)
  }

  indexDict = (d: ImpDct, key: ImpVal): ImpVal => {
    const get = (k: symbol) => d[2].get(k.description || '') ?? NIL
    if (ImpQ.isSym(key)) return get(key[2])
    if (key[0] === ImpT.SYMs) return imp.lst(undefined, key[2].map(get))
    throw "dictionary keys must be symbols"
  }

  /** name[a; b]: call a function, or index data once per argument. */
  project = async (sym: string, xs: ImpVal[]): Promise<ImpVal> => {
    const chunks = splitItems(xs)
    // Only a lazy word is looked up before its arguments, which do not run.
    if (this.isLazy(this.words[sym])) {
      return await this.apply(this.lookup(sym), chunks.map(codeArg), sym)
    }
    const args = await this.rightToLeft(chunks, c => this.lastEval(ImpC.top(c)))
    const f = this.lookup(sym)   // the arguments can store a new value in sym
    if (isVerbVal(f)) return await this.apply(f, args, sym)
    let res = f
    for (const a of args) res = await this.applyNoun(res, a)
    return res
  }

  /** Walk a quasiquoted tree and put in the values of unquoted words. */
  quasiquote = async (x: ImpVal): Promise<ImpVal> => {
    if (ImpQ.isSym(x) && x[1].kind === SymT.UNQ) {
      const v = this.lookup(x[2].description!)
      // A quoted symbol goes in without its quote.
      const quoted = ImpQ.isSym(v) && (v[1].kind === SymT.LIT || v[1].kind === SymT.BQT)
      return quoted ? ImpC.sym(v[2] as symbol, SymT.RAW) : v
    }
    if (!ImpQ.isLst(x)) return x
    const items: ImpVal[] = []
    for (const item of formStrands(x[2])) items.push(await this.quasiquote(item))
    return imp.lst({open: x[1].open.replace(/^`/, ''), close: x[1].close}, items)
  }

  /** Read a dictionary literal  :[`a 1; `b 2].  Each value is run as code. */
  private async readDict(xs: ImpVal[]): Promise<ImpVal> {
    const pairs = splitItems(xs).filter(p => p.length > 0)
    for (const [key, ...value] of pairs) {
      if (!ImpQ.isSym(key) || key[1].kind !== SymT.BQT) {
        throw "dictionary keys must be backtick symbols (e.g., `a)"
      }
      if (value.length === 0) throw "dictionary key without value"
    }
    const values = await this.rightToLeft(pairs, p => this.lastEval(ImpC.top(p.slice(1))))
    return imp.dct(new Map(pairs.map((p, i) => [(p[0][2] as symbol).description || '', values[i]])))
  }

  /** Evaluate one token from the loader. */
  eval = async (x: ImpVal): Promise<ImpVal> => {
    if (ImpQ.isTop(x)) return await this.lastEval(x)
    if (!ImpQ.isLst(x)) return x[0] === ImpT.SEP ? NIL : x
    const [, a, v] = x
    const open = a.open || '['
    if (open === '[') return readData(x)
    if (open === '(') return await this.lastEval(x)
    if (open === ':[') return await this.readDict(v)
    if (open === '{') {
      const doc = v[0]?.[0] === ImpT.STR ? v[0][2] : undefined
      return ImpC.ifn(scanArity(v), doc === undefined ? v : v.slice(1), doc)
    }
    if (open.startsWith('`')) return await this.quasiquote(x)
    if (open.startsWith("'")) return imp.lst({open: open.slice(1), close: a.close}, v)
    if (open.endsWith('[')) return await this.project(open.slice(0, -1), v)
    throw `unsupported list opener: ${open}`
  }
}

/** Run a token tree from the implish loader with the rules of IK. */
export const ikEval = async (x: ImpTop | ImpErr): Promise<ImpVal> =>
  ImpQ.isTop(x) ? await new IkEvaluator().eval(x) : x
