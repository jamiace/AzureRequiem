"""46.44：地下、加蓋的水道不畫（導演：地面上不能出現不存在的水）。Overture water 的 level < 0、OSM tunnel=culvert/yes/…、covered=yes/partial、
   location=underground、名稱含「隧道」「加蓋」「暗渠」「涵」的一律排除（不畫水面、不挖）。"""
import numpy as np
UNDER_NAMES = ('隧道', '加蓋', '暗渠', '涵')
def underground_mask(level, source_tags, names):
    n = len(level); out = np.zeros(n, bool)
    for i in range(n):
        lv = level[i]
        if lv is not None and lv < 0: out[i] = True; continue
        st = source_tags[i]
        if st:
            d = dict(st.items() if isinstance(st, dict) else st)
            if d.get('tunnel') not in (None, 'no') or d.get('covered') in ('yes', 'partial') or d.get('location') in ('underground', 'underwater') or (d.get('layer') or '0').lstrip('-').isdigit() and int(d.get('layer') or 0) < 0:
                out[i] = True; continue
        nm = names[i]
        p = ((nm or {}).get('primary') or '') if nm else ''
        if any(w in p for w in UNDER_NAMES): out[i] = True
    return out
