import {defineConfig} from 'vite';import react from '@vitejs/plugin-react';import tailwindcss from '@tailwindcss/vite';
// base './' so the built shell loads from file:// inside Electron.
export default defineConfig({plugins:[react(),tailwindcss()],base:'./',server:{port:5173,host:'127.0.0.1'},preview:{port:4173}});
