import type { McpServer } from "@modelcontextprotocol/server";
import { recordUri, registerRecordResources } from "./recordResources.js";
import { attachRecord, saveImage, withRecording, type RecordSummary } from "./record.js";
import { redact, redactBody, withRedaction } from "./redact.js";
import { z } from "zod";
import { auditPage } from "./checks/audit.js";
import { checkAxe } from "./checks/axe.js";
import { checkFormErrors } from "./checks/formErrors.js";
import { checkInteraction } from "./checks/interaction.js";
import { checkPresentation } from "./checks/presentation.js";
import { checkJaReading } from "./checks/reading.js";
import { auditSite } from "./checks/site.js";
import { checkKeyboardFocus } from "./checks/focus.js";
import { checkReflow } from "./checks/reflow.js";
import { checkStates } from "./checks/states.js";
import { checkTextSpacing } from "./checks/textSpacing.js";
import { checkExtraReviews } from "./checks/extraReviews.js";
import { checkLinkPurpose } from "./checks/links.js";
import { checkTimeLimits } from "./checks/timing.js";
import { auditUrls, listSiteUrls, MAX_URLS } from "./checks/urls.js";
import { captureScreenshot, collectEvidence, judgeable } from "./evidence.js";
import { tr } from "../i18n.js";
import { allowingErrorPages, getPlatform } from "./page.js";
import { withProgress } from "./progress.js";
import { configNotices, isExperimental, type Experimental } from "./settings.js";

/**
 * ツールの注記 (MCP の tool annotations)。どのツールも、利用者が許可したホストのページを開くので openWorldHint は true。
 * readOnlyHint は、相手のページやサーバーを変えうるかで決める。ページを読み込んで調べるだけのツールは true。
 * キーを押す、部品を押す、フォームを送るなど、ページを操作するツールは false にする。ページのスクリプトが、操作を受けて通信することがあるため。
 * ページを操作するツールは、どれも操作する間に GET 以外の要求を止めるので、destructiveHint は false にする。
 * 記録 (--keep-record) は、利用者が起動時に決めたフォルダへ kikori の出力を書くだけなので、注記には含めない。
 */
const READS = { readOnlyHint: true, openWorldHint: true } as const;
/** ページを操作するが、操作する間は GET 以外の要求を止める (フォームの検査は、要求をすべて止める)。 */
const OPERATES_WITHOUT_WRITES = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true } as const;
const ANNOTATIONS: Record<string, typeof READS | typeof OPERATES_WITHOUT_WRITES> = {
  check_reflow: READS,
  check_text_spacing: READS,
  check_axe: READS,
  check_link_purpose: READS,
  check_presentation: READS,
  check_ja_reading: READS,
  capture_screenshot: READS,
  list_site_urls: READS,
  check_interaction: OPERATES_WITHOUT_WRITES,
  check_form_errors: OPERATES_WITHOUT_WRITES,
  // 時計を進めて、ページのタイマーの処理を動かす。その処理が通信することがあるので、ページを操作するツールとして扱う。
  check_time_limits: OPERATES_WITHOUT_WRITES,
  check_states: OPERATES_WITHOUT_WRITES,
  check_extra_reviews: OPERATES_WITHOUT_WRITES,
  collect_evidence: OPERATES_WITHOUT_WRITES,
  check_keyboard_focus: OPERATES_WITHOUT_WRITES,
  audit_page: OPERATES_WITHOUT_WRITES,
  audit_site: OPERATES_WITHOUT_WRITES,
  audit_urls: OPERATES_WITHOUT_WRITES,
};

/** URL の入力の長さの上限。ブラウザはもっと長い URL も扱えるが、多くのサーバーが受け付ける長さに合わせる。 */
const MAX_URL_LENGTH = 8192;
/** CSS セレクタの入力の長さの上限。kikori が指摘に付けるセレクタを、そのまま渡せる長さにする。 */
const MAX_SELECTOR_LENGTH = 4096;
/** 判断の理由など、自由に書く文字列の長さの上限 */
const MAX_TEXT_LENGTH = 20_000;
/** 達成基準の番号と、判断材料の ID の長さの上限 */
const MAX_ID_LENGTH = 256;
/**
 * 配列の入力の長さの上限。長すぎる配列で、検査の前に時間と記憶を使い切らないようにする。
 * WCAG 2.2 の達成基準は 86 個なので、1 ページの判断と、材料を集める達成基準の番号は、重複を含めても 200 個で足りる。
 * 判断が根拠にする材料の ID は、一覧の要素ごとに付くので、多めにとる。
 */
const MAX_CRITERIA = 200;
const MAX_EVIDENCE_IDS = 1000;

type Content =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string }
  | { type: "resource_link"; uri: string; name: string; mimeType: string; description: string };

/** 結果に添える、記録の目録へのリンクの上限。これを超えるページの目録は、フォルダの名前から読める。 */
const MAX_RECORD_LINKS = 20;

/**
 * 記録を残したページごとに、目録 (manifest.json) へのリンクを作る。
 * 画像や trace の中身は応答に入れない。クライアントは、目録を読んで、必要なファイルだけを読む。
 */
function recordLinks(body: unknown): Content[] {
  const record = (body as { record?: RecordSummary } | null)?.record;
  const directories = record?.directories ?? (record?.directory ? [record.directory] : []);
  return directories.slice(0, MAX_RECORD_LINKS).map((directory) => {
    const uri = recordUri(directory, "manifest.json");
    return {
      type: "resource_link" as const,
      uri,
      name: uri.slice(uri.indexOf("://") + 3),
      mimeType: "application/json",
      description: tr("このページについて残した記録の目録。載っている画像は、同じフォルダの URI で読める。trace は、ここからは読めない。", "The manifest of the record kept for this page. The screenshots it lists can be read at URIs in the same folder. Traces cannot be read here."),
    };
  });
}
type ToolResponse = { content: Content[]; isError?: boolean };

/** 起動時の設定についての知らせを、応答の最後に添える。標準エラーは、クライアントの AI からは見えないことが多いため。 */
function withNotices(response: ToolResponse): ToolResponse {
  const notices = configNotices();
  if (notices.length === 0) return response;
  return { ...response, content: [...response.content, ...notices.map((text) => ({ type: "text" as const, text }))] };
}

function failure(error: unknown): ToolResponse {
  const message = redact(error instanceof Error ? error.message : String(error));
  return withNotices({
    content: [
      {
        type: "text",
        text: tr(
          `実行できませんでした: ${message}`,
          `Could not run: ${message}`,
        ),
      },
    ],
    isError: true,
  });
}

/**
 * クライアントが進み具合を求めていたら (要求に progressToken が付いていたら)、検査の進み具合を知らせながら実行する。
 * 求めていなければ、そのまま実行する。
 */
function reportingProgress<T>(extra: unknown, run: () => Promise<T>): Promise<T> {
  const request = (extra as { mcpReq?: { _meta?: { progressToken?: string | number }; notify?: (notification: { method: string; params: Record<string, unknown> }) => Promise<void> } } | undefined)?.mcpReq;
  const progressToken = request?._meta?.progressToken;
  const notify = request?.notify;
  if (progressToken === undefined || !notify) return run();
  return withProgress((progress, message) => void notify({ method: "notifications/progress", params: { progressToken, progress, message: redact(message) } }).catch(() => undefined), run);
}

async function respond(run: () => Promise<unknown>): Promise<ToolResponse> {
  try {
    const body = attachRecord(await run());
    return withNotices({
      content: [{ type: "text", text: JSON.stringify(redactBody(body), null, 2) }, ...recordLinks(body)],
    });
  } catch (error) {
    return failure(error);
  }
}

