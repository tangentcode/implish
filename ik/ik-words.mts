/** The IK word dictionary
 *
 * IK uses the primitives of implish (createImpWords in imp-defs.mts). This
 * file only adds the comma verbs, and adapts the few words that read or
 * run code, because those must follow the rules of IK.
 */
import * as imp from '../imp-core.mjs'
import {ImpT, ImpVal, ImpQ, ImpC, ImpJsf} from '../imp-core.mjs'
import {load} from '../imp-load.mjs'
import type {ImpEvaluator} from '../imp-eval.mjs'
// imp-eval must load before imp-defs (they import each other).
import '../imp-eval.mjs'
import {createImpWords} from '../imp-defs.mjs'
import {ikParse, JOIN, ENLIST, type IkJsfA} from './ik-parse.mjs'

// A lazy word gets the code of its arguments from f[a; b]. Other calls, such
// as  ite[c; a] x  or  each[ite[c; a]; x], give it values that have already
// been computed. A value can be a list too, so its type does not show which
// one it is. These two tables do.
const codeArgs = new WeakSet<ImpVal>()
const valueArgs = new WeakMap<ImpVal, ImpVal>()

/** Mark tokens as the code of an argument for a lazy word. */
export function codeArg(items: ImpVal[]): ImpVal {
  const code = ImpC.top(items)
  codeArgs.add(code)
  return code
}

/** The value in code that a lazy word made from a value, if it is such code. */
export function valueArg(code: ImpVal): ImpVal | undefined { return valueArgs.get(code) }

/** Give a value to a shared lazy word as code that returns the value. */
function valueAsCode(v: ImpVal): ImpVal {
  const code = ImpC.top([v])
  valueArgs.set(code, v)
  return code
}

export function createIkWords(): Record<string, ImpVal> {
  const words = createImpWords()

  /** Replace a word with a version that calls the shared one. */
  function adapt(name: string, attrs: Partial<IkJsfA>,
                 make: (shared: Function) => (this: ImpEvaluator, ...xs: ImpVal[]) => any) {
    const [, a, f] = words[name] as ImpJsf
    words[name] = [ImpT.JSF, {...a, ...attrs} as IkJsfA, make(f)] as ImpJsf
  }

  // K spells join as , and enlist as ,:
  words[JOIN] = words['concat']
  words[ENLIST] = words['enlist']

  // In ite[c; a; b] the word decides which code to run.
  for (const name of ['ite', 'cond']) {
    adapt(name, {lazy: true}, shared => function (...xs) {
      return shared.apply(this, xs.map(x => codeArgs.has(x) ? x : valueAsCode(x)))
    })
  }
  // A loop must run its code again each time, so a value is of no use.
  adapt('while', {lazy: true}, shared => function (...xs) {
    if (!xs.every(x => codeArgs.has(x))) throw "while: use while[condition; body]"
    return shared.apply(this, xs)
  })

  // The shared ? reads the next token from the evaluator. IK passes the
  // token as an argument, so put it where the shared word looks for it.
  adapt('?', {arity: -1, rawArg: true}, shared => function (x?: ImpVal) {
    const tok = x && ImpQ.isSym(x) ? ImpC.str(x[2].description!) : x
    this.enter(ImpC.top(tok ? [tok] : []))
    try { return shared.call(this) } finally { this.leave() }
  })

  // The shared set takes the item out of a one-item list, because the
  // implish parser makes such lists. The IK parser does not, so wrap the
  // list once more to keep it.
  adapt('set', {}, shared => function (x, y) {
    const one = ImpQ.isSym(x) && ImpQ.isLst(y) && y[1].open === '[' && y[2].length === 1
    return shared.call(this, x, one ? imp.lst({open: '[', close: ']'}, [y]) : y)
  })

  // value runs a string as code, and imparse shows how code is parsed.
  adapt('value', {}, shared => async function (x) {
    return x[0] === ImpT.STR ? await this.eval(load(x)) : await shared.call(this, x)
  })
  adapt('imparse', {}, () => x => ikParse(x, words))

  return words
}
