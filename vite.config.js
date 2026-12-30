import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

function normalizeBasePath(raw) {
  const trimmed = (raw || '/').trim();
  if (!trimmed || trimmed === '/') return '/';
  const withLead = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLead.endsWith('/') ? withLead : `${withLead}/`;
}

const resolvedBase = normalizeBasePath(process.env.VITE_BASE_PATH);

function subpathPublicAssetsPlugin(base) {
  if (base === '/') return null;
  const rewriteRootPaths = (text) =>
    text
      .replace(/(['"`(])\/(assets|icons|crystal-heart)\//g, `$1${base}$2/`)
      .replace(/(['"`(])\/(sw\.js|manifest\.webmanifest)(['"`)?])/g, `$1${base}$2$3`);

  return {
    name: 'vinclub-subpath-public-assets',
    transformIndexHtml(html) {
      return rewriteRootPaths(html);
    },
    generateBundle(_options, bundle) {
      for (const output of Object.values(bundle)) {
        if (output.type === 'chunk' && typeof output.code === 'string') {
          output.code = rewriteRootPaths(output.code);
        } else if (
          output.type === 'asset' &&
          typeof output.source === 'string' &&
          output.fileName.endsWith('.css')
        ) {
          output.source = rewriteRootPaths(output.source);
        }
      }
    },
    writeBundle(options) {
      const outDir = options.dir || path.resolve(process.cwd(), 'dist');
      const indexFile = path.join(outDir, 'index.html');
      const notFoundFile = path.join(outDir, '404.html');
      if (fs.existsSync(indexFile)) {
        fs.copyFileSync(indexFile, notFoundFile);
      }
      const manifestFile = path.join(outDir, 'manifest.webmanifest');
      if (fs.existsSync(manifestFile)) {
        const raw = fs.readFileSync(manifestFile, 'utf8');
        const updated = raw
          .replace(/"start_url"\s*:\s*"\/"/g, `"start_url": "${base}"`)
          .replace(/"scope"\s*:\s*"\/"/g, `"scope": "${base}"`)
          .replace(/"\/(icons|assets)\//g, `"${base}$1/`);
        fs.writeFileSync(manifestFile, updated, 'utf8');
      }
    },
  };
}

export default defineConfig({
  base: resolvedBase,
  plugins: [react(), tailwindcss(), subpathPublicAssetsPlugin(resolvedBase)].filter(Boolean),
  build: {
    assetsInlineLimit: 4096,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('/@supabase/')) {
            return 'vendor-supabase';
          }
          if (id.includes('/@vis.gl/react-google-maps/')) {
            return 'vendor-maps';
          }
          if (id.includes('/lucide-react/')) {
            return 'vendor-icons';
          }
          if (
            id.includes('/jsqr/') ||
            id.includes('/qrcode-generator/') ||
            id.includes('/signature_pad/') ||
            id.includes('/dompurify/')
          ) {
            return 'vendor-tools';
          }
          if (
            id.includes('/react/') ||
            id.includes('/react-dom/') ||
            id.includes('/scheduler/')
          ) {
            return 'vendor-react';
          }
          return undefined;
        },
      },
    },
  },
  optimizeDeps: {
    entries: ['index.html'],
    include: ['@supabase/supabase-js'],
    exclude: [
      'firebase-admin',
      'firebase-admin/app',
      'firebase-admin/auth',
      'firebase-admin/firestore',
      'drizzle-orm',
      'drizzle-orm/pg-core',
      'drizzle-orm/node-postgres',
      'drizzle-kit',
      'pg',
      'dotenv',
      'express',
      'tsx',
      'web-push',
    ],
  },
  server: {
    host: '0.0.0.0',
    port: 3000,
    allowedHosts: true,
    watch: {
      ignored: [
        '**/src/db/**',
        '**/legacy/**',
      ],
    },
  },
});
