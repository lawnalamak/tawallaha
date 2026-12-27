/** The one class of the Workers runtime used here, so that typechecking needs no extra package. */
declare module 'cloudflare:workers' {
  export abstract class WorkerEntrypoint<Env = unknown> {
    protected env: Env
    fetch?(request: Request): Response | Promise<Response>
  }
}
