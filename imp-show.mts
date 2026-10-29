import { ImpT, ImpVal, SymT, ImpQ, NULL_INT } from './imp-core.mjs'

function q(x:string):string {
  if (x.match(/^[a-zA-Z0-9_]*$/)) return x
  else return JSON.stringify(x)}

export class ImpWriter {

  // > 0 while showing source tokens (a function body, a loaded program or
  // the contents of a quoted list), where items are written as they are.
  private codeDepth = 0

  private asCode(f: () => string): string {
    this.codeDepth++
    try { return f() } finally { this.codeDepth-- }
  }

  // Does this list item stand for code rather than a value? Evaluating it
  // would look it up, assign, act on a message, or run it as a group.
  private isCode(x: ImpVal): boolean {
    switch (x[0]) {
      case ImpT.SEP: return true
      case ImpT.LST: return this.isCodeList(x[1].open || '')
      case ImpT.SYM:
        switch (x[1].kind) {
          case SymT.RAW: case SymT.SET: case SymT.GET: case SymT.PATH:
          case SymT.MSG: case SymT.KW: case SymT.MSG2: case SymT.KW2:
          case SymT.UNQ:
            return true
          default: return false
        }
      default: return false
    }
  }

  // Any opener but a plain '[' makes a list of code when evaluated as a
  // value: ( { :[ name[ and quoted openers all mean something else unquoted.
  private isCodeList(open: string): boolean {
    return open !== '' && open !== '['
  }

  // A list value read from code (a quoted list, or one taken out of one)
  // must be written with a quote, or loading it evaluates its items.
  // Source tokens are written as they are, with no separators inserted.
  private showLst(open: string, close: string, xs: ImpVal[], showList: (xs: ImpVal[]) => string): string {
    let asWritten = () => xs.map(item => this.show(item)).join(' ')
    if (this.codeDepth > 0) return open + asWritten() + close
    if (this.isCodeList(open) || xs.some(item => this.isCode(item)))
      return "'" + open + this.asCode(asWritten) + close
    return open + showList(xs) + close
  }

  // Get the "kind" of a noun for comma separation purposes
  // Returns 'number' for numeric items, 'bqt-symbol' for backtick symbols, null otherwise
  private nounKind(x: ImpVal): string | null {
    switch (x[0]) {
      case ImpT.INT:
      case ImpT.NUM:
      case ImpT.INTs:
      case ImpT.NUMs:
        return 'number'
      case ImpT.SYM:
        // Only backtick symbols need commas
        if (x[1].kind === SymT.BQT) return 'bqt-symbol'
        return null
      case ImpT.SYMs:
        return 'bqt-symbol'  // Backtick symbol vectors
      default:
        return null
    }
  }

  private isVerb(x: ImpVal): boolean {
    return x[0] === ImpT.IFN || x[0] === ImpT.JSF
  }

  // Separator to write between adjacent items of a list value so that
  // loading the output gives back the same items: same-kind nouns would
  // otherwise form a strand (1 2 -> one vector), and a dict followed by
  // a backtick symbol would be read as indexing (d`k). After a symbol the
  // separator is '; ' because the loader reads `a, as the symbol "a,".
  private itemSep(prev: ImpVal, curr: ImpVal): string {
    // A verb-valued item (function or projection) next to anything else
    // would be applied to it ({f} 3, {f}, 3) or composed with it ({f} {g}),
    // so verbs are always set apart with ';'.
    if (this.isVerb(prev) || this.isVerb(curr)) return '; '
    const prevKind = this.nounKind(prev)
    const currKind = this.nounKind(curr)
    if (prevKind !== null && prevKind === currKind) {
      return prevKind === 'bqt-symbol' ? '; ' : ', '
    }
    if (prev[0] === ImpT.DCT && currKind === 'bqt-symbol') return ', '
    return ' '
  }

