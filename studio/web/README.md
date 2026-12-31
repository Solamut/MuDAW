# 效果器核心的網頁版 / WebAssembly cores

`studio/core/` 的 C++ 核心各自編成一個 WebAssembly，給 [`web-studio/`](../web-studio/README.md) 使用。
改自 [ScissorSound](https://github.com/Subaiyaya/scissorsound) 的網頁試用版，© 2026 蘇白（Subaiyaya），[AGPL-3.0-only](../LICENSE)。

## 建置

需要 Linux（或 WSL）、g++、Node.js 22 以上、[Emscripten](https://github.com/emscripten-core/emsdk) 7.0.5。

~~~bash
git clone https://github.com/emscripten-core/emsdk.git ~/emsdk
~/emsdk/emsdk install 7.0.5 && ~/emsdk/emsdk activate 7.0.5
source ~/emsdk/emsdk_env.sh

cd studio
bash web/build.sh          # 產生 build-web/*.wasm 與原生比對程式
~~~

## 測試

在 `studio/` 執行。測試訊號由程式合成，比對標準在 `tolerance.json`。

~~~bash
node web/compare.mjs push eq glue ess ride click room space magnet hush   # 和原生版逐樣本比對（加 -simd 比對網頁用的版本）
node web/chain-test.mjs 48000                                            # 九款任意排列串起來、延遲與音量對齊
~~~

## 檔案

- `host.mjs`：載入 WASM 並呼叫核心
- `app/`：處理流程（`engine.mjs`、`tidy.mjs`）、九款參數與情境（`tools.mjs`）、名稱（`lang.mjs`）
- `native.cpp`、`native.mjs`、`compare.mjs`、`chain-test.mjs`、`signal.mjs`：測試
