// apply the saved Dark / White choice before the page paints (no flash of the wrong theme)
try {
  var t = localStorage.getItem('np_store_theme_v1');
  if (t === 'dark') document.documentElement.classList.add('dark');
} catch (e) {}

// Ensure same-origin /api and asset requests never stall waiting for parent iframe bootstrap handshakes
try {
  var __npNativeFetch = typeof window.fetch === 'function' ? window.fetch.bind(window) : null;
  if (__npNativeFetch && typeof Object.defineProperty === 'function') {
    var __npOrigDefineProperty = Object.defineProperty;
    Object.defineProperty = function (target, prop, descriptor) {
      if (target === window && prop === 'fetch' && descriptor && typeof descriptor.get === 'function') {
        var shimGetter = descriptor.get;
        return __npOrigDefineProperty.call(Object, target, prop, {
          configurable: true,
          enumerable: true,
          get: function () {
            var shimFetch = shimGetter.call(this);
            return function (resource, options) {
              try {
                var urlStr =
                  typeof resource === 'string'
                    ? resource
                    : resource && typeof resource.url === 'string'
                      ? resource.url
                      : String(resource || '');
                if (
                  urlStr.charAt(0) === '/' ||
                  (window.location && urlStr.indexOf(window.location.origin) === 0)
                ) {
                  return __npNativeFetch(resource, options);
                }
              } catch (err) {
                return __npNativeFetch(resource, options);
              }
              return shimFetch(resource, options);
            };
          }
        });
      }
      return __npOrigDefineProperty.call(Object, target, prop, descriptor);
    };
  }
} catch (e) {}

// Promote non-render-blocking Google Fonts stylesheet to media="all" once loaded (CSP-safe: no inline onload attribute)
try {
  var __npActivateFonts = function () {
    var gf = document.getElementById('np-google-fonts');
    if (!gf) return;
    if (gf.sheet) {
      gf.media = 'all';
      return;
    }
    gf.addEventListener('load', function () {
      gf.media = 'all';
    });
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', __npActivateFonts, { once: true });
  } else {
    __npActivateFonts();
  }
} catch (e) {}