  // return a string representation
  show: (x: ImpVal) => string = (x) => {
    let showList: (xs: ImpVal[]) => string = (xs) => {
      // Inside code (a function body or loaded program) items are source
      // tokens: juxtaposition is meaningful, so they are shown as written.
      // If the list has SEPs, they'll be shown naturally; don't insert any.
      const hasSeps = this.codeDepth > 0 || xs.some(item => item[0] === ImpT.SEP)

      let result = ''
      for (let i = 0; i < xs.length; i++) {
        if (i > 0) result += hasSeps ? ' ' : this.itemSep(xs[i-1], xs[i])
        result += this.show(xs[i])
      }
      return result
    }
    switch (x[0]) {
      case ImpT.TOP: return this.asCode(() => showList(x[2]))
      case ImpT.ERR: return `?${q(x[2])}`
      case ImpT.SEP: return x[2]
      case ImpT.INT: return x[2] === NULL_INT ? '0N' : x[2].toString()
      case ImpT.NUM: return x[2].toString()
      case ImpT.STR: return JSON.stringify(x[2])
      case ImpT.NIL: return 'nil'
      case ImpT.MLS: return '```\n' + x[2] + '```'
      case ImpT.INTs: return (x[2] as number[]).map(n => n === NULL_INT ? '0N' : n.toString()).join(' ')
      case ImpT.NUMs: return (x[2] as number[]).join(' ')
      case ImpT.SYMs: return (x[2] as symbol[]).map(s => '`' + (s.description ?? '?')).join(' ')
      case ImpT.SYM: {
        let name = x[2].description ?? '?`'
        switch (x[1].kind) {
          case SymT.RAW:  return name
          case SymT.SET:  return name + ':'
          case SymT.GET:  return ':' + name
          case SymT.LIT:  return "'" + name
          case SymT.REFN: return '/' + name
          case SymT.ISH:  return '#' + name
          case SymT.PATH: return name  // path keeps full string (foo/bar)
          case SymT.FILE: return '%' + name
          case SymT.URL:  return name  // URL keeps full string
          case SymT.BQT:  return '`' + name
          case SymT.TYP:  return name + '!'
          case SymT.ANN:  return '@' + name
          case SymT.MSG:  return '.' + name
          case SymT.KW:   return '.' + name + ':'
          case SymT.MSG2: return '!' + name
          case SymT.KW2:  return '!' + name + ':'
          case SymT.ERR:  return '?' + name
          case SymT.UNQ:  return ',' + name
          default: return name
        }
      }
      case ImpT.LST: return this.showLst(x[1].open||'', x[1].close||'', x[2], showList)
      case ImpT.DCT: {
        const dct = x[2] as Map<string, ImpVal>
        if (dct.size === 0) return ':[]'
        const pairs: string[] = []
        for (const [key, val] of dct.entries()) {
          // The dict reader takes the first item as the key and the rest
          // (up to ';') as the value, so no separator is needed between
          // them. A ',' here would become part of the key: `k, -> "k,".
          pairs.push(`\`${key} ${this.show(val)}`)
        }
        return ':[' + pairs.join('; ') + ']'
      }
      case ImpT.IFN: return '{' + this.asCode(() => showList(x[2])) + '}'
      case ImpT.JSF: {
        // If it's a partial application, show as {source}[args]
        if (x[1].capturedArgs) {
          // Use sourceName if available, otherwise try to show sourceIfn
          let source: string
          if (x[1].sourceName) {
            source = x[1].sourceName
          } else if (x[1].sourceIfn) {
            source = this.show(x[1].sourceIfn)
          } else {
            source = '<fn>'
          }
          // No captured args: the projection is just its source verb
          // (written as source[] it would reload as source[nil]).
          if (x[1].capturedArgs.length === 0) return source
          let args = x[1].capturedArgs.map(a => this.show(a)).join('; ')
          return `${source}[${args}]`
        }
        // Otherwise show arity in brackets
        let arity = x[1].arity
        return arity === 1 ? '<fn[_]>' : `<fn[${Array(arity).fill('_').join('; ')}]>`
      }
      default:
        console.warn("[show] invalid argument:" + x)
        return `?${JSON.stringify(x)}`}}}

export let impShow : (x:ImpVal) => string =
  (x) => new ImpWriter().show(x)
