# 国境ドロー！

国境が消えた地図に線を引いて、となり合う国の国境をあてるゲーム。

- `index.html` … そのままブラウザで開けば遊べる完成版（データ・コード込みの1ファイル）
- `src/app.js` / `src/template.html` … ゲーム本体と見た目
- `src/world.json` … 国の形（Natural Earth 1:50m / world-atlas）＋日本語名（world-countries）
- `prep-data.mjs` … world.json を作り直すスクリプト（`npm run prep`）
- `build.mjs` … index.html を組み立てる（`npm install && npm run build`）

操作：ペン・消しゴム・塗る・移動。ホイール／ピンチ／＋−ボタンで拡大（最大10倍）、2本指・右ドラッグ・スペース＋ドラッグで移動、「全体」で元に戻る。

ハードモード：地図に国名と点が出ないので、線で分けたあと「塗る」で国を置く。

採点：各国について「描いた範囲」と「本当の範囲」の重なり（IoU）を出し、その平均を正確さ％にしています。