async function respondWithImages(
  run: () => Promise<{
    body: unknown;
    images: { data: string; mimeType: string; description: string }[];
  }>,
): Promise<ToolResponse> {
  try {
    const { body, images } = await run();
    // 返す画像は、記録を残しているときはそのまま保存する。保存のために撮り直さない。
    images.forEach((image, index) =>
      saveImage(Buffer.from(image.data, "base64"), image.mimeType === "image/png" ? "png" : "jpg", `returned-${index + 1}`, { description: image.description, url: (body as { url?: string } | null)?.url ?? "" }),
    );
    const kept = attachRecord(body);
    const content: Content[] = [
      { type: "text", text: JSON.stringify(redactBody(kept), null, 2) },
      ...recordLinks(kept),
    ];
    for (const image of images) {
      const description = redact(image.description);
      content.push(
        {
          type: "text",
          text: tr(
            `スクリーンショット: ${description}`,
            `Screenshot: ${description}`,
          ),
        },
        { type: "image", data: image.data, mimeType: image.mimeType },
      );
    }
    return withNotices({ content });
  } catch (error) {
    return failure(error);
  }
}

/** 検査のツールを登録する。説明文は起動時に決めた言語で作るので、サーバーを作る時点で呼ぶ。 */
export function registerTools(server: McpServer): void {
  const platform = getPlatform();
  // 記録を残す設定のときは、残したファイルを、リソースとして読めるようにする。
  registerRecordResources(server);
  // 実験的な検査のツールは、起動時に有効にしたときだけ登録する。
  const EXPERIMENTAL_TOOLS: Record<string, Experimental> = {
    check_form_errors: "form-errors",
    check_time_limits: "time-limits",
    check_ja_reading: "ja-reading",
    check_states: "states",
    check_extra_reviews: "extra-reviews",
    list_site_urls: "site-scope",
    audit_urls: "site-scope",
  };
  const enabled = (name: string): boolean =>
    !platform.unsupported.has(name) &&
    (!(name in EXPERIMENTAL_TOOLS) ||
      isExperimental(EXPERIMENTAL_TOOLS[name]!));
  // このプラットフォームで使えないツールは登録しない。
  // どのツールでも、エラーの応答で返ってきたページは、allowErrorPage を指定されたときだけ検査する。
  const register = ((
    name: string,
    config: unknown,
    handler: (
      args: { allowErrorPage?: boolean },
      extra: unknown,
    ) => Promise<unknown>,
  ) =>
    enabled(name)
      ? (server.registerTool as (...args: unknown[]) => unknown)(
          name,
          config,
          (args: { allowErrorPage?: boolean }, extra: unknown) =>
            // 応答、エラー、進み具合の知らせ、目録を出すときに伏せる値を、このツールの実行の間だけ集める。
            withRedaction(args, () =>
              reportingProgress(extra, () =>
                // 記録を残す設定のときは、このツールの実行の間に撮った画面と trace を、ページごとのフォルダにまとめる。
                withRecording(name, args, () =>
                  allowingErrorPages(args?.allowErrorPage === true, () =>
                    handler(args, extra),
                  ),
                ),
              ),
            ),
        )
      : undefined) as typeof server.registerTool;

  const allowErrorPage = z
    .boolean()
    .optional()
    .describe(
      tr(
        "HTTP の状態が 400 以上の応答で返ってきたページも検査する。既定では検査せず、エラーを返す。404 や 403 のページそのものを検査したいと、利用者がはっきり求めたときだけ true にする。",
        "Also check a page that was answered with an HTTP status of 400 or above. By default such a page is not checked and the tool returns an error. Set it to true only when the user clearly asks to check the error page itself, such as a 404 or 403 page.",
      ),
    );
  const common = {
    url: z
      .string()
      .max(MAX_URL_LENGTH)
      .describe(
        tr(
          `検査するページの URL (${platform.opensFiles ? "http / https / file" : "http / https"})。開けるのは、起動時に許可したホストだけ。--allow-host を指定せずに起動したときは、localhost、*.localhost、127.0.0.1、[::1] だけを開ける (開発サーバーの http://localhost:3000/ など)。`,
          `URL of the page to check (${platform.opensFiles ? "http, https or file" : "http or https"}). Only hosts allowed at startup can be opened. When the server was started without --allow-host, only localhost, *.localhost, 127.0.0.1 and [::1] can be opened (for example, a dev server at http://localhost:3000/).`,
        ),
      ),
    waitForSelector: z
      .string()
      .max(MAX_SELECTOR_LENGTH)
      .optional()
      .describe(
        tr(
          "読み込み後、この CSS セレクタの要素が現れるまで待つ。SPA の描画待ちに使う。",
          "After load, wait until an element matching this CSS selector appears. Use it to wait for an SPA to render.",
        ),
      ),
    waitMs: z
      .number()
      .int()
      .min(0)
      .max(30_000)
      .optional()
      .describe(
        tr(
          "読み込み後に追加で待つ時間 (ミリ秒)。",
          "Extra time to wait after load, in milliseconds.",
        ),
      ),
    allowErrorPage,
  };
  const viewport = {
    width: z
      .number()
      .int()
      .min(200)
      .max(4000)
      .optional()
      .describe(
        tr(
          "ビューポートの幅 (CSS px)。既定値は 1280。",
          "Viewport width in CSS px. Default 1280.",
        ),
      ),
    height: z
      .number()
      .int()
      .min(200)
      .max(4000)
      .optional()
      .describe(
        tr(
          "ビューポートの高さ (CSS px)。既定値は 720。",
          "Viewport height in CSS px. Default 720.",
        ),
      ),
  };
  const level = z
    .enum(["A", "AA", "AAA"])
    .optional()
    .describe(
      tr(
        "目標とする適合レベル。既定値は AA。",
        "Target conformance level. Default AA.",
      ),
    );
  const wcag = z
    .enum(["2.1", "2.2"])
    .optional()
    .describe(
      tr(
        "対象とする WCAG のバージョン。既定値は 2.2。",
        "WCAG version to audit against. Default 2.2.",
      ),
    );
  // 動画と音声に関する引数。実験的な機能 media を有効にして起動したときだけ働く。
  const media = {
    media: z
      .boolean()
      .optional()
      .describe(
        tr(
          "動画と音声の字幕、音声解説、代替を調べるか。false にすると、字幕や代替を調べるためにはメディアのファイルを読みにいかない。自動で再生する動画のファイルは、音が入っているかを確かめる (1.4.2) ために、false でも読む。既定値は true。実験的な機能 media を有効にして起動したときだけ働く。",
          "Whether to look at captions, audio description and alternatives for video and audio. false keeps kikori from reading media files to look at captions and alternatives. The file of an autoplaying video is still read to check whether it has sound (1.4.2). Default true. Only has an effect when the server was started with the experimental feature media.",
        ),
      ),
  };
  const mediaFrames = {
    mediaFrames: z
      .boolean()
      .optional()
      .describe(
        tr(
          "動画の途中のコマを撮って付けるか。焼き込みの字幕や、映像だけで伝えている内容を見るために使う。既定値は true。screenshot が false のときは撮らない。実験的な機能 media を有効にして起動したときだけ働く。",
          "Whether to attach frames taken partway through each video. They show burnt-in captions and what is conveyed only visually. Default true. Not taken when screenshot is false. Only has an effect when the server was started with the experimental feature media.",
        ),
      ),
  };
  const motion = z
    .boolean()
    .optional()
    .describe(
      tr(
        "画面を撮り比べて、スクリプト、動画、GIF、canvas による動き (2.2.2) を探すか。撮り比べは読み込みから 5 秒を過ぎてから始めるので、false にすると、その待ちの分だけ check_presentation が速くなる。audit_page などでは、ほかの検査と並行して動くので、速くなる分は小さい。false のときは、2.2.2 を確かめたことにしない。既定値は true。",
        "Whether to compare screenshots to find motion made by scripts, videos, GIFs and canvas (2.2.2). The comparison starts more than 5 seconds after load, so false makes check_presentation faster by that wait. In audit_page and the other audits it runs alongside the other checks, so less time is saved. With false, 2.2.2 is not counted as checked. Default true.",
      ),
    );
  // 判断の各項目。audit_urls の判断も同じ項目を使うので、説明を 1 か所で持つ。
  const judgmentFields = {
    id: z
      .string()
      .max(MAX_ID_LENGTH)
      .describe(
        tr(
          "達成基準の番号 (例: 2.4.4)",
          "Success criterion number, e.g. 2.4.4",
        ),
      ),
    verdict: z
      .enum(["pass", "fail", "inapplicable", "unsure"])
      .describe(
        tr(
          "pass: 満たしている / fail: 不適合 / inapplicable: 該当する内容がない / unsure: 材料だけでは決められない",
          "pass: satisfied / fail: not satisfied / inapplicable: no relevant content / unsure: the material is not enough to decide",
        ),
      ),
    reason: z
      .string()
      .max(MAX_TEXT_LENGTH)
      .describe(
        tr(
          "判断の理由。何を見てそう判断したかを、自由に書く。",
          "The reason for the judgment: what you looked at and why you decided so, in your own words.",
        ),
      ),
    evidenceIds: z
      .array(z.string().max(MAX_ID_LENGTH))
      .max(MAX_EVIDENCE_IDS)
      .optional()
      .describe(
        tr(
          "根拠にした材料の ID。collect_evidence が材料の各要素に付けた evidenceId を並べる。一覧になっていない材料や、あるはずのものがないことを根拠にするときは、その item の evidenceId を使う。fail のときは必須。省いた fail と、いまのページの材料に見つからない ID を指す fail は、要確認として扱われる。",
          "The IDs of the material the judgment relies on: the evidenceId values that collect_evidence puts on each entry of its material. When the material is not a list, or when the judgment relies on something that should be there and is not, use the evidenceId of the item itself. Required for fail. A fail without them, or one that names an ID that is not in the material of the page as it is now, is treated as a review item.",
        ),
      ),
    // 廃止した形。受け取るのは、古い形で渡されたことを結果で伝えるためで、中身は使わない。
    evidence: z
      .unknown()
      .optional()
      .describe(
        tr(
          "廃止。使われない。根拠は evidenceIds で渡す。",
          "Removed and not used. Name the evidence in evidenceIds.",
        ),
      ),
  };
  const judgments = z
    .array(z.object(judgmentFields))
    .max(MAX_CRITERIA)
    .optional()
    .describe(
      tr(
        "collect_evidence の材料を見て下した判断。渡すと達成基準の一覧に反映される。自動検査で不適合が見つかった達成基準は、pass を渡しても不適合のままになる。",
        "Judgments made from the material returned by collect_evidence. They are reflected in the criteria list. A criterion that failed an automated check stays failed even if pass is supplied.",
      ),
    );

  register(
    "check_reflow",
    {
      title: tr("リフローと拡大の検査 (WCAG 1.4.4 / 1.4.10)", "Reflow and resize check (WCAG 1.4.4 / 1.4.10)"),
      description: tr(
        "ページを幅 320px (1280px を 400% に拡大した状態) で表示し、横スクロールの発生、画面の外にはみ出す要素、狭めたときに切れる文字を検出する (1.4.10)。200% の拡大の代わりに幅 640px でも表示し、切れる文字、見えなくなる文字、大きくならない文字を検出する (1.4.4)。指摘には達成基準の番号と、対象要素の CSS セレクタが付く。severity が fail のものは機械的に確認できた不適合、review は人の判断が必要なもの。",
        "Renders the page at 320px wide (1280px zoomed to 400%) and detects horizontal scrolling, elements that overflow the viewport and text that gets clipped when narrowed (1.4.10). It also renders the page at 640px wide in place of 200% zoom and detects text that is clipped, no longer shown or does not grow (1.4.4). Each finding carries the success criterion and a CSS selector for the element. Severity fail is a failure confirmed mechanically; review needs a human decision.",
      ),
      inputSchema: {
        ...common,
        width: z
          .number()
          .int()
          .min(200)
          .max(2000)
          .optional()
          .describe(
            tr(
              "検査する幅 (CSS px)。既定値は 320。",
              "Width to check in CSS px. Default 320.",
            ),
          ),
        height: z
          .number()
          .int()
          .min(200)
          .max(2000)
          .optional()
          .describe(
            tr(
              "検査する高さ (CSS px)。既定値は 256。",
              "Height to check in CSS px. Default 256.",
            ),
          ),
      },
      annotations: ANNOTATIONS.check_reflow,
    },
    (args) => respond(() => checkReflow(args)),
  );

  register(
    "check_text_spacing",
    {
      title: tr(
        "テキスト間隔の検査 (WCAG 1.4.12)",
        "Text spacing check (WCAG 1.4.12)",
      ),
      description: tr(
        "行の高さ 1.5、段落の後ろ 2em、字間 0.12em、単語間 0.16em を上書きし、その前後を比べて、新しく切れた文字と重なった文字を検出する。高さや幅を固定したボタン、カード、見出しで起きやすい不具合を見つける。",
        "Overrides line height to 1.5, paragraph spacing to 2em, letter spacing to 0.12em and word spacing to 0.16em, then compares before and after to detect text that becomes clipped or starts to overlap. Finds the problems typical of buttons, cards and headings with a fixed height or width.",
      ),
      inputSchema: { ...common, ...viewport },
      annotations: ANNOTATIONS.check_text_spacing,
    },
    (args) => respond(() => checkTextSpacing(args)),
  );

  register(
    "check_keyboard_focus",
    {
      title: tr(
        "キーボードフォーカスの検査 (WCAG 2.1.1 / 2.1.2 / 2.4.3 / 2.4.7 / 2.4.11 / 2.4.12 / 2.4.13 / 3.2.1)",
        "Keyboard focus check (WCAG 2.1.1 / 2.1.2 / 2.4.3 / 2.4.7 / 2.4.11 / 2.4.12 / 2.4.13 / 3.2.1)",
      ),
      description: tr(
        "実際に Tab キーを押してページを一巡し、フォーカスの順序を記録する。フォーカス表示がない要素、固定ヘッダーなどに隠れる要素、フォーカスが抜け出せない箇所、キーボードで届かない操作部品、フォーカスだけで起きる画面の移動を検出する。data.sequence にフォーカス順の一覧が入るので、順序が意味の通るものかを判断できる。",
        "Presses Tab through the whole page and records the focus order. Detects elements with no focus indicator, elements hidden behind a fixed header or similar, places focus cannot leave, controls the keyboard cannot reach, and context changes triggered by focus alone. data.sequence lists the focus order so you can judge whether it makes sense.",
      ),
      inputSchema: {
        ...common,
        ...viewport,
        maxSteps: z
          .number()
          .int()
          .min(1)
          .max(1000)
          .optional()
          .describe(
            tr(
              "Tab キーを押す回数の上限。既定値は 150。",
              "Maximum number of Tab presses. Default 150.",
            ),
          ),
      },
      annotations: ANNOTATIONS.check_keyboard_focus,
    },
    (args) => respond(() => checkKeyboardFocus(args)),
  );

  register(
    "check_axe",
    {
      title: tr("axe-core による検査", "axe-core check"),
      description: tr(
        "axe-core のルールを実行し、代替テキスト、コントラスト、ラベル、ARIA、言語指定などの不備を検出する。結果は達成基準ごとに整理して返す。自動で判定できなかったものは review になる。",
        "Runs the axe-core rules and detects problems with text alternatives, contrast, labels, ARIA, language declarations and more. Results are organised by success criterion. Anything axe could not decide becomes review.",
      ),
      inputSchema: { ...common, level, wcag, ...viewport },
      annotations: ANNOTATIONS.check_axe,
    },
    (args) => respond(() => checkAxe(args)),
  );

  register(
    "check_link_purpose",
    {
      title: tr(
        "リンクの目的の検査 (WCAG 2.4.4 / 2.4.9)",
        "Link purpose check (WCAG 2.4.4 / 2.4.9)",
      ),
      description: tr(
        "名前が「こちら」「ここ」「詳細」「click here」「here」「more」などの決まった文言だけのリンクを調べる。2.4.4 では、同じ文か段落、リストの項目、表のセルかその見出し、aria-describedby のどれにも目的を補う文脈がないときに不適合にする。2.4.9 では、その文言だけで不適合にする。ただし、リンクの文言を変える仕組みに見える部品がページにあるときは、その部品が働くかを確かめられないので、2.4.9 は要確認にする (F84)。文脈や名前を決められないときは要確認にする。文脈は無いが、直前の見出しの下にある決まった文言のリンクがそれ一つだけのときも、2.4.4 は要確認にする。見出しとあわせて目的を示す達成方法 (H80) があるため。これ以外のリンクの文言は、これまでどおり判断に回す。",
        'Checks links whose accessible name is only a generic phrase, such as "click here", "here", "more" or "read more", including the same kind of phrase in Japanese. For 2.4.4, a link fails when nothing in the same sentence or paragraph, list item, table cell or its header, or aria-describedby gives it context. For 2.4.9, the phrase alone fails, because the link text has to describe the purpose. When the page has a control that looks like a way to change the link text, 2.4.9 is a review item instead, because whether that control works cannot be confirmed (F84). When the context or the name cannot be determined, the link is returned for review. A link with no such context that is the only generic link under the heading before it is also a review item for 2.4.4, because a link can be identified together with its preceding heading (technique H80). Other link text is still left to judgment.',
      ),
      inputSchema: { ...common, ...viewport },
      annotations: ANNOTATIONS.check_link_purpose,
    },
    (args) => respond(() => checkLinkPurpose(args)),
  );

  register(
    "check_presentation",
    {
      title: tr(
        "ターゲットのサイズ・視覚的提示・動きの検査 (WCAG 2.5.5 / 2.5.8 / 1.4.8 / 2.2.2 / 1.4.2 / 1.3.5 / 1.3.3 / 1.3.1 / 3.3.2 / 3.1.1 / 3.1.2 / 1.2.2 / 1.2.4 / 1.2.9)",
        "Target size, visual presentation and motion check (WCAG 2.5.5 / 2.5.8 / 1.4.8 / 2.2.2 / 1.4.2 / 1.3.5 / 1.3.3 / 1.3.1 / 3.3.2 / 3.1.1 / 3.1.2 / 1.2.2 / 1.2.4 / 1.2.9)",
      ),
      description: tr(
        "押せる範囲が 44 × 44px に届かない操作部品、24 × 24px に届かず隣との間隔も足りない操作部品、両端揃えや行の高さ・行の長さが基準を外れる文章、5 秒を超えて動き続けるアニメーションや表示 (アニメーションの宣言と、5 秒後に撮り比べた画面から見つける)、音声つきの自動再生、autocomplete のない個人情報の入力欄、type が email か url の欄で type と合わない autocomplete の値を検出する。2.5.5 と 1.4.8 はレベル AAA、2.5.8 は WCAG 2.2 のレベル AA の達成基準。見出しのように目立たせてあるのに、見出しとしてマークアップされていない文字の候補があれば、1.3.1 を判断待ちとして返す。候補は指摘にしない。値を入力する欄があれば、ラベルや説明を確かめるために 3.3.2 を判断待ちとして返す。ボタンだけのフォームは数えない。欄を示す、画面に見える手がかりがプレースホルダーだけに見える欄は、3.3.2 の要確認にする。プレースホルダーは、入力を始めると消えるため。lang 属性の言語と、文章の文字の種類も比べる。lang が en なのに文章のほとんどがかなと漢字であるような場合は、3.1.1 (部分の lang 属性なら 3.1.2) の不適合にする。ラテン文字の文章はローマ字の場合があるので、要確認にとどめる。ページの言語とは別の文字で書かれた、lang 属性のない文章は、3.1.2 の要確認にする。固有名詞や専門用語は 3.1.2 の対象から除かれているため。同じ文字で書く言語どうしの取り違えは決めず、判断に任せる。形、色、大きさ、位置、音に触れている文章は、1.3.3 の要確認にする。文章の中の名前から、ボタンや見出しの対象を特定できるときは、要確認にしない。実験的な機能 media を有効にしたときは、空の字幕や途中で終わる字幕 (1.2.2) と、生配信らしいメディア (1.2.4、1.2.9) を要確認にし、字幕や代替を判断する達成基準を判断待ちとして返す。判断待ちとして返すものは、ほかにもある。ページの内容によっては、3.3.4、3.3.5 と、レベル AAA の 1.3.6、2.4.10、3.1.3、3.1.4、3.1.5 も判断待ちになる。",
        "Detects controls whose target is smaller than 44 × 44px, controls below 24 × 24px that are also too close to a neighbour, text that is justified or whose line height or line length is out of range, animations and other content that keep moving for more than 5 seconds (found from the declared animations and by comparing screenshots taken after 5 seconds), autoplaying media with sound, personal-data fields without autocomplete, and autocomplete values that do not fit a field of type email or url. 2.5.5 and 1.4.8 are Level AAA criteria; 2.5.8 is a Level AA criterion of WCAG 2.2. When there are candidates for text styled to stand out like a heading that is not marked up as one, 1.3.1 is returned as needing judgment; the candidates are not reported as findings. When there are fields that take input, 3.3.2 is returned as needing judgment, so that their labels or instructions can be checked; a form with buttons only does not count. A field whose only visible cue seems to be its placeholder is a review item for 3.3.2, because a placeholder disappears once the user starts typing. It also compares the language a lang attribute names with the script of the text. A page with lang set to en whose text is almost all kana and kanji, for example, is a failure of 3.1.1 (of 3.1.2 for a lang attribute on a part). Text in Latin letters may be romanized, so it is a review item only. A passage in a script other than the page language's that has no lang attribute is a review item for 3.1.2, because proper names and technical terms are exempt from 3.1.2. A mix-up between languages that share a script is not decided and is left to judgment. Sentences that mention shape, color, size, position or sound are review items for 1.3.3. When a name in the sentence identifies a button or a heading, that sentence is left out of the review items. With the experimental feature media turned on, captions that are empty or stop early (1.2.2) and media that look like a live stream (1.2.4, 1.2.9) are review items, and the criteria for captions and alternatives are returned as needing judgment. Depending on the content of the page, 3.3.4, 3.3.5 and the Level AAA criteria 1.3.6, 2.4.10, 3.1.3, 3.1.4 and 3.1.5 can need judgment too.",
      ),
      inputSchema: { ...common, ...viewport, motion, ...media },
      annotations: ANNOTATIONS.check_presentation,
    },
    (args) => respond(() => checkPresentation(args)),
  );

  register(
    "check_interaction",
    {
      title: tr(
        "操作して確かめる検査 (WCAG 1.4.13 / 2.1.4 / 3.2.2 / 2.5.1 / 2.5.2 / 2.5.4 / 2.5.7 / 3.3.8 / 3.3.9 / 1.4.11 / 2.3.1 / 2.3.3 / 4.1.3 / 2.1.1 / 3.2.1 / 2.2.4 / 3.2.5)",
        "Interaction check (WCAG 1.4.13 / 2.1.4 / 3.2.2 / 2.5.1 / 2.5.2 / 2.5.4 / 2.5.7 / 3.3.8 / 3.3.9 / 1.4.11 / 2.3.1 / 2.3.3 / 4.1.3 / 2.1.1 / 3.2.1 / 2.2.4 / 3.2.5)",
      ),
      description: tr(
        "実際に操作して確かめる。要素にホバーして現れた内容が消せるか・ポインタを載せられるか、文字キーだけで動くショートカットがないか、入力欄の値を変えただけで画面が移動しないかを調べる。押したときの処理を持つ要素は、押したままポインタを動かして、ポインタに付いて動くかを確かめる。動いたものは、ドラッグで操作する要素として 2.5.7 の要確認にする。このとき、試した要素の mousedown と pointerdown の処理は動く。ボタンやリンクなどの押して実行する部品は、ドラッグを示す指定がなければ押さない。あわせて、ポインタや端末の動きを受け取るイベントリスナー、入力欄の境界のコントラスト、速い点滅、ステータスメッセージの領域、ドラッグで操作する要素、貼り付けを拒否するパスワード欄、CAPTCHA や計算の問いなどの認知機能のテストの候補 (3.3.8、3.3.9) を調べる。ホバーで現れてキーボードでは出せない内容 (2.1.1)、読み込んだだけで、またはフォーカスで開く新しいウィンドウ (3.2.1、3.2.5、2.2.4)、新しいウィンドウで開くと示していないリンク (3.2.5) も報告する。実験的な検査 interaction-motion を有効にしたときは、ページをさらに開き直してスクロールとホバーを試し、動きを減らす設定でも止まらない動き (2.3.3) を要確認として返す。ページを移動する要求と GET 以外の要求は止める。GET の要求は止めないので、GET でデータを変えるサーバーでは、データが変わることがある。",
        "Checks by actually operating the page. Hovers elements to see whether the revealed content can be dismissed and hovered, looks for shortcuts triggered by a character key alone, and checks that changing a field's value does not move the page. Holds the pointer down on elements that listen for the down event and moves it; an element that follows the pointer is a review item for 2.5.7, as one operated by dragging. The mousedown and pointerdown handlers of the tried elements run. Controls activated by pressing, such as buttons and links, are not pressed unless their styling points to dragging. Also inspects event listeners for pointer and device motion, the contrast of field boundaries, fast flashing, status message regions, elements operated by dragging, password fields that reject paste, and candidates for a cognitive function test such as CAPTCHAs and arithmetic questions (3.3.8, 3.3.9). It also reports hover content that the keyboard cannot reveal (2.1.1), new windows opened on load or on focus (3.2.1, 3.2.5, 2.2.4), and links that open a new window without saying so (3.2.5). With the experimental check interaction-motion turned on, it also reopens the page to scroll and hover, and returns motion that does not stop under the reduced motion preference (2.3.3) as review items. Navigation requests and requests other than GET are blocked. GET requests are not, so a server that changes data on GET can still be changed.",
      ),
      inputSchema: { ...common, ...viewport },
      annotations: ANNOTATIONS.check_interaction,
    },
    (args) => respond(() => checkInteraction(args)),
  );

  register(
    "check_form_errors",
    {
      title: tr(
        "フォームのエラーの検査 (WCAG 3.3.1 / 3.3.3 / 3.3.4 / 3.3.6 / 4.1.3)",
        "Form error check (WCAG 3.3.1 / 3.3.3 / 3.3.4 / 3.3.6 / 4.1.3)",
      ),
      description: tr(
        "先頭の 3 つまでのフォームを、空のままと、形式の合わない値で送信してみて、エラーの示し方を記録する。エラーの文章が現れるか、入力欄と結びついているか、支援技術に通知されるか、フォーカスがどこへ動くかを調べる。試す間は通信をすべて止めるので、送信の要求は外に出ない。入力するのはあらかじめ決めた値だけ。サーバー側で検証するフォームのエラーは確かめられない。文面が誤りと直し方を伝えているか (3.3.1、3.3.3)、誤りを防ぐ手段が要るフォームか (3.3.4、3.3.6) は、data.forms を見て判断する。フォームがあるページでは、3.3.6 を判断待ちとして返す。",
        "Submits the first three forms, each empty and with wrongly formatted values, and records how errors are shown: whether error text appears, whether it is tied to its field, whether it is announced to assistive technology, and where focus moves. All requests are blocked while trying, so nothing is submitted. Only predefined values are entered. Errors from validation on the server cannot be checked. Whether the text says what is wrong and how to fix it (3.3.1, 3.3.3), and whether the form needs error prevention (3.3.4, 3.3.6), is judged from data.forms. On a page with a form, 3.3.6 is returned as needing judgment.",
      ),
      inputSchema: { ...common, ...viewport },
      annotations: ANNOTATIONS.check_form_errors,
    },
    (args) => respond(() => checkFormErrors(args)),
  );

  register(
    "check_time_limits",
    {
      title: tr("時間制限の検査 (WCAG 2.2.1 / 2.2.3)", "Time limit check (WCAG 2.2.1 / 2.2.3)"),
      description: tr(
        "ページの時計を 2 時間ぶん進めて、スクリプトによる別のページへの移動、ダイアログ、時間切れの通知を探す。見つけたものは要確認として返す。時間制限にあたるか、解除や延長の手段があるかは、data.events を見て判断する。何か起きたときは、時間制限が欠かせないものか (2.2.3) も判断待ちとして返す。サーバー側で切れるセッションは見つけられない。何も見つからなくても、時間制限がないことの証明にはならない。",
        "Advances the page's clock by two hours and looks for script-driven moves to another page, dialogs and notices of expiry. What it finds is returned as review items. Whether it is a time limit, and whether it can be turned off or extended, is judged from data.events. When something happened, whether the time limit is essential (2.2.3) is returned as needing judgment too. A session that expires on the server cannot be found. Finding nothing is not proof that there is no time limit.",
      ),
      inputSchema: { ...common, ...viewport },
      annotations: ANNOTATIONS.check_time_limits,
    },
    (args) => respond(() => checkTimeLimits(args)),
  );

  register(
    "check_ja_reading",
    {
      title: tr(
        "日本語の読み上げの検査 (WCAG 1.3.2 / 3.1.6)",
        "Japanese reading check (WCAG 1.3.2 / 3.1.6)",
      ),
      description: tr(
        "日本語の文章のうち、スクリーンリーダーが書き手の意図と違って読みそうな箇所を探す。1 文字ずつ空白や改行で区切った語は、達成基準 1.3.2 の要確認として返す。半角カタカナ、丸数字などの文字、見出しやリンクの名前の中の記号、文字で作った図、略して書いた日付は、WCAG の指摘とは分けて data.readingNotes に返す。読みが複数ある語の候補は data.ambiguousReadings に返し、候補があれば達成基準 3.1.6 を判断待ちにする。対象は lang が ja の部分の横書きの文章で、ルビのある箇所は外す。実際にどう読まれるかは、スクリーンリーダーによって違う。",
        "Looks for Japanese text that a screen reader is likely to read differently from what the author meant. Words written one character at a time with spaces or line breaks are returned as review items for 1.3.2. Half-width katakana, characters such as circled numbers, symbols in the names of headings and links, text art and abbreviated dates are returned apart from the WCAG findings, in data.readingNotes. Words with more than one reading are returned in data.ambiguousReadings, and when there are any, 3.1.6 is marked as needing a judgment. Only horizontal text in parts whose lang is ja is looked at, and text with ruby is left out. How the text is actually read depends on the screen reader.",
      ),
      inputSchema: { ...common, ...viewport },
      annotations: ANNOTATIONS.check_ja_reading,
    },
    (args) => respond(() => checkJaReading(args)),
  );

  register(
    "check_states",
    {
      title: tr(
        "操作のあとで現れる内容の検査",
        "Check content that appears after an action",
      ),
      description: tr(
        "ダイアログ、メニュー、タブ、アコーディオンのように、押すと内容が現れる部品を 1 つずつ押して、現れた内容を調べる。押すのは、開閉することをマークアップが宣言している部品 (aria-expanded、aria-haspopup、選ばれていない role=tab、閉じている details、popovertarget、commandfor)。ページに隠れたダイアログかメニューがあるときだけ、宣言のないボタンも 3 個まで押す。押す部品は呼び出し側からは指定できない。リンク、フォームの送信ボタン、状態を変えるトグル、削除や購入を思わせる名前の部品は押さない。部品ごとにページを開き直し、押す前に GET 以外の通信を止める。ログイン状態を読み込んでいるときは、通信をすべて止める。現れた内容に axe をかけ、ダイアログではフォーカスが中へ移るかなどを見る (2.4.3)。押しても aria-expanded が変わらないとき (4.1.2) と、メニューらしいのに開閉を宣言していないボタンは、要確認として返す。現れた内容の中の切り替えスイッチは 3 個まで押し、見た目が変わったのに aria-checked や aria-pressed が変わらないものを要確認として返す (4.1.2)。1 ページで押すのは 10 個まで。",
        "Presses, one at a time, controls that reveal content when pressed, such as dialogs, menus, tabs and accordions, and checks what appears. It presses controls whose markup declares that they open something (aria-expanded, aria-haspopup, an unselected role=tab, a closed details, popovertarget, commandfor). Only when the page has a hidden dialog or menu does it also press up to 3 buttons that declare nothing. The caller cannot choose what is pressed. Links, form submit buttons, toggles that change a state, and controls whose names suggest deleting or buying are not pressed. The page is opened anew for each control, and requests other than GET are blocked before pressing; with a login state loaded, every request is blocked. axe is run on the revealed content, and for a dialog, whether focus moves into it is checked (2.4.3). A control that reveals content without changing aria-expanded (4.1.2), and a button that looks like a menu but declares nothing, are returned as review items. Up to 3 switches inside the revealed content are pressed, and one whose look changes while aria-checked or aria-pressed does not is returned as a review item (4.1.2). At most 10 controls are pressed per page.",
      ),
      inputSchema: { ...common, ...viewport, level, wcag },
      annotations: ANNOTATIONS.check_states,
    },
    (args) => respond(() => checkStates(args)),
  );

  register(
    "check_extra_reviews",
    {
      title: tr(
        "既定の検査が見ていない形の検査",
        "Check patterns the default checks leave out",
      ),
      description: tr(
        "既定の検査が見ていない形を調べて、要確認として返す。不適合は出さない。調べるのは次の 5 つ。同じ名前で中身の違う iframe (4.1.2)。tabindex が負で、中に操作できる要素がある iframe (2.1.1)。ARIA の役割で作った表の、どのセルにも結び付かない見出しセル (1.3.1)。読み込みから 5 秒を過ぎても書き換わり続ける文字 (2.2.2)。記号のキーだけで動くショートカット (2.1.4)。キーを試す間は、ページの移動と GET 以外の通信を止める。見ているのは一部の形だけなので、指摘がなくても、その達成基準を調べたとは報告しない。",
        "Looks at patterns the default checks leave out and flags them for review. It reports no failures. Five things are looked at: iframes that share a name while their content differs (4.1.2); an iframe with a negative tabindex that holds elements taking keyboard focus (2.1.1); header cells assigned to no cell in a table built with ARIA roles (1.3.1); text that is still being rewritten more than 5 seconds after load (2.2.2); and shortcuts triggered by a symbol key alone (2.1.4). While keys are tried, navigation and requests other than GET are blocked. Only some patterns are covered, so finding nothing is not reported as having checked the criterion.",
      ),
      inputSchema: { ...common, ...viewport },
      annotations: ANNOTATIONS.check_extra_reviews,
    },
    (args) => respond(() => checkExtraReviews(args)),
  );

  register(
    "collect_evidence",
    {
      title: tr("判断材料の収集", "Collect evidence for judgment"),
      description: tr(
        `機械的には判定できず、内容を見て判断する達成基準について、判断材料を集めて返す。対応している達成基準は ${judgeable().join("、")}。それぞれに、答えるべき問い (question)、不適合とする条件 (failWhen)、材料 (evidence: 画像と代替テキストの一覧、HTML 順の文章、リンクの文言と文脈、見出しとラベルなど) が付く。ページ全体のスクリーンショットも画像として返す。縦 6000px を超えるページは、そこまでで切る。2.4.2 では、題名を比べるために、同じオリジンのほかのページを 4 つまで開く。2.4.4 と 2.4.9 では、同じ文言で行き先の違うリンクの行き先を、同じオリジンのものだけ開いて読む。スクリプトで移動するリンクは、行き先を読むために、ページをもう 1 つ開いてリンクを押すことがある。そのときは移動を取り消し、GET 以外の要求を止める。ログイン状態を読み込んでいるときは、どのページも開かず、リンクも押さない。audit_page の結果で needs_judgment になった達成基準について呼び出し、判断を audit_page の judgments に渡して再実行する。`,
        `Gathers material for success criteria that cannot be decided mechanically and need a look at the content. Supported criteria: ${judgeable().join(", ")}. Each comes with the question to answer (question), the condition for failure (failWhen) and the material (evidence: images with their text alternatives, text in HTML order, link text with context, headings and labels, and so on). A full-page screenshot is returned as an image, cut at 6000px tall. For 2.4.2 it opens up to 4 other pages on the same origin to compare their titles. For 2.4.4 and 2.4.9 it opens the destinations of links that share a text and go to different URLs, only on the same origin. To find where a link that navigates by script goes, it may open the page a second time and click the link there, with the move cancelled and requests other than GET blocked. With a login state loaded, it opens no other page and clicks nothing. Call it for criteria that audit_page marked needs_judgment, then run audit_page again with your decisions in judgments.`,
      ),
      inputSchema: {
        ...common,
        criteria: z
          .array(z.string().max(MAX_ID_LENGTH))
          .max(MAX_CRITERIA)
          .optional()
          .describe(
            tr(
              "材料を集める達成基準の番号。省くと、対応しているもののうち、いまの設定で集められるものすべてを集める。有効にしていない実験的な機能の達成基準と、media が false のときの動画と音声の達成基準は除く。",
              "Success criteria to gather material for. Omit to gather for every supported one that the current settings allow: criteria of experimental features that are turned off, and the video and audio criteria when media is false, are left out.",
            ),
          ),
        screenshot: z
          .boolean()
          .optional()
          .describe(
            tr(
              "ページ全体のスクリーンショットを付けるか。既定値は true。",
              "Whether to attach a full-page screenshot. Default true.",
            ),
          ),
        ...media,
        ...mediaFrames,
      },
      annotations: ANNOTATIONS.collect_evidence,
    },
    (args) =>
      respondWithImages(async () => {
        const { screenshots, ...body } = await collectEvidence(args);
        return { body, images: screenshots };
      }),
  );

  register(
    "capture_screenshot",
    {
      title: tr("スクリーンショットの撮影", "Capture a screenshot"),
      description: tr(
        "ページ、または selector で指定した要素のスクリーンショットを画像として返す。collect_evidence の全体像では細部が見えないとき、画像の中の文字、アイコンのコントラスト、指摘された要素の見た目を確かめるのに使う。width を 320 にすると、リフローした状態を確認できる。",
        "Returns a screenshot of the page, or of the element given by selector, as an image. Use it when the overview from collect_evidence lacks detail: to read text inside images, check icon contrast or look at an element named in a finding. Set width to 320 to see the reflowed layout.",
      ),
      inputSchema: {
        ...common,
        selector: z
          .string()
          .max(MAX_SELECTOR_LENGTH)
          .optional()
          .describe(
            tr(
              "この CSS セレクタの要素だけを撮る。省くとページを撮る。",
              "Capture only the element matching this CSS selector. Omit to capture the page.",
            ),
          ),
        fullPage: z
          .boolean()
          .optional()
          .describe(
            tr(
              "ページ全体を撮るか。既定値は false (表示領域だけ)。selector を指定したときは無視される。",
              "Whether to capture the full page. Default false (viewport only). Ignored when selector is given.",
            ),
          ),
        ...viewport,
      },
      annotations: ANNOTATIONS.capture_screenshot,
    },
    (args) =>
      respondWithImages(async () => {
        const shot = await captureScreenshot(args);
        return {
          body: { url: args.url, selector: args.selector ?? null },
          images: [shot],
        };
      }),
  );

  register(
    "audit_page",
    {
      title: tr(
        "WCAG の全達成基準に対する監査",
        "Audit against every WCAG success criterion",
      ),
      description: tr(
        "axe-core とこのサーバーの全検査を実行し、WCAG 2.2 (wcag で 2.1 も選べる) の目標レベルまでの全達成基準について状態を返す。criteria に達成基準ごとの状態が入る。fail は不適合、review は確認が必要な箇所あり、needs_judgment は内容を見た判断が必要、no_issue_found は自動検査の範囲で問題なし、inapplicable は対象の要素がなく該当しないと推定、not_checked は kikori に調べる手段がなく人の確認が必要。needs_judgment と review の達成基準は、collect_evidence で材料を集めて判断し、judgments に渡して再実行すると judged_pass などに変わる。conformance.verdict は、不適合があれば nonconformant、確認が残っていれば undetermined、すべて解消すれば no_failure_found になる。有効にしていない実験的な検査だけが調べる範囲がページにあるときは、その達成基準の note に、見ていない範囲と検査の名前が入る。",
        "Runs axe-core and every check in this server, and returns a status for every WCAG 2.2 success criterion up to the target level (set wcag to audit against 2.1 instead). criteria holds the status of each one: fail is a failure, review has spots that need checking, needs_judgment requires a look at the content, no_issue_found means nothing was found within what automation covers, inapplicable means no relevant element was found so it is presumed not to apply, and not_checked means kikori has no way to check it and a person must check. For needs_judgment and review, gather material with collect_evidence, decide, and run again with judgments to turn them into judged_pass and so on. conformance.verdict is nonconformant when there is a failure, undetermined while anything is open, and no_failure_found once everything is resolved. When the page has something that only an experimental check that is turned off looks at, the note of that criterion says what was not looked at and names the check.",
      ),
      inputSchema: { ...common, level, wcag, judgments, motion, ...media },
      annotations: ANNOTATIONS.audit_page,
    },
    // 廃止した evidence は、型の上では判断の一部ではない。受け取ったまま渡し、判断を照らし合わせるところで見分ける。
    (args) => respond(() => auditPage(args as Parameters<typeof auditPage>[0])),
  );

  register(
    "audit_site",
    {
      title: tr(
        "複数ページにまたがる WCAG の監査",
        "WCAG audit across several pages",
      ),
      description: tr(
        "複数のページを監査し、サイト全体としての達成基準ごとの状態を返す。各ページに audit_page と同じ検査を行ったうえで、ページどうしを比べて、ナビゲーションの並び順の一貫性 (3.2.3)、同じ行き先のリンク名の一貫性 (3.2.4)、タイトルの重複 (2.4.2)、ページにたどり着く手段の数 (2.4.5)、現在位置の手がかり (2.4.8)、ヘルプの位置の一貫性 (3.2.6)、同じ内容の再入力 (3.3.7) を調べる。urls を省くと、url のページにある同じサイト内のリンクを maxPages までたどる。ログイン状態を読み込んでいるときは、リンクをたどらないので、検査するページを urls で指定する。検査するページは、urls を指定したときも、起点のページを含めて maxPages まで。見つけたのに検査しなかったページは、結果の crawl と notes に出す。検査の間にページの URL が変わった検査は、どちらの画面の指摘かを決められないので、不適合を要確認に下げて、pages の urlChanges に書く。kikori からはフォームを送信しない。ページを操作する検査の間は、ページの移動と GET 以外の要求を止める。ページ数に比例して時間がかかる。",
        "Audits several pages and returns the status of each success criterion for the site as a whole. Runs the same checks as audit_page on every page, then compares pages for consistent navigation order (3.2.3), consistent names for links to the same destination (3.2.4), duplicate titles (2.4.2), the number of ways to reach a page (2.4.5), cues for the current location (2.4.8), a consistent position for help (3.2.6) and fields that ask for the same information again (3.3.7). When urls is omitted, same-site links on the url page are followed up to maxPages. With a login state loaded, no links are followed; list the pages to audit in urls. Even with urls, at most maxPages pages are audited, counting the start page. Pages that were found and not audited are listed in crawl and notes of the result. A check during which the page URL changed has its failures lowered to review items, because it cannot be told which screen they belong to, and is listed in urlChanges in pages. kikori does not submit forms itself; while a check operates a page, page moves and requests other than GET are blocked. Time grows with the number of pages.",
      ),
      inputSchema: {
        ...common,
        url: z
          .string()
          .max(MAX_URL_LENGTH)
          .describe(
            tr(
              "起点のページの URL。urls を省いたときは、このページから同じサイト内のリンクをたどる。",
              "URL of the start page. When urls is omitted, same-site links on this page are followed.",
            ),
          ),
        urls: z
          .array(z.string().max(MAX_URL_LENGTH))
          .max(20)
          .optional()
          .describe(
            tr(
              "検査するページの URL の一覧。指定したときはリンクをたどらず、起点のページとこの一覧だけを検査する。それでも、検査するのは起点のページを含めて maxPages まで。一覧のすべてを検査するには、maxPages を、一覧と起点のページを合わせた数にする。起点のページを一覧に入れると、1 ページとして数える。maxPages の上限は 20 なので、20 個の URL を検査するには、起点のページを一覧に含める。",
              "URLs of the pages to audit. When given, no links are followed; only the start page and this list are audited. Still, at most maxPages pages are audited, counting the start page. To audit the whole list, set maxPages to the number of pages in the list plus the start page. The start page counts once when it is also in the list. maxPages is at most 20, so to audit 20 URLs, include the start page in the list.",
            ),
          ),
        maxPages: z
          .number()
          .int()
          .min(1)
          .max(20)
          .optional()
          .describe(
            tr(
              "検査するページ数の上限。起点のページを含めて数える。urls を指定したときも同じ。既定値は 5、上限は 20。",
              "Maximum number of pages to audit, counting the start page, with or without urls. Default 5, at most 20.",
            ),
          ),
        level,
        wcag,
        judgments,
        motion,
        ...media,
      },
      annotations: ANNOTATIONS.audit_site,
    },
    (args) => respond(() => auditSite(args as Parameters<typeof auditSite>[0])),
  );

  register(
    "list_site_urls",
    {
      title: tr("検査する URL の候補の収集", "Collect candidate URLs to audit"),
      description: tr(
        "起点のページから、検査する URL の候補を集めて返す。検査はしない。候補は、起点と同じオリジンで、起動時に許可したホストにある URL だけ。集める元は、ページのリンク (深さは depth、既定は 1) と sitemap.xml。計測用のクエリや末尾のスラッシュの違いは、同じページとしてまとめる。30 件を超えたら、パスの形ごとに件数と例をまとめて返す。500 件で打ち切り、そのことを返す。ログイン状態を読み込んでいるときは、起点のページより先を開かない。ログアウトや削除を思わせる URL には caution、robots.txt が拒む URL には disallowed の印が付き、どちらもリンクを集めるためには開かない。返ってきた一覧は利用者に見せて、検査する URL を決めてもらうこと。決まった URL だけを audit_urls に渡す。",
        "Collects, from a start page, the URLs that could be audited. It audits nothing. Candidates are only URLs on the origin of the start page and on a host allowed at startup. They come from links on pages (to the depth given, default 1) and from sitemap.xml. URLs that differ only in tracking parameters or a trailing slash are merged. Above 30 candidates they are grouped by the shape of their paths, with a count and examples. Collection stops at 500 and says so. With a login state loaded, no page beyond the start page is opened. URLs that suggest logging out or deleting are marked caution and URLs that robots.txt disallows are marked disallowed; neither is opened to collect links. Show the list to the user and let them decide which URLs to audit, then pass only those to audit_urls.",
      ),
      inputSchema: {
        ...common,
        url: z
          .string()
          .max(MAX_URL_LENGTH)
          .describe(tr("起点のページの URL。", "URL of the start page.")),
        sources: z
          .array(z.enum(["links", "sitemap"]))
          .max(2)
          .optional()
          .describe(
            tr(
              "候補を集める元。既定値は links と sitemap の両方。",
              "Where to collect candidates from. Default: both links and sitemap.",
            ),
          ),
        depth: z
          .number()
          .int()
          .min(0)
          .max(3)
          .optional()
          .describe(
            tr(
              "リンクをたどる深さ。1 は、起点のページにあるリンクまで。既定値は 1、上限は 3。",
              "How deep to follow links. 1 means the links on the start page. Default 1, at most 3.",
            ),
          ),
        urls: z
          .array(z.string().max(MAX_URL_LENGTH))
          .max(500)
          .optional()
          .describe(
            tr(
              `利用者が挙げた URL。候補に加えて、同じページを指すものをまとめる。起点と別のオリジン、ページではないファイル、2048 文字を超える URL などは加えず、rejected に理由とともに返す。${MAX_URL_LENGTH} 文字を超える URL が 1 つでもあると、呼び出しの全体を受け付けない。`,
              `URLs the user listed. They are added to the candidates, and ones pointing to the same page are merged. URLs on another origin, files that are not pages, URLs longer than 2048 characters and the like are not added; rejected returns them with the reason. If any URL is longer than ${MAX_URL_LENGTH} characters, the whole call is refused.`,
            ),
          ),
      },
      annotations: ANNOTATIONS.list_site_urls,
    },
    (args) => respond(() => listSiteUrls(args)),
  );

  register(
    "audit_urls",
    {
      title: tr(
        "決まった URL だけの WCAG の監査",
        "WCAG audit of the listed URLs only",
      ),
      description: tr(
        "渡された URL だけを 1 つずつ監査し、URL ごとの結果を返す。リンクはたどらず、途中で対象を増やさない。利用者が検査すると決めた URL だけを渡すこと。候補は list_site_urls で集められる。各 URL に audit_page と同じ検査を行い、pages に URL ごとの状態、未解決の達成基準、指摘を返す。指摘には、どの状態で見つかったか (state) が付く。着いた先が一覧のほかの URL なら duplicate_of、一覧にない URL なら redirected_out_of_scope として記録し、検査しない (http から https に上がっただけのときは検査する)。検査の間に URL が変わった検査は、不適合を要確認に下げて、そのことを書く。summary は URL ごとの結果の要約で、サイト全体の適合の判定ではない。1 回に 20 URL まで。時間の予算 (budgetMinutes) を使い切ると、残りは not_audited になる。呼び出しの上限 (予算に 10 分を足した長さ) で打ち切った URL も、reason を deadline として not_audited になる。judgments には url を付けて渡す。",
        "Audits only the URLs given, one at a time, and returns a result for each. It follows no links and adds no targets on the way. Pass only the URLs the user decided to audit; list_site_urls collects candidates. Each URL gets the same checks as audit_page, and pages holds, per URL, its status, its open criteria and its findings. Each finding says in which state it was found (state). A URL that lands on another URL in the list is recorded as duplicate_of, and one that lands outside the list as redirected_out_of_scope; neither is audited (a move from http to https alone is followed). A check during which the URL changed has its failures lowered to review items, and says so. summary sums up the per-URL results and is not a verdict on the site as a whole. At most 20 URLs per call. When the time budget (budgetMinutes) runs out, the rest are not_audited; URLs cut by the call's hard limit (the budget plus 10 minutes) are not_audited with reason deadline. Give each judgment its url.",
      ),
      inputSchema: {
        urls: z
          .array(z.string().max(MAX_URL_LENGTH))
          .min(1)
          .max(MAX_URLS)
          .describe(
            tr(
              `監査する URL の一覧。${MAX_URLS} 件まで。それより多いときは、何も監査せずにエラーを返すので、分けて呼び出す。`,
              `The URLs to audit. At most ${MAX_URLS}. A longer list is refused with an error and nothing is audited, so split it over several calls.`,
            ),
          ),
        waitForSelector: common.waitForSelector,
        waitMs: common.waitMs,
        allowErrorPage,
        level,
        wcag,
        judgments: z
          .array(
            z.object({
              url: z
                .string()
                .max(MAX_URL_LENGTH)
                .describe(tr("判断が当てはまるページの URL。urls に渡した URL のどれか。", "URL of the page the judgment applies to: one of the URLs given in urls.")),
              ...judgmentFields,
            }),
          )
          // URL ごとに、1 ページの判断と同じ数まで。
          .max(MAX_URLS * MAX_CRITERIA)
          .optional()
          .describe(
            tr(
              "URL ごとの判断。url に、判断が当てはまるページの URL を入れる。ほかは audit_page の judgments と同じ。",
              "Judgments per URL. url names the page a judgment applies to. The rest is as in the judgments of audit_page.",
            ),
          ),
        budgetMinutes: z
          .number()
          .int()
          .min(1)
          .max(60)
          .optional()
          .describe(
            tr(
              "全体にかける時間の予算 (分)。既定値は 15。",
              "Time budget for the whole call, in minutes. Default 15.",
            ),
          ),
        motion,
        ...media,
      },
      annotations: ANNOTATIONS.audit_urls,
    },
    (args) => respond(() => auditUrls(args as Parameters<typeof auditUrls>[0])),
  );
}
