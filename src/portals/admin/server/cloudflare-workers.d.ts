/** The one class of the Workers runtime used here, so that typechecking needs no extra package. */
/** `props` is what the caller's service binding was deployed with. */
declare module 'cloudflare:workers' {
  export abstract class WorkerEntrypoint<Env = unknown> {
    protected env: Env
    protected ctx: { props?: unknown }
    fetch?(request: Request): Response | Promise<Response>
  }
}
