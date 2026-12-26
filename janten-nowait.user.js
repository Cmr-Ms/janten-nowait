// ==UserScript==
// @name         雀天 AI打牌ウェイト除去
// @namespace    local.janten.nowait
// @version      2.1.0
// @description  対局速度「最速」に残る打牌の待ち時間と、席順決め・サイコロ・和了・点数移動などの演出時間をなくす
// @license      MIT
// @match        https://janten.net/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

(() => {
  'use strict';

  // ===== 調整用の設定(ミリ秒) =====

  // 「最速」の打牌まわり。サイトの元の値はすべて 100。
  const FASTEST = {
    cpuBeforeDiscardMs: 0, // CPUの打牌前の待ち
    discardMotionMs: -1,   // 打牌モーション。-1 で演出なし、1以上でその長さの演出(0は不可)
    afterLandingMs: 0,     // 着地後、次の番まで
  };

  // 演出の長さ。書式は [説明, 元の値, 新しい値]。対局速度の設定に関係なく効く。
  // 変えてよいのは新しい値だけ。戻したい演出は、新しい値を元の値と同じにする。
  // 元の値の並びでサイト内の場所を探すので、元の値・行の順番・グループ分けは変えないこと。
  const SCENES = [
    [
      ['ロン・ツモの発声表示', 2000, 0],
    ],
    [
      ['他家のリーチ宣言', 1200, 0],
      ['(変更しない)', 150, 150],
    ],
    [
      ['(変更しない)', 300, 300],
      ['(変更しない)', 200, 200],
      ['配牌後、最初の打牌まで', 800, 0],
    ],
    [
      ['複数人がロンしたときの発声の間隔', 700, 0],
      ['対局開始前: 対戦相手の紹介', 4500, 0],
      ['サイコロの結果表示', 1500, 0],
      ['流局: 全員の公開後、次へ進むまで(0にすると結果を読めない)', 2500, 1000],
      ['流局: 「流局」の表示', 3000, 0],
      ['流局: 聴牌・不聴の公開(1人ごと)', 1000, 0],
      ['点数移動: 点数のカウント(0は不可)', 1500, 1],
      ['点数移動: 画面全体', 3000, 0],
      ['席順決め: 結果の表示', 1600, 0],
      ['席順決め: 風牌をめくる', 400, 0],
      ['席順決め: 風牌を混ぜる', 1200, 0],
    ],
    [
      ['裏ドラの公開', 2500, 0],
      ['和了画面: カウントアップ後', 100, 0],
      ['和了画面: 合計点のカウントアップ(0は不可)', 700, 1],
      ['和了画面: 1役あたりの上限', 300, 0],
      ['和了画面: 1役あたりの下限', 200, 0],
      ['和了画面: 役の表示全体', 2400, 0],
      ['和了画面: 合計点が出るまで', 500, 0],
    ],
  ];

  const DICE = [[['サイコロが転がる時間(12未満は不可)', 960, 12]]];
  const SKIP_DEALER_COUNT = true; // 親決めサイコロの、席を数える演出と確定後の1秒待ち

  // ===== ここから処理 =====

  const SPEED_FASTEST = 4; // 設定画面の「最速」の内部値
  const TAG = '[雀天ウェイト除去]';

  // discardMotionMs が負だと element.animate() が例外を投げ、サイト側の catch が
  // 「演出なしで即完了」として処理する。0 だとサイト側の計算が 0 除算になる。
  const patchTiming = (exports) => {
    const target = exports?.[SPEED_FASTEST];
    if (target && Object.keys(FASTEST).every((k) => typeof target[k] === 'number')) {
      Object.assign(target, FASTEST);
      console.info(TAG, '適用: 打牌');
    } else {
      console.warn(TAG, '打牌の設定の形式が変わったため適用できませんでした');
    }
  };

  // 定数は ctx.s(["名前", 0, 値, "名前", 0, 値, …], モジュール番号) で公開される。
  // 名前はサイト更新のたびに変わりうるが、並び順は保たれるので、元の値の並びで探す。
  // ちょうど1か所に見つかったグループだけを書き換え、残りは元の動作のままにする。
  const patchConstants = (defs, groups) => {
    const isConst = (i) => typeof defs[i] === 'string' && defs[i + 1] === 0 && typeof defs[i + 2] === 'number';
    const found = groups.map((group) => {
      const starts = [];
      for (let i = 0; i < defs.length; i++) {
        if (group.every(([, before], k) => isConst(i + k * 3) && defs[i + k * 3 + 2] === before)) starts.push(i);
      }
      return starts.length === 1 ? starts[0] : -1;
    });
    groups.forEach((group, g) => {
      if (found[g] >= 0) group.forEach(([, , after], k) => { defs[found[g] + k * 3 + 2] = after; });
    });
    return groups.filter((_, g) => found[g] < 0);
  };

  const wrapConstants = (factory, label, groups) => function (ctx, ...rest) {
    let missing = groups;
    const proxy = Object.create(ctx, {
      s: {
        value(defs, ...args) {
          if (Array.isArray(defs)) missing = patchConstants(defs, missing);
          return ctx.s(defs, ...args);
        },
      },
    });
    factory.call(this, proxy, ...rest);
    if (missing.length < groups.length) console.info(TAG, `適用: ${label} ${groups.length - missing.length}/${groups.length}`);
    for (const group of missing) {
      const names = group.filter(([, before, after]) => before !== after).map(([name]) => name).join('、');
      console.warn(TAG, `サイト側の値が変わったため適用できませんでした: ${names}`);
    }
  };

  // モジュール番号はサイト更新で変わるため、中身で見分ける。
  const wrapFactory = (factory) => {
    const src = Function.prototype.toString.call(factory);
    if (src.length < 2000 && src.includes('cpuBeforeDiscardMs:') && src.includes('.exports=')) {
      return function (ctx, module, exports) {
        factory.call(this, ctx, module, exports);
        patchTiming(module.exports);
      };
    }
    if (/"[\w$]+",0,4500\b/.test(src)) return wrapConstants(factory, '演出', SCENES);
    if (/"[\w$]+",0,960\b/.test(src)) return wrapConstants(factory, 'サイコロ', DICE);
    return factory;
  };

  const patchChunk = (chunk) => {
    if (!Array.isArray(chunk)) return;
    for (let i = 1; i < chunk.length; i++) {
      if (typeof chunk[i] === 'function') chunk[i] = wrapFactory(chunk[i]);
    }
  };

  // チャンクは globalThis.TURBOPACK.push([...]) で登録される。最初は素の配列で、
  // ランタイムの起動時に { push } へ置き換わるので、どちらの push も包む。
  const hookPush = (queue) => {
    const push = queue.push;
    Object.defineProperty(queue, 'push', {
      configurable: true,
      writable: true,
      enumerable: !Array.isArray(queue),
      value(...chunks) {
        chunks.forEach(patchChunk);
        return push.apply(this, chunks);
      },
    });
    return queue;
  };

  if (window.TURBOPACK) {
    console.warn(TAG, 'ページの読み込みに間に合いませんでした。再読み込みしてください');
    return;
  }

  let current = hookPush([]);
  Object.defineProperty(window, 'TURBOPACK', {
    configurable: true,
    enumerable: true,
    get: () => current,
    set: (value) => { current = hookPush(value); },
  });

  // 親決めの待ちだけは定数ではなく直書きなので、該当するタイマーを形で見分けて 0 にする。
  //   席を数える:   setTimeout(() => i(1), 100) / setTimeout(() => i(s + 1), 100)
  //   確定後の待ち: setTimeout(() => { 1 === t ? a(u, 2) : nV.current() }, 1000)
  if (SKIP_DEALER_COUNT) {
    const ID = '[\\w$]+';
    const patterns = {
      100: new RegExp(`^\\(\\)=>${ID}\\((?:${ID}\\+)?1\\)$`),
      1000: new RegExp(`^\\(\\)=>\\{1===${ID}\\?${ID}\\(${ID},2\\):${ID}\\.current\\(\\)\\}$`),
    };
    const nativeSetTimeout = window.setTimeout;
    window.setTimeout = function (fn, delay, ...args) {
      const pattern = typeof fn === 'function' ? patterns[delay] : undefined;
      if (pattern?.test(Function.prototype.toString.call(fn))) delay = 0;
      return nativeSetTimeout.call(window, fn, delay, ...args);
    };
  }
})();
