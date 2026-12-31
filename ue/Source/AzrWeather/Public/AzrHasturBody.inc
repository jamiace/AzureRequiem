// Hastur 的機身：現在是無人機暫代。換模型時由 tools/ue/planes/hastur_model.py 產生的同名檔蓋掉。放大倍率、噴口半徑（放大前，公尺）、雷射起點（模型裡，前、右、上，公尺，還沒放大；0＝機身中心，同網頁版）
constexpr bool bOwnBody = false; constexpr double BodyScale = 2.1, NozR = .5; const FVector LaserAt(0, 0, 0);
