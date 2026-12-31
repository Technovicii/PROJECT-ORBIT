import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // Rust 源码由 Tauri 监听，避免 Vite 扫描 Cargo 产物和锁定文件。
  server: { watch: { ignored: ['**/src-tauri/**'] } },
})
