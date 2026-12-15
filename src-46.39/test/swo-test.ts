import { SW_IDS, SW_SPECS } from '../src/data/specialWeapons';
import { WEAPONS } from '../src/data/weapons';
console.log(SW_IDS.map((id) => `${SW_SPECS[id].type}:${id}`).join(' '));
console.log('HVAA ammo', (WEAPONS as any).HVAA.ammo);
