import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@yggdrasil/database/node': path.resolve(rootDir, 'packages/database/src/node.ts'),
      '@yggdrasil/database/wasm': path.resolve(
        rootDir,
        'packages/database/src/adapters/wasmAdapter.ts'
      ),
      '@yggdrasil/database': path.resolve(rootDir, 'packages/database/src/index.ts'),
      '@yggdrasil/sync/node': path.resolve(rootDir, 'packages/sync/src/node.ts'),
      '@yggdrasil/sync': path.resolve(rootDir, 'packages/sync/src/index.ts'),
      '@yggdrasil/domain': path.resolve(rootDir, 'packages/domain/src/index.ts'),
      '@yggdrasil/validation': path.resolve(rootDir, 'packages/validation/src/index.ts'),
      '@yggdrasil/shared': path.resolve(rootDir, 'packages/shared/src/index.ts')
    }
  },
  test: {
    include: ['packages/**/*.test.ts', 'packages/**/*.test.tsx', 'tests/integration/**/*.test.ts'],
    environment: 'node',
    globals: false,
    passWithNoTests: false
  }
});
