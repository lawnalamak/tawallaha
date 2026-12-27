// This service binding has no public URL. Only the three configured administration
// paths reach it. Public site requests continue to use the existing static assets.
interface Fetcher {
  fetch(request: Request): Promise<Response>
}
export default {
  async fetch(request: Request, env: { ADMIN: Fetcher; ASSETS: Fetcher }) {
    const { origin, pathname } = new URL(request.url)
    if (pathname !== '/admin' && !pathname.startsWith('/admin/') && !pathname.startsWith('/api/admin/'))
      return env.ASSETS.fetch(request)
    if (origin !== 'https://tawallaha.com') return new Response(null, { status: 404 })
    const headers = new Headers()
    // x-admin-activity is what renews the idle limit: dropped here, every session would end 30 minutes after sign-in.
    const forwarded = ['cf-connecting-ip', 'content-type', 'origin', 'user-agent', 'x-admin-request', 'x-admin-activity']
    for (const name of forwarded) {
      const value = request.headers.get(name)
      if (value) headers.set(name, value)
    }
    const session = request.headers
      .get('cookie')
      ?.split(';')
      .map((s) => s.trim())
      .find((s) => s.startsWith('__Host-admin_session='))
    if (session && pathname.startsWith('/api/admin/')) headers.set('cookie', session)
    try {
      return await env.ADMIN.fetch(new Request(request, { headers, redirect: 'manual' }))
    } catch {
      return new Response(null, { status: 503, headers: { 'cache-control': 'no-store' } })
    }
  },
}
