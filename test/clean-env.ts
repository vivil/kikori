// テストは、実行する人の環境に左右されないようにする。
// 設定はモジュールを読み込むときに環境変数から作られるので、ほかのモジュールより先に読み込んで消す。
// KIKORI_LANG はテストのコマンドが決めるので残す。未指定なら、テストの想定する言語 (日本語) にする。
// 子のプロセス (MCP サーバーなど) にも、消したあとの環境が渡る。
for (const key of Object.keys(process.env)) {
  if (key.startsWith("KIKORI_") && key !== "KIKORI_LANG") delete process.env[key];
}
process.env.KIKORI_LANG ??= "ja";
