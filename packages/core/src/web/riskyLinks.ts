/**
 * 開いたり押したりすると、ログアウト、購読の解除、削除、購入のような操作になりかねないリンクを見分ける。
 * リンクの文言と URL の語は、ここだけで決める。判断材料を集めるときに行き先を開くかどうかも、
 * スクリプトで動くリンクを押すかどうかも、同じ語で決める。
 */

/** 言い方のあとに許す、矢印か記号 1 つ。記号のあとに文字が続く名前 (「登録 > 手続きの流れ」) には当てない。 */
const MARK = String.raw`[→›»>＞↗⇒!！]`;
/** 言い方のあとに許す、閉じた括弧の組 1 つ。 */
const BRACKET = String.raw`(?:\([^()]*\)|（[^（）]*）|\[[^\[\]]*\]|［[^［］]*］|【[^【】]*】)`;
/** 矢印か記号 1 つだけを許す末尾。「公開 (2025年1月)」のように括弧が付く見出しやリンクを巻き込まない。 */
const TAIL_MARK = String.raw`(?=\s*(?:${MARK})?\s*$)`;
/** 閉じた括弧の組 1 つ、または矢印か記号 1 つだけを許す末尾。 */
const TAIL = String.raw`(?=\s*(?:${BRACKET}|${MARK})?\s*$)`;

/**
 * 押すと、取り消せないことや、サーバーの状態を変えることが起きそうな部品の名前。開閉の部品や切り替えスイッチで使う。
 * 「登録」「保存」「公開」は、それをする部品の言い方だけを拾う。「登録情報」「非公開」「公開 (2025年1月)」のような、開いて確かめたい部品を巻き込まない。
 * 英語の語は、語の切れ目で数える (border の order には当てない)。
 */
export const RISKY_ACTION_NAME = new RegExp(
  [
    String.raw`(?<![a-z])(?:log|sign)\s*-?\s*(?:out|off)(?![a-z])|(?<![a-z])(?:opt\s*-?\s*out|sign\s*-?\s*up)(?![a-z])`,
    String.raw`\b(?:delete|remove|erase|destroy|buy|purchase|checkout|order|pay|payment|submit|send|post|publish|register|save|confirm|approve|unsubscribe|cancel)\b`,
    "削除|消去|消(?:す|します)|購入|買(?:う|います)|注文|決済|支払|払(?:う|います)|(?<!見)送(?:る|ります)|送信|投稿|申し?込|確定|承認|取り?消|取り下げ|破棄|解除|解約|退会|キャンセル|配信停止|購読停止|ログアウト|ログオフ|サインアウト|オプトアウト|(?:新規|会員|無料|本|仮)登録",
    `(?:公開|登録|保存)(?:する|します)|登録はこちら|^(?:公開|登録|保存)${TAIL_MARK}|を(?:保存|公開|投稿|登録)${TAIL}`,
  ].join("|"),
  "i",
);

/**
 * 開閉ではなく、押すとサーバー側の状態を変えるトグルを思わせる名前 (フォロー、いいね、購読など)。
 * 取り消す言い方 (Unfollow) と、押したあとの言い方 (Following、Subscribed) も数える。済んだ言い方は、名前の終わりにあるときだけ数える。Followers や Pinned posts のような、一覧を開く名前は数えない。
 */
export const STATE_TOGGLE_NAME = /お気に入り|いいね|フォロー|ブックマーク|購読|ミュート|\b(?:un)?(?:like|favou?rite|follow|bookmark|subscribe|mute|star|pin)\b|\b(?:liked|favou?rited|follow(?:ed|ing)|bookmarked|subscribed|muted|starred|pinned)\s*$/i;

/**
 * 開いたり押したりすると、取り返しのつかない操作になりかねないリンクの文言。
 * リンクは、ふつうは別のページを見せるだけなので、部品の名前 (RISKY_ACTION_NAME) ほど広くは取らない。
 * 「投稿一覧」「確定申告について」「Latest post」「Save 20%」「Sign up」「フォロー」のような、開いて確かめたいリンクを巻き込まないよう、
 * 投稿、確定、公開、登録、保存は、それをする言い方 (「投稿する」「保存」) だけを拾い、英語の post、save、register、confirm、sign up、publish、approve や
 * 和語の言い方、トグルの名前 (STATE_TOGGLE_NAME) は数えない。
 * 言い方のあとの閉じた括弧の組 1 つ、または矢印・記号 1 つ (「公開する →」「変更を保存 (Ctrl+S)」) は許す。ただし「^(?:公開|登録|保存)」には括弧を許さない。
 * 英語の語は、語の切れ目で数える (Border の order、Replay の pay、Catalog output の log out には当てない)。
 */
export const RISKY_LINK_NAME = new RegExp(
  [
    String.raw`(?<![a-z])(?:log|sign)\s*-?\s*(?:out|off)(?![a-z])|(?<![a-z])opt\s*-?\s*out(?![a-z])`,
    String.raw`\b(?:delete|remove|unsubscribe|cancel|purchase|buy|pay|order|submit|send|erase|destroy|checkout)\b`,
    "ログアウト|ログオフ|サインアウト|オプトアウト|削除|消去|退会|解除|解約|取り消|取消|取り下げ|破棄|キャンセル|配信停止|購読停止|購入|注文|支払|決済|送信|申し込|申込",
    `(?:投稿|確定|公開|登録|保存)(?:する|します)${TAIL}|^(?:公開|登録|保存)${TAIL_MARK}|を保存${TAIL}`,
  ].join("|"),
  "i",
);

/** 開くと操作になりかねない URL の語。パスと問い合わせの部分に、語として現れるものを数える。 */
export const RISKY_LINK_URL =
  /(?<![a-z])(?:log-?out|log-?off|sign-?out|sign-?off|opt-?out|delete|remove|destroy|unsubscribe|unsub|stop|cancel|purchase|buy|pay|checkout|order|cart|add|submit|send|update|create|save|edit|vote|confirm|approve|reset|toggle|api)(?![a-z])/i;

/**
 * URL を、内容を読むために GET で開いてよいか。URL として読めないものは開かない。
 * 行き先は、文書ではなく操作のことがある (カートに入れる、など)。そう読める URL は開かない。
 */
export function safeToOpen(url: string): boolean {
  try {
    const { pathname, search } = new URL(url);
    return !RISKY_LINK_URL.test(urlWords(decodeURIComponent(pathname + search)));
  } catch {
    return false;
  }
}

/**
 * URL の語の切れ目を、ハイフンにそろえる。キャメルケースの大文字の手前 (doLogout、deleteAccount) と、下線 (sign_out) を切れ目にする。
 * RISKY_LINK_URL は、英字に続かない語だけを数えるので、切れ目がないと doLogout の logout に当たらない。
 */
export function urlWords(text: string): string {
  return text.replace(/([a-z0-9])([A-Z])/g, "$1-$2").replace(/_/g, "-");
}
