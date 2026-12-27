#!/usr/bin/env node
/** The IK REPL. Use -q or --quiet for no prompt (for tests and pipes). */
import * as readline from 'readline'
import {ImpT} from '../imp-core.mjs'
import {ImpLoader} from '../imp-load.mjs'
import {impShow} from '../imp-show.mjs'
import {setInputProvider} from '../imp-eval.mjs'
import {ikEval, resetIkWords} from './ik-eval.mjs'

const quiet = process.argv.slice(2).some(a => a === '-q' || a === '--quiet')
const rl = readline.createInterface({input: process.stdin, output: process.stdout,
                                     terminal: !quiet && process.stdin.isTTY})
const lines = rl[Symbol.asyncIterator]()

// Words such as rln read from the same input as the REPL.
setInputProvider({
  async readLine() {
    const {value, done} = await lines.next()
    if (done) throw new Error('End of input')
    return value
  }
})

const prompt = () => { if (!quiet) rl.prompt() }
let loader = new ImpLoader()
rl.setPrompt('ik> ')
if (!quiet) console.log("IK: a K interpreter that shares the implish primitives | '?' for help")
prompt()
while (true) {
  const {value: line, done} = await lines.next()
  if (done) break
  if (loader.mls === null && line.trim() === '/reset') {
    loader = new ImpLoader()
    resetIkWords()
    console.log('Ready.')
  } else {
    try {
      loader.send(line)
      if (!loader.waiting) {   // else: an open delimiter or ```, read more lines
        const tree = loader.read()
        if (tree[0] === ImpT.ERR) throw tree[2]
        const v = await ikEval(tree)
        if (v[0] !== ImpT.NIL) console.log(impShow(v))
      }
    } catch (e) {
      console.log('Error: ' + e)
    }
  }
  prompt()
}
if (loader.waiting) console.log('Error: ' + loader.read()[2])
setInputProvider(null)
