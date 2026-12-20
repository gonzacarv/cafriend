/**
 * Actualización de la app web instalada.
 *
 * Con `registerType: 'autoUpdate'` el service worker nuevo se instala solo y
 * toma el control (skipWaiting + clientsClaim), pero la página abierta sigue
 * corriendo el JS viejo: después de un deploy se veía la versión anterior hasta
 * cerrar y volver a abrir, y una pestaña o una app que quedaba abierta no se
 * actualizaba nunca. Esto recarga cuando cambia el service worker, y busca
 * versión nueva al volver a la app y cada hora.
 *
 * En el APK no hay service worker: nada de esto se dispara.
 */
export function watchForUpdates(reload: () => void = () => location.reload()): void {
  const sw = typeof navigator === 'undefined' ? undefined : navigator.serviceWorker
  if (!sw) return

  // La primera instalación también cambia el controlador, y ahí la página ya
  // es la versión que se acaba de instalar: no hay nada que recargar.
  let hadController = !!sw.controller
  let pending = false
  sw.addEventListener('controllerchange', () => {
    if (!hadController) {
      hadController = true
      return
    }
    if (pending) return
    pending = true
    const tryReload = () => {
      // Un brew en curso, o una hoja abierta con algo a medio cargar, se
      // perderían: se espera a que se cierren.
      if (document.querySelector('.brew, .sheet')) return void setTimeout(tryReload, 3000)
      reload()
    }
    tryReload()
  })

  const check = () => void sw.getRegistration().then((r) => r?.update()).catch(() => {})
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check()
  })
  setInterval(check, 60 * 60 * 1000)
}
