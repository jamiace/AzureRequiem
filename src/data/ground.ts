/**
 * 地面與艦艇單位的參數（第 41.6 版；「參數調整 → 地面與艦艇」可改，即時生效）。
 *   島嶼的防空砲、地對空飛彈：敵方，會攻擊我方飛機，可用飛彈與機砲摧毀。
 *   艦艇（DDG-1000）：我方，三艘在不同海域巡航，以防空砲與艦載飛彈攻擊敵機，並開啟 ECM 提高我方飛彈的追蹤性能。
 * 射程以公尺存放（面板以 ft 顯示）。積極度、命中率的意思和飛機的 AI 群組相同：
 *   積極度 = 開火的頻率（越高越常開火、反應越快）；命中率 = 飛彈的追蹤力倍率與機砲的瞄準精度。
 */
export interface GroundWeaponParams {
  label: string;
  range: number;          // 射程（公尺）
  aggression: number;
  accuracy: number;
  hp: number;             // 耐久（標準飛彈一發 46）
}
export const GROUND = {
  aagun: { label: '島嶼防空砲（AA GUN）', range: 3500 * 0.3048, aggression: 0.8, accuracy: 0.1, hp: 40 } as GroundWeaponParams,
  sam: { label: '島嶼地對空飛彈（SAM）', range: 10000 * 0.3048, aggression: 0.5, accuracy: 0.3, hp: 46 } as GroundWeaponParams,
  ship: {
    label: '我方艦艇（DDG-1000）', range: 6000 * 0.3048, aggression: 0.5, accuracy: 0.1, hp: 1400,
    samRange: 16000 * 0.3048,       // 艦載飛彈射程
    ecmRange: 40000 * 0.3048,       // ECM 範圍（雷達上的半透明圓；約 12 公里）
    ecmHoming: 1.5,                 // ECM 範圍內，我方飛彈的追蹤力倍率
    ecmFlare: 0.5,                  // ECM 範圍內，敵機熱焰彈誘開我方飛彈的機率倍率
    speed: 14,                      // 航速（m/s，約 27 節）
  },
  /** 每座島嶼的防空單位數（最少～最多）與地對空飛彈所佔比例 */
  perIslandMin: 4, perIslandMax: 8, samShare: 0.4,
};
