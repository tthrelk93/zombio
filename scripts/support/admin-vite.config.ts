import { fileURLToPath } from 'node:url';

import { mergeConfig } from 'vite';

import adminConfig from '../../apps/admin/vite.config';

export default mergeConfig(adminConfig, {
  root: fileURLToPath(new URL('../../apps/admin', import.meta.url)),
});
