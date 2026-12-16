# 国境ドロー！

国境が消えた地図に線を引いて、となり合う国の国境をあてるゲーム。

- `index.html` … そのままブラウザで開けば遊べる完成版（データ・コード込みの1ファイル）
- `src/app.js` / `src/template.html` … ゲーム本体と見た目
- `src/world.json` … 国の形（Natural Earth 1:50m / world-atlas）＋日本語名（world-countries）
- `prep-data.mjs` … world.json を作り直すスクリプト（`npm run prep`）
- `build.mjs` … index.html を組み立てる（`npm install && npm run build`）

採点：各国について「描いた範囲」と「本当の範囲」の重なり（IoU）を出し、その平均を正確さ％にしています。
