// ==UserScript==
// @name         雀天 AI打牌ウェイト除去
// @namespace    local.janten.nowait
// @version      1.0.0
// @description  対局速度「最速」のときに残る固定の待ち時間(打牌前・打牌モーション・着地後)をなくす
// @match        https://janten.net/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

(() => {
  'use strict';

  // 「最速」の待ち時間(ミリ秒)。サイトの元の値はすべて 100。
  const FASTEST = {
    cpuBeforeDiscardMs: 0, // CPUの打牌前の待ち
    discardMotionMs: -1,   // 打牌モーション。-1 で演出なし、1以上でその長さの演出(0は不可)
    afterLandingMs: 0,     // 着地後、次の番まで
  };

  // discardMotionMs が負だと element.animate() が例外を投げ、サイト側の catch が
  // 「演出なしで即完了」として処理する。0 だとサイト側の計算が 0 除算になる。

  const SPEED_FASTEST = 4; // 設定画面の「最速」の内部値
  const TAG = '[雀天ウェイト除去]';

  // 待ち時間の設定は { 1:{…}, 2:{…}, 3:{…}, 4:{…} } という1モジュールで定義されている。
  // モジュール番号はサイト更新で変わるため、中身で見分ける。
  const isTimingFactory = (f) => {
    const src = Function.prototype.toString.call(f);
    return src.length < 2000 && src.includes('cpuBeforeDiscardMs:') && src.includes('.exports=');
  };

  const wrapFactory = (factory) => function (ctx, module, exports) {
    factory.call(this, ctx, module, exports);
    const target = module.exports?.[SPEED_FASTEST];
    if (target && Object.keys(FASTEST).every((k) => typeof target[k] === 'number')) {
      Object.assign(target, FASTEST);
      console.info(TAG, '適用しました', { ...target });
    } else {
      console.warn(TAG, '設定の形式が変わったため適用できませんでした');
    }
  };

  const patchChunk = (chunk) => {
    if (!Array.isArray(chunk)) return;
    for (let i = 1; i < chunk.length; i++) {
      if (typeof chunk[i] === 'function' && isTimingFactory(chunk[i])) {
        chunk[i] = wrapFactory(chunk[i]);
      }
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
})();
