import { defineConfig } from 'vite'

const ifisProxy = {
    target: 'https://ifis.iowafloodcenter.org',
    changeOrigin: true,
    secure: false,
}

export default defineConfig({
    server: {
        proxy: {
            '/ifis2025/api3': ifisProxy,
            '/ifis2025/api2': ifisProxy,
            '/net-tiles/': ifisProxy,
        },
    },
    build: {
        sourcemap: true,
    }
});