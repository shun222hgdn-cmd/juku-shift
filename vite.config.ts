import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// GitHub Pages では https://<user>.github.io/<repo>/ 配下で配信されるため、
// ビルド時だけ base をリポジトリ名にする（dev は / のまま）。
export default defineConfig(({ command }) => ({
  plugins: [react()],
  base: command === 'build' ? (process.env.VITE_BASE ?? '/juku-shift/') : '/',
  // koma.html は、今日のコマ数だけを記録する専用ページ
  build: { rolldownOptions: { input: ['index.html', 'koma.html'] } },
}))
