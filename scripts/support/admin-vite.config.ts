import { fileURLToPath } from 'node:url';

import { mergeConfig, type Plugin } from 'vite';

import adminConfig from '../../apps/admin/vite.config';

const bindBrowserFetch: Plugin = {
  name: 'zombio-bind-browser-fetch',
  transformIndexHtml: {
    order: 'pre',
    handler() {
      return [
        {
          injectTo: 'head-prepend',
          tag: 'script',
          children: 'window.fetch = window.fetch.bind(window);',
        },
      ];
    },
  },
};

export default mergeConfig(adminConfig, {
  root: fileURLToPath(new URL('../../apps/admin', import.meta.url)),
  plugins: [bindBrowserFetch],
});
