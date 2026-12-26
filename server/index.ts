import { createApp } from './app.js'

const port = Number(process.env.PORT ?? 4311)
const { app, close } = createApp(process.env.DATA_PATH ?? '.data/tawallaha.sqlite')
const server = app.listen(port, '127.0.0.1', () => {
  const address = server.address()
  if (address && typeof address === 'object')
    console.log('تولاها · تجربة محلية http://127.0.0.1:' + address.port)
})
server.once('close', close)
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => server.close())
}
