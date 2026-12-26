// ==UserScript==
// @name         雀天 AI打牌ウェイト除去
// @namespace    local.janten.nowait
// @version      2.0.0
// @description  対局速度「最速」に残る打牌の待ち時間と、席順決め・サイコロ・和了・点数移動などの演出時間をなくす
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

  // 演出の長さ。書式は「サイト内の名前: [元の値, 新しい値]」。対局速度の設定に関係なく効く。
  // 戻したい演出は、新しい値を元の値と同じにする。
  const SCENES = {
    // 対局開始前
    c: [4500, 0], // 対戦相手の紹介
    Q: [1200, 0], // 席順決め: 風牌を混ぜる
    u: [400, 0],  // 席順決め: 風牌をめくる
    x: [1600, 0], // 席順決め: 結果の表示
    // 配牌
    o: [1500, 0], // サイコロの結果表示
    T: [800, 0],  // 配牌後、最初の打牌まで
    // 対局中
    J: [1200, 0], // 他家のリーチ宣言
    I: [2000, 0], // ロン・ツモの発声表示
    H: [2500, 0], // 裏ドラの公開
    // 和了画面の点数計算
    n: [2400, 0], // 役の表示: 全体の長さ
    O: [300, 0],  // 役の表示: 1役あたりの上限
    P: [200, 0],  // 役の表示: 1役あたりの下限
    b: [500, 0],  // 合計点が出るまで
    N: [700, 1],  // 合計点のカウントアップ(0は不可)
    M: [100, 0],  // カウントアップ後
    // 点数移動
    w: [1500, 1], // 点数のカウント(0は不可)
    r: [3000, 0], // 点数移動の画面全体
    // 流局
    v: [3000, 0],   // 「流局」の表示
    $: [1000, 0],   // 聴牌・不聴の公開(1人ごと)
    k: [2500, 1000], // 全員の公開後、次へ進むまで。0にすると流局の結果を読めない
  };

  const DICE = { u: [960, 12] }; // サイコロが転がる時間(12未満は不可)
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
  // 名前はサイト更新で変わりうるので、元の値がすべて一致したときだけ書き換える。
  const patchConstants = (defs, table) => {
    if (!Array.isArray(defs)) return false;
    const slots = Object.entries(table).map(([name, [before, after]]) => {
      const i = defs.findIndex((d, j) => d === name && defs[j + 1] === 0 && defs[j + 2] === before);
      return [i, after];
    });
    if (slots.some(([i]) => i < 0)) return false;
    for (const [i, after] of slots) defs[i + 2] = after;
    return true;
  };

  const wrapConstants = (factory, label, table) => function (ctx, ...rest) {
    let done = false;
    const proxy = Object.create(ctx, {
      s: {
        value(defs, ...args) {
          done = patchConstants(defs, table) || done;
          return ctx.s(defs, ...args);
        },
      },
    });
    factory.call(this, proxy, ...rest);
    if (done) console.info(TAG, `適用: ${label}`);
    else console.warn(TAG, `${label}の設定の形式が変わったため適用できませんでした`);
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
    if (src.includes('"c",0,4500')) return wrapConstants(factory, '演出', SCENES);
    if (src.includes('"u",0,960')) return wrapConstants(factory, 'サイコロ', DICE);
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
