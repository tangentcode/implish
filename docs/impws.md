# impws - the implish WebSocket kernel

`impws` runs an implish interpreter on your machine. A client, such as the REPL
tab or an `io` cell in Minavo, connects to it over a WebSocket and sends code.

## Run

```sh
npm install && npm run build
./impws                    # or: node dist/impws.mjs
```

It prints `impws listening on ws://127.0.0.1:4445`. Give that URL to the client.
Press Ctrl-C to stop it. This also stops code that never ends.

| Option         | Environment     | Meaning                                                       |
|----------------|-----------------|---------------------------------------------------------------|
| `--port N`     | `IMPWS_PORT`    | The port. The default is 4445. 0 takes any free port.         |
| `--origin URL` | `IMPWS_ORIGINS` | One more web origin that may connect. Repeat the option, or use commas in the variable. |

The J kernel `jws` also uses port 4445 by default. To run both, give one of them
another port.

## Who can connect

Implish code can read and write files and run JavaScript. So:

- The server listens on `127.0.0.1` only.
- A web page can connect only if its origin is known: `https://minavo.app`,
  `https://web.minavo.app`, `https://work.minavo.app`, any port of `localhost`,
  `127.0.0.1` or `[::1]`, and each `--origin`. Other pages get HTTP 403, and the
  server prints their origin.
- A program that sends no `Origin` header can connect.

## Protocol

Each message is one JSON text frame, a small subset of the
[Jupyter messages](https://jupyter-client.readthedocs.io/en/stable/messaging.html):

```json
{
  "header": { "msg_id": "...", "msg_type": "...", "session": "..." },
  "parent_header": {},
  "metadata": {},
  "content": {}
}
```

In an answer, `parent_header` is the `header` of the request. The server ignores
(and logs) a message that is not JSON, has no header, or has an unknown type.

### `kernel_info_request`

The answer is `kernel_info_reply` with
`{ "status": "ok", "implementation": "impws" }`. It comes at once, also while
code runs.

### `execute_request`

`content.code` is the code. The answers are, in this order:

1. `status`: `{ "execution_state": "busy" }`
2. If the code worked, `execute_result`:
   `{ "execution_count": N, "data": { "text/plain": "..." } }`.
   If it failed, `error`:
   `{ "ename": "ImplishError", "evalue": "...", "traceback": ["..."] }`.
3. `execute_reply`: `{ "status": "ok", "execution_count": N }`, or status `"error"`
4. `status`: `{ "execution_state": "idle" }`

- `text/plain` has the lines that the code echoed, then its value. It is empty if
  there are none.
- If the code echoed lines and then failed, they come in a `stream` message
  (`{ "name": "stdout", "text": "..." }`) before `error`.
- Assignments made before an error stay, as in the REPL.
- For other MIME types, the value must be a dictionary with only MIME types as
  keys and only strings as values. Give an image as base64:

  ```implish
  :[`text/html "<b>hi</b>"; `text/plain "hi"]
  ```

- `rln` fails, because the kernel has no input.

There is one environment and one execution count for all connections. Requests run
one at a time, in order of arrival. If a client disconnects, its requests that
still wait do not run.

### Time travel

These requests are not part of Jupyter. They wait for their turn, as
`execute_request` does, but send no `status`.

| Request            | Content             | Answer             | Content of the answer            |
|--------------------|---------------------|--------------------|----------------------------------|
| `reset_request`    |                     | `reset_reply`      | `{ "status": "ok" }`             |
| `snapshot_request` |                     | `snapshot_reply`   | `{ "status": "ok", "snapshot": N }` |
| `restore_request`  | `{ "snapshot": N }` | `restore_reply`    | `{ "status": "ok", "snapshot": N }` |

- `reset_request` removes every word that is not built in.
- `restore_request` puts all words back as they were at the snapshot. A snapshot
  can be restored many times, also after a reset.
- An unknown snapshot gives status `"error"` with `ename`, `evalue` and
  `traceback`, and changes nothing.
- A snapshot belongs to its connection and is freed when that closes. A reset or
  a restore changes the environment of every connection.
- Only words are saved: not files, and not JavaScript state made with `eval`.
