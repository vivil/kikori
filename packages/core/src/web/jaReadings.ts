/**
 * 読みが複数あり、どちらで読まれるかで意味が変わる日本語の語。
 *
 * スクリーンリーダーがどう読むかは、製品と辞書によって違う。ここにあるのは、誤って読まれることが知られている語の短い一覧で、
 * 網羅はしていない。語を足したり外したりするときは、この一覧だけを直す。検査の処理は、この一覧を受け取って使う。
 *
 * 1 文字の語は入れない。ほかの語の一部として現れることが多く、拾いすぎるため。
 */
export interface JaReading {
  /** ページの中で探す表記 */
  word: string;
  /** ありうる読み。意味が違うものだけを挙げる */
  readings: string[];
}

export const JA_READINGS: readonly JaReading[] = [
  { word: "行った", readings: ["いった", "おこなった"] },
  { word: "行って", readings: ["いって", "おこなって"] },
  { word: "辛い", readings: ["からい", "つらい"] },
  { word: "人気", readings: ["にんき", "ひとけ"] },
  { word: "上手", readings: ["じょうず", "うわて", "かみて"] },
  { word: "下手", readings: ["へた", "したて", "しもて"] },
  { word: "市場", readings: ["しじょう", "いちば"] },
  { word: "今日", readings: ["きょう", "こんにち"] },
  { word: "一日", readings: ["いちにち", "ついたち"] },
  { word: "1日", readings: ["いちにち", "ついたち"] },
  { word: "１日", readings: ["いちにち", "ついたち"] },
  { word: "生物", readings: ["せいぶつ", "なまもの"] },
  { word: "色紙", readings: ["しきし", "いろがみ"] },
  { word: "大事", readings: ["だいじ", "おおごと"] },
  { word: "最中", readings: ["さいちゅう", "もなか"] },
  { word: "風車", readings: ["ふうしゃ", "かざぐるま"] },
  { word: "何人", readings: ["なんにん", "なにじん"] },
  { word: "一行", readings: ["いっこう", "いちぎょう"] },
  { word: "通った", readings: ["とおった", "かよった"] },
  { word: "開いた", readings: ["ひらいた", "あいた"] },
  { word: "止める", readings: ["とめる", "やめる"] },
  { word: "十分", readings: ["じゅうぶん", "じっぷん"] },
  { word: "分別", readings: ["ふんべつ", "ぶんべつ"] },
  { word: "大勢", readings: ["おおぜい", "たいせい"] },
  { word: "寒気", readings: ["さむけ", "かんき"] },
  { word: "変化", readings: ["へんか", "へんげ"] },
  { word: "利益", readings: ["りえき", "りやく"] },
  { word: "目下", readings: ["もっか", "めした"] },
  { word: "初日", readings: ["しょにち", "はつひ"] },
  { word: "末期", readings: ["まっき", "まつご"] },
  { word: "人事", readings: ["じんじ", "ひとごと"] },
  { word: "背筋", readings: ["せすじ", "はいきん"] },
  { word: "出店", readings: ["しゅってん", "でみせ"] },
  { word: "見物", readings: ["けんぶつ", "みもの"] },
  { word: "仮名", readings: ["かな", "かめい"] },
  { word: "根本", readings: ["こんぽん", "ねもと"] },
  { word: "評定", readings: ["ひょうてい", "ひょうじょう"] },
  { word: "工夫", readings: ["くふう", "こうふ"] },
  { word: "大家", readings: ["おおや", "たいか"] },
  { word: "追従", readings: ["ついじゅう", "ついしょう"] },
];
