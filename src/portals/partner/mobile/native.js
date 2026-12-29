/*
 * Added to the page of the installed app only (see ../vite.config.ts). It resolves its plugin from
 * mobile/node_modules, so the web build and the repository root never need it.
 */
import { App } from '@capacitor/app'
import { goBack, routeFromLink } from '../domain/native'

const open = (link) => {
  const route = routeFromLink(link)
  if (route) location.hash = route
}
App.addListener('appUrlOpen', ({ url }) => open(url))
App.getLaunchUrl().then((launch) => launch && open(launch.url))
App.addListener('backButton', ({ canGoBack }) =>
  goBack({
    openDialog: document.querySelector('dialog[open]'),
    canGoBack,
    back: () => history.back(),
    leave: () => App.minimizeApp(),
  }),
)
