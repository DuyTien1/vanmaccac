import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(async ({command}) => {
  const pwaPlugins =
    command === 'build'
      ? [
          (await import('vite-plugin-pwa')).VitePWA({
            registerType: 'autoUpdate',
            includeAssets: [
              'favicon.svg',
              'apple-touch-icon.png',
              'pwa-192x192.png',
              'pwa-512x512.png',
              'pwa-maskable-512x512.png',
            ],
            manifest: {
              id: '/',
              name: 'Vân Mặc Các — Đọc & Dịch Tiên Hiệp',
              short_name: 'Vân Mặc Các',
              description:
                'Không gian đọc truyện tiên hiệp tối giản, hỗ trợ đọc offline, dịch AI đa nguồn và rà soát Hán tự.',
              theme_color: '#203924',
              background_color: '#FAF7F2',
              display: 'standalone',
              start_url: '/',
              scope: '/',
              lang: 'vi',
              icons: [
                {
                  src: '/pwa-192x192.png',
                  sizes: '192x192',
                  type: 'image/png',
                  purpose: 'any',
                },
                {
                  src: '/pwa-512x512.png',
                  sizes: '512x512',
                  type: 'image/png',
                  purpose: 'any',
                },
                {
                  src: '/pwa-maskable-512x512.png',
                  sizes: '512x512',
                  type: 'image/png',
                  purpose: 'maskable',
                },
              ],
              shortcuts: [
                {
                  name: 'Tàng Kinh Các',
                  short_name: 'Thư viện',
                  description: 'Mở danh sách truyện và kệ sách',
                  url: '/',
                  icons: [{ src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
                },
                {
                  name: 'Thống kê thư viện',
                  short_name: 'Thống kê',
                  description: 'Xem tiến độ dịch và chất lượng bản dịch',
                  url: '/?view=stats',
                  icons: [{ src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
                },
              ],
            },
            workbox: {
              cleanupOutdatedCaches: true,
              skipWaiting: true,
              clientsClaim: true,
              globPatterns: ['**/*.{js,css,html,ico,png,svg,webp,woff,woff2}'],
              globIgnores: [
                '**/StatsView-*.js',
                '**/BatchTranslateView-*.js',
                '**/HanziAuditorView-*.js',
                '**/GlossaryView-*.js',
                '**/AISettingsView-*.js',
                '**/vendor-charts-*.js',
                '**/vendor-jszip-*.js',
                '**/NovelRawSourceModal-*.js',
                '**/WorkspaceBackupModal-*.js',
                '**/CloudSyncModal-*.js',
                '**/assets/aistudio/**',
              ],
              maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
              navigateFallbackDenylist: [/^\/api/, /^\/assets\//, /\.[a-zA-Z0-9]+$/],
              runtimeCaching: [
                {
                  urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
                  handler: 'CacheFirst',
                  options: {
                    cacheName: 'google-fonts-cache',
                    expiration: {
                      maxEntries: 10,
                      maxAgeSeconds: 60 * 60 * 24 * 365,
                    },
                    cacheableResponse: {
                      statuses: [0, 200],
                    },
                  },
                },
                {
                  urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
                  handler: 'CacheFirst',
                  options: {
                    cacheName: 'gstatic-fonts-cache',
                    expiration: {
                      maxEntries: 20,
                      maxAgeSeconds: 60 * 60 * 24 * 365,
                    },
                    cacheableResponse: {
                      statuses: [0, 200],
                    },
                  },
                },
                {
                  urlPattern: /^https:\/\/.*\.supabase\.co\/storage\/v1\/object\/public\/.*/i,
                  handler: 'StaleWhileRevalidate',
                  options: {
                    cacheName: 'novel-covers-cache',
                    expiration: {
                      maxEntries: 120,
                      maxAgeSeconds: 60 * 60 * 24 * 30,
                    },
                    cacheableResponse: {
                      statuses: [0, 200],
                    },
                  },
                },
              ],
            },
            devOptions: {
              enabled: false,
            },
          }),
        ]
      : [];

  return {
    plugins: [
      react(),
      tailwindcss(),
      ...pwaPlugins,
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    build: {
      rollupOptions: {
        output: {
          manualChunks(id: string) {
            if (!id.includes('node_modules')) return;
            if (id.includes('recharts') || id.includes('d3-')) {
              return 'vendor-charts';
            }
            if (id.includes('jszip')) {
              return 'vendor-jszip';
            }
            if (id.includes('@supabase')) {
              return 'vendor-supabase';
            }
            if (id.includes('lucide-react')) {
              return 'vendor-icons';
            }
            if (id.includes('react-dom') || id.includes('/react/') || id.includes('scheduler')) {
              return 'vendor-react';
            }
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
