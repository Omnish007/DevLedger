import { resolve } from 'node:path';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
    main: {
        plugins: [externalizeDepsPlugin()],
        build: { rollupOptions: { output: { format: 'cjs', entryFileNames: 'index.cjs' } } },
        resolve: { alias: { '@shared': resolve('src/shared'), '@domain': resolve('src/domain') } },
    },
    preload: {
        plugins: [externalizeDepsPlugin()],
        build: { rollupOptions: { output: { format: 'cjs', entryFileNames: 'index.cjs' } } },
        resolve: { alias: { '@shared': resolve('src/shared') } },
    },
    renderer: {
        root: resolve('src/renderer'),
        plugins: [react(), tailwindcss()],
        resolve: {
            alias: {
                '@': resolve('src/renderer'),
                '@shared': resolve('src/shared'),
                '@domain': resolve('src/domain'),
            },
        },
        build: {
            outDir: resolve('out/renderer'),
            emptyOutDir: true,
            rollupOptions: {
                output: {
                    manualChunks(id) {
                        if (!id.includes('node_modules')) return undefined;
                        if (/[\\/]node_modules[\\/](?:react|react-dom|scheduler)[\\/]/.test(id)) {
                            return 'vendor-react';
                        }
                        if (
                            /[\\/]node_modules[\\/](?:@floating-ui|radix-ui|@radix-ui|cmdk)[\\/]/.test(id)
                        ) {
                            return 'vendor-ui';
                        }
                        // Leave editor libraries (@tiptap, prosemirror, lowlight, highlight.js) to automatic
                        // route splitting so they load lazily with NotesPage instead of preloading on startup.
                        return undefined;
                    },
                },
            },
        },
        server: { strictPort: true, port: 3000 },
    },
});
