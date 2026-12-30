// يُحقن قبل صفحة التطبيق داخل آيفون. طلبات /api/personal/ يرسلها الجانب الأصلي،
// لأن مخطط الحزمة لا يمر به رفع الملفات، ولا تُحفظ فيه كوكي الجلسة.
;(() => {
  const native = window.webkit.messageHandlers.tawallahaApi
  window.tawallahaNative = true
  const web = window.fetch.bind(window)

  const encode = (buffer) => {
    const bytes = new Uint8Array(buffer)
    let text = ''
    for (let at = 0; at < bytes.length; at += 0x8000)
      text += String.fromCharCode.apply(null, bytes.subarray(at, at + 0x8000))
    return btoa(text)
  }
  const decode = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
  // يميّز طلبات هذه الصفحة عن طلبات ما قبل إعادة تحميلها.
  const page = Math.random().toString(36).slice(2)
  let sent = 0

  /** الإلغاء (ومنه مهلة التطبيق) يرفض الانتظار كما يفعل المتصفح. */
  const unlessAborted = (promise, signal) =>
    !signal
      ? promise
      : new Promise((resolve, reject) => {
          const stop = () => reject(signal.reason ?? new DOMException('aborted', 'AbortError'))
          if (signal.aborted) return stop()
          signal.addEventListener('abort', stop, { once: true })
          promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop))
        })

  window.fetch = async (input, init = {}) => {
    const given = input instanceof Request ? input : null
    const url = new URL(given ? given.url : String(input), location.href)
    // لا يكفي origin: قيمته "null" في المخططات الخاصة.
    const ours = url.protocol === location.protocol && url.host === location.host
    if (!ours || !url.pathname.startsWith('/api/personal/')) return web(input, init)

    const signal = init.signal ?? given?.signal
    signal?.throwIfAborted()
    const method = (init.method ?? given?.method ?? 'GET').toUpperCase()
    const headers = new Headers(init.headers ?? given?.headers)
    let body
    if (method !== 'GET' && method !== 'HEAD') {
      const source = init.body ?? (given ? await given.clone().arrayBuffer() : null)
      if (source !== null && source !== undefined) {
        const wrapped = new Response(source)
        const type = wrapped.headers.get('content-type')
        if (type && !headers.has('content-type')) headers.set('content-type', type)
        body = encode(await wrapped.arrayBuffer())
      }
    }
    const id = page + '-' + ++sent
    const message = {
      id,
      method,
      path: url.pathname + url.search,
      headers: Object.fromEntries(headers),
      body,
    }
    signal?.throwIfAborted()
    // يسبق رفض الانتظار: يصل الإلغاء قبل أي طلب يرسله من كان ينتظر.
    const cancel = () => void native.postMessage({ cancel: id }).catch(() => {})
    signal?.addEventListener('abort', cancel, { once: true })
    let reply
    try {
      reply = await unlessAborted(native.postMessage(message), signal)
    } catch (error) {
      if (signal?.aborted) throw error
      throw new TypeError('network')
    } finally {
      signal?.removeEventListener('abort', cancel)
    }
    const empty = method === 'HEAD' || [101, 103, 204, 205, 304].includes(reply.status)
    return new Response(empty ? null : decode(reply.body), {
      status: reply.status,
      headers: reply.headers,
    })
  }
})()
